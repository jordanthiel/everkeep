import { milestone } from './growth/store.ts'
import { z } from 'zod'
import { HttpError, json, body, readBytes } from './http.ts'
import { DocumentSchema, type Document, ProfileSchema, uuid, isSealed, CipherRecordSchema } from './envelope.ts'
import { GrantSchema, type SharingAccount, type ShareScope } from './schema.ts'
import type { Queryable, SharingEnv } from './ports.ts'
import { accountEntitlement } from './billing.ts'

const maxDoc = 32 * 1024 * 1024
const mode = z.enum(['web', 'hosted', 'file'])
type Vault = { id: string; payload: string; revision: number; owner_id: string; updated_at: string }
type Access = { vault: Vault; role: string; scope: ShareScope }
const conflict = () => new HttpError(409, 'This vault changed. Reopen it before trying again.')
const denied = () => new HttpError(403, 'You do not have access to this operation.')
const key = (id: string, blob: string) => `sealed/${id}/${blob}`
const files = (doc: Document) => new Set(doc.records.flatMap(r => r.files))
const permit = (scope: ShareScope, id: string) => scope.type === 'all' || scope.recordIds.includes(id)
const readProfile = (db: Queryable, id: string) => db.prepare('SELECT public_key, backup FROM e2ee_profiles WHERE account_id=?').bind(id).first<{ public_key: string; backup: string }>()
export async function encryptedDocument(db: Queryable, id: string) {
  const row = await db.prepare('SELECT seq,document FROM e2ee_documents WHERE vault_id=?').bind(id).first<{seq: number; document: string}>()
  if (!row) throw new HttpError(503, 'Encrypted vault unavailable.')
  return { seq: row.seq, doc: DocumentSchema.parse(JSON.parse(row.document)) }
}
async function checkLimits(env: SharingEnv, user: SharingAccount, next: Document, prior?: Document) {
  if ((next.entries > Math.max(5, prior?.entries ?? 0) || files(next).size > Math.max(5, prior ? files(prior).size : 0)) && (await accountEntitlement(env, user)).product === 'free') {
    throw new HttpError(403, 'Free Everkeep includes five entries and five attachments.')
  }
}
// Missing restored profiles are different from first-time enrollment. A new key
// cannot open the original owner envelopes or previously approved shares.
async function checkEnrollment(db: Queryable, user: SharingAccount) {
  const missing = () => new HttpError(503, 'Your original encryption profile is missing. Contact support to restore it. Keep your recovery key.')
  const owned = await db.prepare("SELECT 1 FROM vaults WHERE owner_id=? AND payload LIKE 'e2ee:%' LIMIT 1").bind(user.id).first()
  if (owned) throw missing()
  const shared = await db.prepare("SELECT m.vault_id FROM memberships m JOIN vaults v ON v.id=m.vault_id WHERE m.email=? AND m.status='active' AND v.payload LIKE 'e2ee:%'").bind(user.email).all<{vault_id:string}>()
  for (const row of shared.results) {
    const { doc } = await encryptedDocument(db, row.vault_id)
    if (doc.shares.some(share => share.email === user.email)) throw missing()
  }
}
export async function accountEncryption(env: SharingEnv, user: SharingAccount, path: string, request: Request) {
  if (path === '/api/e2ee/profile') {
    if (request.method === 'POST') {
      const data = ProfileSchema.parse(await body(request, 16000))
      return env.DB.transaction(async tx => {
        const alreadySet = () => new HttpError(409, 'Encryption was already set up. Use the original recovery key.')
        if (await readProfile(tx, user.id)) throw alreadySet()
        await checkEnrollment(tx, user)
        const result = await tx.prepare('INSERT INTO e2ee_profiles(account_id,public_key,backup) VALUES(?,?,?) ON CONFLICT(account_id) DO NOTHING').bind(user.id, data.publicKey, data.backup).run()
        if (!result.meta.changes) throw alreadySet()
        return json({}, 201)
      })
    }
    if (request.method === 'GET') {
      const row = await readProfile(env.DB, user.id)
      if (!row) await checkEnrollment(env.DB, user)
      return json(row ? { publicKey: row.public_key, backup: row.backup } : null)
    }
  }
  if (path !== '/api/e2ee/create' || request.method !== 'POST') throw new HttpError(404, 'Not found')
  const { id, sourceId, type, doc } = z.object({ id: uuid, sourceId: uuid, type: mode, doc: DocumentSchema }).strict().parse(await body(request, maxDoc))
  if (doc.shares.length || !(await readProfile(env.DB, user.id))) throw denied()
  if (type === 'web') await checkLimits(env, user, doc)
  const response=await env.DB.transaction(async tx => {
    const inserted = await tx.prepare('INSERT INTO vaults(id,source_id,owner_id,name,revision,payload,updated_at) VALUES(?,?,?,?,1,?,?) ON CONFLICT(source_id) DO NOTHING')
      .bind(id, sourceId, user.id, 'Encrypted vault', 'e2ee:' + type, new Date().toISOString()).run()
    if (!inserted.meta.changes) {
      const row = await tx.prepare('SELECT id, owner_id, revision, payload FROM vaults WHERE source_id=?').bind(sourceId).first<Vault>()
      if (!row || row.owner_id !== user.id) throw denied()
      return json({ id: row.id, existing: true, revision: row.revision, owner: user, storage: !row.payload || row.payload === 'e2ee:file' ? 'file' : 'hosted' })
    }
    await tx.prepare('INSERT INTO e2ee_documents VALUES(?,1,?)').bind(id, JSON.stringify(doc)).run()
    return json({ id, revision: 1, existing: false, owner: user, storage: type === 'file' ? 'file' : 'hosted' }, 201)
  })
  if(type==='web' && response.status===201) await milestone(env,request,user.id,'onboarding_completed')
  return response
}

const Write = z.object({
  seq: z.number().int().nonnegative(), baseRevision: z.number().int().positive(), doc: DocumentSchema,
  action: z.enum(['save','keys','approve','revoke','upgrade']),
  grant: GrantSchema.optional(), email: z.string().email().optional(), type: mode.optional(),
  packageIds: z.array(uuid).optional(), hasOwnerKey: z.boolean().optional()
}).strict()

export async function encryptedVault(env: SharingEnv, user: SharingAccount, access: Access, tail: string, request: Request) {
  const { vault, role, scope } = access
  const id = vault.id, owner = role === 'owner', sealed = isSealed(vault.payload)
  const method = request.method, time = new Date().toISOString()
  const state = sealed ? await encryptedDocument(env.DB, id) : null
  const root = tail === 'e2ee'
  if ((root || tail === 'e2ee/label') && method === 'GET') {
    if (!state) return json({ legacy: true })
    const { seq, doc } = state
    const box = owner ? doc.owner : doc.shares.find(s => s.email === user.email)?.box
    const creator = await env.DB.prepare('SELECT u.id,u.email,p.public_key FROM users u JOIN e2ee_profiles p ON p.account_id=u.id WHERE u.id=?').bind(vault.owner_id).first<SharingAccount & {public_key: string}>()
    if (!creator) throw new HttpError(503, 'Missing encryption identity.')
    if (tail === 'e2ee/label') {
      const label = owner ? doc.label : doc.shares.find(s => s.email === user.email)?.label
      return json({ owner: {id:creator.id,email:creator.email,publicKey:creator.public_key},label:label ?? null })
    }
    return json({ id, seq, owner: {id:creator.id,email:creator.email}, ownerPublicKey: creator.public_key, revision: vault.revision, role, scope, updatedAt: vault.updated_at,
      type: vault.payload.slice(5), box: box ?? null, records: box ? doc.records.filter(r => permit(scope, r.id)) : [] })
  }
  if (tail === 'e2ee/contacts' && method === 'GET' && owner && state) {
    const rows = await env.DB.prepare("SELECT m.email,u.id,p.public_key FROM memberships m JOIN users u ON u.email=m.email JOIN e2ee_profiles p ON p.account_id=u.id WHERE m.vault_id=? AND m.status='active'").bind(id).all<{email: string; id: string; public_key: string}>()
    return json(rows.results.map(r => ({ email: r.email, id: r.id, publicKey: r.public_key, approved: state.doc.shares.some(s => s.email === r.email) })))
  }
  if (tail === 'e2ee/legacy' && method === 'GET' && owner && !sealed) {
    const packages = await env.DB.prepare('SELECT id FROM file_packages WHERE vault_id=?').bind(id).all<{id:string}>()
    return json({ packageIds: packages.results.map(p => p.id), hasOwnerKey: !!(await env.DB.prepare('SELECT vault_id FROM owner_vault_keys WHERE vault_id=?').bind(id).first()) })
  }
  const blob = tail.match(/^e2ee\/blobs\/([a-f0-9-]{36})$/)?.[1]
  if (blob) {
    uuid.parse(blob)
    if (method === 'GET') {
      // Owners verify staged ciphertext before committing or retiring a legacy key.
      if (owner && !(await env.DB.prepare('SELECT 1 FROM e2ee_blobs WHERE vault_id=? AND blob_id=?').bind(id,blob).first())) throw denied()
      if (!owner && (!state || !state.doc.records.some(r => permit(scope, r.id) && r.files.includes(blob)) || !state.doc.shares.some(s => s.email === user.email))) throw denied()
      const object = await env.FILES.get(key(id, blob))
      if (!object) throw new HttpError(404, 'Attachment unavailable.')
      return new Response(await object.arrayBuffer(), { headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/octet-stream' } })
    }
    if (method === 'PUT' && owner) {
      const bytes = await readBytes(request, 50 * 1024 * 1024)
      if (bytes.length < 28) throw new HttpError(400, 'Invalid encrypted attachment.')
      await expireUploads(env, id)
      const reserved = await env.DB.transaction(async tx => {
        await tx.prepare('UPDATE vaults SET revision=revision WHERE id=?').bind(id).run()
        const space = await tx.prepare('SELECT COALESCE(sum(bytes),0) AS total FROM e2ee_blobs WHERE vault_id=?').bind(id).first<{total:number}>()
        if (Number(space?.total || 0) + bytes.length > 100 * 1024 * 1024 + 28000 && vault.payload === 'e2ee:web') throw new HttpError(413, 'The web vault storage limit is 100 MB.')
        // Desktop publication can commit the record before uploading its attachment.
        const staged = state && files(state.doc).has(blob) ? null : time
        return tx.prepare('INSERT INTO e2ee_blobs(vault_id,blob_id,bytes,staged_at) VALUES(?,?,?,?) ON CONFLICT(vault_id,blob_id) DO NOTHING').bind(id, blob, bytes.length, staged).run()
      })
      if (!reserved.meta.changes) throw conflict()
      try { await env.FILES.put(key(id, blob), bytes) } catch (error) {
        // A lost Storage response can follow a successful write. Leave those
        // bytes intact for the client's authenticated download check, including
        // desktop files that were already published before upload.
        const stored = await env.FILES.get(key(id, blob))
        if (!stored) {
          await env.DB.prepare('DELETE FROM e2ee_blobs WHERE vault_id=? AND blob_id=?').bind(id, blob).run()
          throw error
        }
        const recovered = new Uint8Array(await stored.arrayBuffer())
        if (recovered.length !== bytes.length || !recovered.every((value, index) => value === bytes[index])) throw error
      }
      // A client can cancel while Storage is still handling the PUT.
      if (!(await env.DB.prepare('SELECT 1 FROM e2ee_blobs WHERE vault_id=? AND blob_id=?').bind(id,blob).first())) {
        await env.FILES.delete(key(id, blob))
        throw conflict()
      }
      return json({})
    }
    if (method === 'DELETE' && owner && (!state || !files(state.doc).has(blob))) {
      await removeBlob(env, id, blob)
      return json({})
    }
    throw denied()
  }
  if (root && method === 'DELETE' && owner && state && vault.payload === 'e2ee:web') {
    const { baseRevision } = z.object({ baseRevision: z.number().int() }).parse(await body(request, 500))
    const blobs = await env.DB.prepare('SELECT blob_id FROM e2ee_blobs WHERE vault_id=?').bind(id).all<{blob_id:string}>()
    await env.DB.transaction(async tx => {
      if (!(await tx.prepare('UPDATE vaults SET revision=revision WHERE id=? AND revision=?').bind(id, baseRevision).run()).meta.changes) throw conflict()
      for (const table of ['audit','invitations','memberships','e2ee_blobs','e2ee_documents']) await tx.prepare('DELETE FROM ' + table + ' WHERE vault_id=?').bind(id).run()
      await tx.prepare('DELETE FROM vaults WHERE id=?').bind(id).run()
    })
    await Promise.allSettled(blobs.results.map(row => env.FILES.delete(key(id, row.blob_id))))
    return json({ deleted: true })
  }
  if (!root || !['PUT','PATCH'].includes(method)) throw denied()
  let next: Document, seq: number, revision: number, increment = 0, action: string
  let change: z.infer<typeof Write> | undefined
  if (method === 'PATCH' && state && role === 'collaborator') {
    const input = z.object({ seq: z.number().int(), baseRevision: z.number().int(), record: CipherRecordSchema }).strict().parse(await body(request, maxDoc))
    const prior = state.doc.records.find(r => r.id === input.record.id)
    if (!state.doc.shares.some(s => s.email === user.email) || !prior || !permit(scope, prior.id) || input.record.version !== prior.version + 1 || JSON.stringify(prior.files) !== JSON.stringify(input.record.files)) throw denied()
    next = { ...state.doc, records: state.doc.records.map(r => r === prior ? input.record : r) }
    seq = input.seq; revision = input.baseRevision; increment = 1; action = 'edited'
  } else {
    if (!owner || method !== 'PUT') throw denied()
    change = Write.parse(await body(request, maxDoc))
    next = change.doc; seq = change.seq; revision = change.baseRevision; action = change.action
    if (sealed === (action === 'upgrade') || (!sealed && (!change.type || (change.type === 'file') !== !vault.payload))) throw conflict()
    if (action === 'upgrade' && next.shares.length) throw denied()
    if (vault.payload === 'e2ee:web' && action === 'save') await checkLimits(env, user, next, state?.doc)
    increment = Number(action === 'save' || action === 'upgrade')
  }
  if (seq !== (state?.seq ?? 0) || revision !== vault.revision) throw conflict()
  await env.DB.transaction(async tx => {
    const result = await tx.prepare('UPDATE vaults SET revision=revision+?,updated_at=? WHERE id=? AND revision=? AND payload=?').bind(increment, time, id, revision, vault.payload).run()
    if (!result.meta.changes) throw conflict()
    if (!owner) {
      const allowed = await tx.prepare("SELECT 1 FROM memberships WHERE vault_id=? AND email=? AND status='active' AND can_edit=1 AND scope=?").bind(id,user.email,JSON.stringify(scope)).first()
      if (!allowed) throw denied()
    }
    if (vault.payload === 'e2ee:web' || change?.action === 'upgrade') {
      // Use the same vault lock as cleanup. An expired upload cannot be published
      // after its bytes have been removed, even when a delayed request arrives.
      const previous = state ? files(state.doc) : new Set<string>()
      const added = [...files(next)].filter(blob => !previous.has(blob))
      for (let i = 0; i < added.length; i += 250) {
        const batch = added.slice(i, i + 250)
        const params = batch.map(() => '?').join(',')
        const ready = await tx.prepare('UPDATE e2ee_blobs SET staged_at=NULL WHERE vault_id=? AND blob_id IN (' + params + ')').bind(id, ...batch).run()
        if (ready.meta.changes !== batch.length) throw conflict()
      }
    }
    if (change?.action === 'save' && vault.payload === 'e2ee:file') {
      await tx.prepare('UPDATE vaults SET payload=? WHERE id=?').bind('e2ee:hosted',id).run()
    }
    if (change?.action === 'approve') {
      const g = change.grant
      if (!g || !next.shares.some(s => s.email === g.email)) throw denied()
      if (!(await tx.prepare("UPDATE memberships SET scope=?,can_edit=?,updated_at=? WHERE vault_id=? AND email=? AND status='active'").bind(JSON.stringify(g.scope),g.canEdit ? 1 : 0,time,id,g.email).run()).meta.changes) throw denied()
    }
    if (change?.action === 'revoke') {
      if (!change.email || next.shares.some(s => s.email === change?.email)) throw denied()
      await tx.prepare("UPDATE memberships SET status='revoked',updated_at=? WHERE vault_id=? AND email=?").bind(time, id, change.email).run()
    }
    if (change?.action === 'upgrade') {
      const packages = await tx.prepare('SELECT id FROM file_packages WHERE vault_id=?').bind(id).all<{id:string}>()
      const hasKey = !!(await tx.prepare('SELECT vault_id FROM owner_vault_keys WHERE vault_id=?').bind(id).first())
      if (change.hasOwnerKey !== hasKey || JSON.stringify(packages.results.map(p => p.id).sort()) !== JSON.stringify(change.packageIds?.sort())) throw conflict()
      await tx.prepare('INSERT INTO e2ee_documents VALUES(?,1,?)').bind(id, JSON.stringify(next)).run()
      await tx.prepare('DELETE FROM owner_vault_keys WHERE vault_id=?').bind(id).run()
      await tx.prepare('DELETE FROM file_packages WHERE vault_id=?').bind(id).run()
      await tx.prepare('UPDATE vaults SET name=?,payload=? WHERE id=?').bind('Encrypted vault','e2ee:' + change.type,id).run()
    } else {
      if (!(await tx.prepare('UPDATE e2ee_documents SET seq=seq+1,document=? WHERE vault_id=? AND seq=?').bind(JSON.stringify(next),id,seq).run()).meta.changes) throw conflict()
    }
    await tx.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?)').bind(crypto.randomUUID(),id,user.email,'encrypted vault ' + action,null,time).run()
  })
  if (state) {
    const keep = files(next)
    for (const blob of files(state.doc)) {
      if (!keep.has(blob)) await removeBlob(env,id,blob).catch(() => {})
    }
  } else if (vault.payload) {
    await Promise.allSettled([env.FILES.delete(vault.payload)])
  }
  if (vault.payload==='e2ee:web' && action==='save' && state && next.records.length>state.doc.records.length) await milestone(env,request,user.id,'first_record_created')
  return json({ revision: revision + increment, updatedAt: time })
}
// Recover space even if the uploading client went offline permanently. Bound
// cleanup work per request and allow a day for a multi-file upgrade to finish.
async function expireUploads(env: SharingEnv, id: string) {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const stale = await env.DB.prepare('SELECT blob_id FROM e2ee_blobs WHERE vault_id=? AND staged_at < ? ORDER BY staged_at LIMIT 10').bind(id, cutoff).all<{blob_id: string}>()
  for (const row of stale.results) await removeBlob(env, id, row.blob_id, cutoff).catch(() => {})
}

async function removeBlob(env: SharingEnv, id: string, blob: string, cutoff?: string) {
  await env.DB.transaction(async tx => {
    if (!(await tx.prepare('UPDATE vaults SET revision=revision WHERE id=?').bind(id).run()).meta.changes) throw denied()
    const vault = await tx.prepare('SELECT payload FROM vaults WHERE id=?').bind(id).first<{payload:string}>()
    if (!vault || (isSealed(vault.payload) && files((await encryptedDocument(tx, id)).doc).has(blob))) throw denied()
    const deleted = cutoff
      ? await tx.prepare('DELETE FROM e2ee_blobs WHERE vault_id=? AND blob_id=? AND staged_at < ?').bind(id, blob, cutoff).run()
      : await tx.prepare('DELETE FROM e2ee_blobs WHERE vault_id=? AND blob_id=?').bind(id, blob).run()
    if (deleted.meta.changes) await env.FILES.delete(key(id,blob))
  })
}
