import { growthRoute } from './growth/routes.ts'
import { consentedId, milestone, signupStarted } from './growth/store.ts'
import { HttpError, json, body, readBytes } from './http.ts'
import { isSealed, isFile } from './envelope.ts'
import { accountEncryption, encryptedVault, encryptedDocument } from './encryptedApi.ts'
import { accountCheckout, accountEntitlement, stripeWebhook, BillingError } from './billing.ts'
import { z } from 'zod'
import { invitationHtml } from './invitation-email.ts'
import { GrantSchema, InvitationSchema, SharedSnapshotSchema, invitationText, visibleRecords, recordContent, type SharedSnapshot, type ShareScope } from './schema.ts'

import { PlanSchema, type StoredSnapshot } from './plan.ts'
import { WebChangeSchema, webFields, webName, webMaxFile, webMaxStorage, webFreeLimit } from './webVault.ts'
import { encrypt, decrypt } from './vaultCrypto.ts'
import { AuthError } from './ports.ts'
import type { SharingEnv } from './ports.ts'
export type { SharingEnv } from './ports.ts'
interface User { id: string; email: string }
interface Vault { id: string; source_id: string; owner_id: string; name: string; revision: number; payload: string; updated_at: string }
interface Member { email: string; scope: string; can_edit: number; status: string; email_status: string; updated_at: string }
const emailSchema = z.string().trim().email().max(200).transform(value => value.toLowerCase())
const idSchema = z.string().uuid()
const now = () => Date.now()
const stamp = () => new Date().toISOString()
const encoder = new TextEncoder()
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('')
async function digest(value: string) { return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value))) }
async function limit(env: SharingEnv, key: string, maximum: number, windowMs: number) {
  const time = now()
  const row = await env.DB.prepare('INSERT INTO rate_limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count = CASE WHEN rate_limits.expires < ? THEN 1 ELSE rate_limits.count+1 END, expires = CASE WHEN rate_limits.expires < ? THEN ? ELSE rate_limits.expires END RETURNING count').bind(key, time + windowMs, time, time, time + windowMs).first<{ count: number }>()
  if (!row || row.count > maximum) throw new HttpError(429, 'Too many attempts. Please try again later.')
}
async function currentUser(env: SharingEnv, request: Request): Promise<User> {
  const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1]
  if (!token) throw new HttpError(401, 'Sign in to continue.')
  const user = await env.AUTH.user(token)
  if (!user) throw new HttpError(401, 'Your session has expired. Sign in again.')
  return user
}
async function access(env: SharingEnv, user: User, id: string, pending = false) {
  const vault = await env.DB.prepare('SELECT * FROM vaults WHERE id = ?').bind(id).first<Vault>()
  if (!vault) throw new HttpError(404, 'Vault unavailable.')
  if (vault.owner_id === user.id) return { vault, role: 'owner' as const, scope: { type: 'all' } as ShareScope }
  const member = await env.DB.prepare('SELECT * FROM memberships WHERE vault_id = ? AND email = ?').bind(id, user.email).first<Member>()
  if (!member || (member.status !== 'active' && !(pending && member.status === 'pending'))) throw new HttpError(403, 'You do not have access to this vault.')
  return { vault, role: member.can_edit ? 'collaborator' as const : 'viewer' as const, scope: JSON.parse(member.scope) as ShareScope }
}
const storedSnapshot = SharedSnapshotSchema.and(z.object({ ownerPlan: PlanSchema.optional() }))
async function snapshot(env: SharingEnv, vault: Vault): Promise<StoredSnapshot> {
  if (!vault.payload) return { name: vault.name, records: [] }
  const object = await env.FILES.get(vault.payload)
  if (!object) throw new HttpError(503, 'Shared information is temporarily unavailable.')
  return storedSnapshot.parse(JSON.parse(new TextDecoder().decode(await decrypt(env, vault.id, await object.arrayBuffer(), vault.id))))
}
async function storeSnapshot(env: SharingEnv, id: string, value: StoredSnapshot) {
  const key = `vaults/${id}/${crypto.randomUUID()}`
  await env.FILES.put(key, await encrypt(env, id, encoder.encode(JSON.stringify(value)), id)); return key
}
async function registerSnapshot(env: SharingEnv, id: string, sourceId: string, owner: string, value: StoredSnapshot) {
  const path = `vaults/${id}/${crypto.randomUUID()}`
  // The insert provisions the key. Neither the row nor its key is visible until upload succeeds.
  await env.DB.transaction(async tx => {
    const inserted = await tx.prepare('INSERT INTO vaults (id, source_id, owner_id, name, revision, payload, updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(source_id) DO NOTHING')
      .bind(id, sourceId, owner, value.name, 1, path, stamp()).run()
    if (!inserted.meta.changes) throw new HttpError(409, 'This vault was already registered. Try again.')
    await env.FILES.put(path, await encrypt({ ...env, DB: tx }, id, encoder.encode(JSON.stringify(value)), id))
  })
}
async function audit(env: SharingEnv, vaultId: string, actor: string, action: string, recordId: string | null = null) {
  await env.DB.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?)').bind(crypto.randomUUID(), vaultId, actor, action, recordId, stamp()).run()
}
const allowed = (scope: ShareScope, id: string) => scope.type === 'all' || scope.recordIds.includes(id)
function requireOwner(role: string) { if (role !== 'owner') throw new HttpError(403, 'Only the owner can manage sharing.') }
function checkedWebFields(section: string, values: Record<string, string>) {
  try { return webFields(section, values) }
  catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Check your record.') }
}
async function webInput(request: Request) {
  const contentType = request.headers.get('Content-Type') || ''
  const schema = z.object({ baseRevision: z.number().int().positive(), change: WebChangeSchema })
  if (!contentType.startsWith('multipart/form-data')) return { ...schema.parse(await body(request, 256000)), file: null }
  const bytes = await readBytes(request, webMaxFile + 256000)
  try {
    const form = await new Response(new Uint8Array(bytes), { headers: { 'Content-Type': contentType } }).formData()
    const file = form.get('file')
    if (!file || typeof file === 'string' || !file.size || file.size > webMaxFile || file.name.length > 255) {
      throw new HttpError(400, 'Choose a nonempty file up to 10 MB with a name of 255 characters or fewer.')
    }
    return { ...schema.parse(JSON.parse(String(form.get('input')))), file }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(400, 'Check the file and record details and try again.')
  }
}
async function changeWebVault(env: SharingEnv, user: User, vault: Vault, request: Request) {
  const { change, baseRevision, file } = await webInput(request)
  const conflict = () => new HttpError(409, 'This vault changed elsewhere. Review the latest version before saving.')
  if (vault.revision !== baseRevision) throw conflict()
  const data = await snapshot(env, vault)
  if (data.origin !== 'web') throw new HttpError(400, 'Manage this vault from the desktop app.')
  if (data.ownerPlan) throw new HttpError(409, 'Open this vault in the updated web app.')
  if (file && change.action !== 'save') throw new HttpError(400, 'Select a record for this attachment.')
  const id = vault.id, updatedAt = stamp()
  const removed: string[] = []
  let fileKey = '', recordId: string | null = null
  if (change.action === 'rename') data.name = change.name
  else {
    const existing = data.records.find(item => item.id === change.id)
    if (change.id && !existing) throw new HttpError(404, 'This record was removed.')
    recordId = change.id || crypto.randomUUID()
    const attachments = (existing?.attachments ?? []).filter(item => {
      if (change.action === 'save' && !change.removeFiles.includes(item.id)) return true
      removed.push(`attachments/${id}/${item.id}/${item.checksum}`)
      return false
    })
    if (change.action === 'remove') data.records = data.records.filter(item => item.id !== change.id)
    else {
      if (existing && existing.section !== change.section) throw new HttpError(400, 'A record cannot change its category.')
      const content = checkedWebFields(change.section, change.values)
      const allFiles = data.records.flatMap(item => item.attachments)
      if ((!existing && data.records.length >= webFreeLimit) || (file && allFiles.length - removed.length >= webFreeLimit)) {
        if ((await accountEntitlement(env, user)).product === 'free') throw new HttpError(403, 'This free vault has room for five records and five files. Remove an item or use a Lifetime account.')
      }
      if (file) {
        const total = [...data.records.filter(item => item.id !== change.id).flatMap(item => item.attachments), ...attachments].reduce((sum, item) => sum + item.size, file.size)
        if (total > webMaxStorage || attachments.length >= 100) throw new HttpError(413, 'Web vaults hold 100 MB and up to 100 files per record. Remove a file to make room.')
        const bytes = await file.arrayBuffer(), checksum = hex(await crypto.subtle.digest('SHA-256', bytes)), fileId = crypto.randomUUID()
        fileKey = `attachments/${id}/${fileId}/${checksum}`
        attachments.push({ id: fileId, name: file.name, size: file.size, checksum })
        await env.FILES.put(fileKey, await encrypt(env, id, new Uint8Array(bytes), `${id}:${fileId}:${checksum}`))
      }
      const record = { ...content, id: recordId, version: (existing?.version ?? 0) + 1, updatedAt, updatedBy: user.email, attachments }
      if (existing) data.records[data.records.indexOf(existing)] = record
      else data.records.push(record)
    }
  }
  // Publish the new snapshot only after the attachment is durable. A losing writer
  // discards its unique objects and never touches the winner's files.
  let payload = ''
  try {
    SharedSnapshotSchema.parse(data)
    if (encoder.encode(JSON.stringify(data)).length > 10 * 1024 * 1024) throw new HttpError(413, 'This vault has reached the record storage limit.')
    payload = await storeSnapshot(env, id, data)
  } catch (error) {
    if (fileKey) await env.FILES.delete(fileKey)
    throw error
  }
  const result = await env.DB.prepare('UPDATE vaults SET payload=?,name=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=? AND revision=?').bind(payload, data.name, updatedAt, id, user.id, baseRevision).run()
  if (!result.meta.changes) {
    await Promise.all([payload, fileKey].filter(Boolean).map(key => env.FILES.delete(key)))
    throw conflict()
  }
  // A cleanup outage must not turn a committed save into a retry and duplicate records.
  const cleanup = await Promise.allSettled([audit(env, id, user.email, change.action, recordId), ...[vault.payload, ...removed].map(key => env.FILES.delete(key))])
  if (cleanup.some(result => result.status === 'rejected')) console.error('Web vault post-commit cleanup failed')
  if (change.action==='save' && !change.id) await milestone(env,request,user.id,'first_record_created')
  return json({ ...data, id, role: 'owner', scope: { type: 'all' }, storage: 'hosted', revision: baseRevision + 1, updatedAt })
}
async function savePlan(env: SharingEnv, user: User, vault: Vault, request: Request) {
  const contentType = request.headers.get('Content-Type') || ''
  let input: unknown
  let upload: File | null = null
  if (contentType.startsWith('multipart/form-data')) {
    const bytes = await readBytes(request, webMaxFile + 11 * 1024 * 1024)
    try {
      const form = await new Response(new Uint8Array(bytes), { headers: { 'Content-Type': contentType } }).formData()
      const file = form.get('file')
      if (!file || typeof file === 'string' || !file.size || file.size > webMaxFile) throw new Error()
      upload = file
      input = JSON.parse(String(form.get('input')))
    } catch { throw new HttpError(400, 'Choose a nonempty file up to 10 MB.') }
  } else input = await body(request)
  const { baseRevision, snapshot: next } = z.object({ baseRevision: z.number().int().positive(), snapshot: storedSnapshot }).parse(input)
  const previous = await snapshot(env, vault)
  if (previous.origin !== 'web' || next.origin !== 'web' || !next.ownerPlan) throw new HttpError(400, 'Only web vaults can be updated here.')
  if (vault.revision !== baseRevision) throw new HttpError(409, 'This vault changed on another device. Review the latest version before saving.')
  const id = vault.id, updatedAt = stamp()
  const old = new Map(previous.records.map(item => [item.id, item]))
  const files = next.records.flatMap(item => item.attachments)
  const prior = previous.records.flatMap(item => item.attachments)
  const before = new Map(prior.map(file => [file.id, file]))
  const active = new Set(files.map(file => file.id))
  if (active.size !== files.length || next.records.filter(item => item.kind === 'handoff').length !== 1) throw new HttpError(400, 'Invalid vault contents.')
  const entries = (data: SharedSnapshot) => data.records.filter(item => item.kind === 'entries').length
  if (entries(next) > Math.max(webFreeLimit, entries(previous)) || files.length > Math.max(webFreeLimit, prior.length)) {
    if ((await accountEntitlement(env, user)).product === 'free') throw new HttpError(403, 'Free Everkeep includes five entries and five attachments.')
  }
  if (files.reduce((sum, file) => sum + file.size, 0) > webMaxStorage) throw new HttpError(413, 'The web vault storage limit is 100 MB.')
  for (const item of next.records) {
    const existing = old.get(item.id)
    if (existing && existing.kind !== item.kind) throw new HttpError(400, 'A record cannot change type.')
    const unchanged = existing && recordContent(existing) === recordContent(item)
    item.version = unchanged ? existing.version : (existing?.version ?? 0) + 1
    item.updatedBy = unchanged ? existing.updatedBy : user.email
    item.updatedAt = unchanged ? existing.updatedAt : updatedAt
    for (const file of item.attachments) {
      const original = before.get(file.id)
      if (original && (original.checksum !== file.checksum || original.size !== file.size || !existing?.attachments.some(f => f.id === file.id))) {
        throw new HttpError(400, 'Existing attachments must stay with their original record.')
      }
    }
  }
  if (encoder.encode(JSON.stringify(next)).length > 10 * 1024 * 1024) throw new HttpError(413, 'This vault has reached its record storage limit.')
  const added = files.filter(file => !before.has(file.id))
  if (added.length !== (upload ? 1 : 0)) throw new HttpError(400, 'Select the file again before saving.')
  const key = (file: typeof files[number]) => `attachments/${id}/${file.id}/${file.checksum}`
  const payload = await storeSnapshot(env, id, next)
  if (upload) {
    try {
      const file = added[0], bytes = await upload.arrayBuffer()
      if (bytes.byteLength !== file.size || hex(await crypto.subtle.digest('SHA-256', bytes)) !== file.checksum) throw new HttpError(400, 'Attachment verification failed.')
      await env.FILES.put(key(file), await encrypt(env, id, new Uint8Array(bytes), `${id}:${file.id}:${file.checksum}`))
    } catch (error) { await env.FILES.delete(payload); throw error }
  }
  const result = await env.DB.prepare('UPDATE vaults SET payload=?,name=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=? AND revision=?').bind(payload, next.name, updatedAt, id, user.id, baseRevision).run()
  if (!result.meta.changes) {
    await env.FILES.delete(payload)
    // Concurrent retries can share an attachment key. Never delete the winner's file.
    if (added.length) {
      const winner = await access(env, user, id)
      const latest = await snapshot(env, winner.vault)
      if (!latest.records.some(item => item.attachments.some(file => key(file) === key(added[0])))) await env.FILES.delete(key(added[0]))
    }
    throw new HttpError(409, 'Another device updated your vault. Review the changes and try again.')
  }
  const removed = prior.filter(file => !active.has(file.id))
  const cleanup = await Promise.allSettled([audit(env, id, user.email, 'updated plan'), env.FILES.delete(vault.payload), ...removed.map(file => env.FILES.delete(key(file)))])
  if (cleanup.some(item => item.status === 'rejected')) console.error('Web plan cleanup failed')
  if (next.records.some(item=>!old.has(item.id) && item.kind!=='handoff')) await milestone(env,request,user.id,'first_record_created')
  return json({ revision: baseRevision + 1, updatedAt })
}
export function createSharingHandler(env: SharingEnv, dependencies: { mail?: (to: string, subject: string, text: string, key: string, html?: string) => Promise<void> } = {}) {
  async function mail(to: string, subject: string, text: string, key: string, html?: string) {
    if (dependencies.mail) return dependencies.mail(to, subject, text, key, html)
    if (!env.RESEND_API_KEY || !env.FROM_EMAIL) throw new HttpError(503, 'Email delivery is not configured.')
    const response = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify({ from: env.FROM_EMAIL, to: [to], subject, text, html }) })
    if (!response.ok) throw new HttpError(502, 'Email could not be sent. Please retry.')
  }
  const handle = async (request: Request): Promise<Response> => {
    try {
      const url = new URL(request.url), path = url.pathname
      if (!path.startsWith('/api/')) {
        const response = env.ASSETS ? await env.ASSETS.fetch(request) : new Response('Everkeep sharing', { status: 200 })
        const result = new Response(response.body, response)
        result.headers.set('Content-Security-Policy', `default-src 'self'; script-src 'self'${path.startsWith('/app/') ? " 'wasm-unsafe-eval'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`)
        result.headers.set('Referrer-Policy', 'no-referrer')
        return result
      }
      if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32 || !env.VAULT_KEYS) throw new HttpError(503, 'Sharing service is not configured.')
      const origin = request.headers.get('Origin')
      if (origin && origin !== new URL(env.PUBLIC_URL).origin) throw new HttpError(403, 'Origin not allowed.')
      if (path.startsWith('/api/growth/')) return await growthRoute(env,request,path,()=>currentUser(env,request),limit)
      if (path === '/api/billing/webhook' && request.method === 'POST') return json(await stripeWebhook(env, new TextDecoder().decode(await readBytes(request, 1024 * 1024)), request.headers.get('stripe-signature')))
      if (path === '/api/config' && request.method === 'GET') return json({ portalUrl: env.PUBLIC_URL, capabilities: ['file-sharing-v1', 'owner-vault-v1', 'e2ee-v1', ...(env.STRIPE_WEBHOOK_SECRET && env.STRIPE_SECRET_KEY && env.STRIPE_LIFETIME_PRICE_ID && env.STRIPE_PAYMENT_LINK_URL ? ['email-billing-v1'] : [])] })
      if (path === '/api/auth/request' && request.method === 'POST') {
        const { email } = z.object({ email: emailSchema }).parse(await body(request, 2000))
        await limit(env, `email:${await digest(email)}`, 5, 15 * 60000)
        await env.AUTH.requestCode(email)
        if(env.GROWTH_ENABLED && consentedId(request)){
          const known=await env.DB.prepare('SELECT 1 FROM users WHERE email=?').bind(email).first().catch(()=>true)
          if(!known)await signupStarted(env,request)
        }
        return json({ challengeId: crypto.randomUUID() })
      }
      if (path === '/api/auth/verify' && request.method === 'POST') {
        const input = z.object({ challengeId: idSchema, email: emailSchema, code: z.string().regex(/^\d{6}$/) }).parse(await body(request, 2000))
        await limit(env, `verify:${await digest(input.email)}`, 15, 15 * 60000)
        const session = await env.AUTH.verifyCode(input.email, input.code)
        // Account identities come from Supabase Auth, never from contact/subject records.
        const { id, email } = session.account
        const inserted = await env.DB.prepare('INSERT INTO users(id,email) VALUES(?,?) ON CONFLICT(id) DO NOTHING').bind(id, email).run()
        if (!inserted.meta.changes) await env.DB.prepare('UPDATE users SET email=? WHERE id=? AND email<>?').bind(email, id, email).run()
        await milestone(env,request,id,inserted.meta.changes===1?'signup_completed':'signin')
        return json(session)
      }
      if (path === '/api/auth/link' && request.method === 'POST') {
        const { tokenHash } = z.object({ tokenHash: z.string().min(32).max(256) }).strict().parse(await body(request, 1000))
        const session = await env.AUTH.verifyEmailLink(tokenHash)
        await env.DB.prepare('INSERT INTO users(id,email) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET email=excluded.email').bind(session.account.id, session.account.email).run()
        return json(session)
      }
      if (path === '/api/auth/refresh' && request.method === 'POST') {
        const { refreshToken } = z.object({ refreshToken: z.string().min(1).max(4096) }).parse(await body(request, 6000))
        return json(await env.AUTH.refresh(refreshToken))
      }
      const user = await currentUser(env, request)
      if (path.startsWith('/api/e2ee/')) {
        if (path === '/api/e2ee/create') await limit(env, `create:${user.id}`, 20, 86400000)
        return await accountEncryption(env, user, path, request)
      }
      if (path === '/api/billing/entitlement' && request.method === 'GET') return json(await accountEntitlement(env, user))
      if (path === '/api/billing/checkout' && request.method === 'GET') return json(accountCheckout(env, user))
      if (path === '/api/account' && request.method === 'GET') return json(user)
      if (path === '/api/auth/logout' && request.method === 'POST') {
        await env.AUTH.logout(request.headers.get('Authorization')!.slice(7))
        return json({})
      }
      if (path === '/api/vaults' && request.method === 'GET') {
        const rows = await env.DB.prepare("SELECT v.id,v.name,v.owner_id,v.payload,v.updated_at,m.can_edit,m.status FROM vaults v LEFT JOIN memberships m ON m.vault_id = v.id AND m.email = ? WHERE v.owner_id = ? OR m.status IN ('active','pending')").bind(user.email, user.id).all<Vault & { can_edit: number; status: string }>()
        return json(rows.results.map(row => ({ id: row.id, name: row.name, role: row.owner_id === user.id ? 'owner' : row.can_edit ? 'collaborator' : 'viewer', status: row.owner_id === user.id ? 'active' : row.status, updatedAt: row.updated_at, storage: isFile(row.payload) ? 'file' : 'hosted', ...(isSealed(row.payload) ? { encrypted: true } : {}) })))
      }
      if (path === '/api/file-vaults' && request.method === 'POST') {
        const input = z.object({ sourceId: idSchema, name: z.string().min(1).max(200) }).strict().parse(await body(request, 2000))
        await limit(env, `create:${user.id}`, 20, 86400000)
        const existing = await env.DB.prepare('SELECT * FROM vaults WHERE source_id=?').bind(input.sourceId).first<Vault>()
        if (existing) {
          if (existing.owner_id !== user.id) throw new HttpError(403, 'This vault already has an owner.')
          return json({ id: existing.id, owner: user, storage: isFile(existing.payload) ? 'file' : 'hosted' })
        }
        const id = crypto.randomUUID()
        try { await env.DB.prepare('INSERT INTO vaults VALUES(?,?,?,?,?,?,?)').bind(id, input.sourceId, user.id, input.name, 1, '', stamp()).run() }
        catch { throw new HttpError(409, 'Registration changed. Please retry.') }
        await audit(env, id, user.email, 'registered file ownership')
        return json({ id, owner: user, storage: 'file' }, 201)
      }
      if (path === '/api/web-vaults' && request.method === 'POST') {
        const input = z.object({ requestId: idSchema, name: webName, initial: storedSnapshot.optional() }).strict().parse(await body(request, 256000))
        if (input.initial && (!input.initial.ownerPlan || input.initial.records.length > 3 || input.initial.records.some(record => record.attachments.length || !['people', 'handoff'].includes(record.kind)))) throw new HttpError(400, 'Check the starting contacts for this vault.')
        await limit(env, `create:${user.id}`, 20, 86400000)
        const prior = await env.DB.prepare('SELECT * FROM vaults WHERE source_id = ?').bind(input.requestId).first<Vault>()
        if (prior) {
          if (prior.owner_id !== user.id || (await snapshot(env, prior)).origin !== 'web') throw new HttpError(409, 'Use a new creation request.')
          return json({ id: prior.id })
        }
        const id = crypto.randomUUID()
        await registerSnapshot(env, id, input.requestId, user.id, { records: [], ...input.initial, name: input.name, origin: 'web' })
        await audit(env, id, user.email, 'created web vault')
        await milestone(env,request,user.id,'onboarding_completed')
        return json({ id }, 201)
      }
      if (path === '/api/vaults' && request.method === 'POST') {
        const input = z.object({ sourceId: idSchema, snapshot: SharedSnapshotSchema }).parse(await body(request))
        await limit(env, `create:${user.id}`, 20, 86400000)
        if (input.snapshot.origin) throw new HttpError(400, 'Create a web vault from the web app.')
        const existing = await env.DB.prepare('SELECT * FROM vaults WHERE source_id = ?').bind(input.sourceId).first<Vault>()
        if (existing) { if (existing.owner_id !== user.id) throw new HttpError(403, 'This vault already has an owner. Ask them to invite you.'); return json({ id: existing.id, revision: existing.revision, existing: true }) }
        const id = crypto.randomUUID()
        await registerSnapshot(env, id, input.sourceId, user.id, input.snapshot)
        await audit(env, id, user.email, 'created')
        return json({ id, revision: 1, existing: false }, 201)
      }
      const match = path.match(/^\/api\/vaults\/([a-f0-9-]{36})(?:\/(.*))?$/)
      if (!match) throw new HttpError(404, 'Not found')
      const id = idSchema.parse(match[1]), tail = match[2] || ''
      const { vault, role, scope } = await access(env, user, id, tail === 'accept')
      if (tail === 'e2ee' || tail.startsWith('e2ee/')) return await encryptedVault(env, user, {vault,role,scope}, tail, request)
      if (isSealed(vault.payload) && !['members','accept','invite','audit'].includes(tail)) {
        throw new HttpError(426, 'This vault is end-to-end encrypted. Update Everkeep to open it.')
      }
      if (request.method === 'POST' && (tail === 'owner-key' || tail === 'file-packages') && vault.payload && (await snapshot(env, vault)).origin === 'web') {
        throw new HttpError(400, 'Web vaults do not use desktop file keys.')
      }
      if (tail === 'owner-key' && ['GET', 'POST'].includes(request.method)) {
        requireOwner(role)
        // Kept separate from recipient keys: even an all-record collaborator cannot unlock the original.
        if (request.method === 'POST') {
          const secret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
          const sealed = await encrypt(env, id, encoder.encode(secret), `owner:${id}`)
          const payload = btoa(Array.from(sealed, b => String.fromCharCode(b)).join(''))
          await env.DB.prepare('INSERT INTO owner_vault_keys(vault_id,key_payload) VALUES(?,?) ON CONFLICT(vault_id) DO NOTHING').bind(id, payload).run()
        }
        const row = await env.DB.prepare('SELECT key_payload FROM owner_vault_keys WHERE vault_id=?').bind(id).first<{ key_payload: string }>()
        if (!row) throw new HttpError(404, 'Owner protection is not registered for this vault.')
        const sealed = Uint8Array.from(atob(row.key_payload), c => c.charCodeAt(0))
        const secret = new TextDecoder().decode(await decrypt(env, id, sealed.buffer, `owner:${id}`))
        return json({ secret, owner: user, vaultId: id })
      }
      if (tail === 'file-packages' && request.method === 'POST') {
        requireOwner(role)
        const { recordIds } = z.object({ recordIds: z.array(idSchema).max(10000).refine(ids => new Set(ids).size === ids.length) }).strict().parse(await body(request, 500000))
        await limit(env, `file-package:${user.id}`, 100, 86400000)
        const packageId = crypto.randomUUID(), keys: Record<string, string> = {}
        for (const recordId of recordIds) keys[recordId] = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
        const sealed = await encrypt(env, id, encoder.encode(JSON.stringify(keys)), `${id}:${packageId}`)
        const payload = btoa(Array.from(sealed, b => String.fromCharCode(b)).join(''))
        await env.DB.prepare('INSERT INTO file_packages(id,vault_id,keys_payload,created_at) VALUES(?,?,?,?)').bind(packageId, id, payload, stamp()).run()
        return json({ packageId, owner: user, keys, role: 'owner', scope: { type: 'all' } })
      }
      const packageMatch = tail.match(/^file-packages\/([a-f0-9-]{36})$/)
      if (packageMatch && request.method === 'GET') {
        const packageId = idSchema.parse(packageMatch[1])
        const row = await env.DB.prepare('SELECT keys_payload FROM file_packages WHERE id=? AND vault_id=?').bind(packageId, id).first<{ keys_payload: string }>()
        if (!row) throw new HttpError(404, 'This file is not registered with this vault.')
        const sealed = Uint8Array.from(atob(row.keys_payload), c => c.charCodeAt(0))
        const keys = JSON.parse(new TextDecoder().decode(await decrypt(env, id, sealed.buffer, `${id}:${packageId}`))) as Record<string, string>
        const owner = await env.DB.prepare('SELECT id,email FROM users WHERE id=?').bind(vault.owner_id).first<User>()
        return json({ actor: user, owner, role, scope, keys: Object.fromEntries(Object.entries(keys).filter(([recordId]) => allowed(scope, recordId))) })
      }
      if (tail === 'accept' && request.method === 'POST') {
        await env.DB.prepare("UPDATE memberships SET status='active',updated_at=? WHERE vault_id=? AND email=? AND status='pending'").bind(stamp(), id, user.email).run()
        return json({})
      }
      if (tail === 'plan' && request.method === 'PUT') {
        requireOwner(role)
        return await savePlan(env, user, vault, request)
      }
      if (tail === 'plan' && request.method === 'GET') requireOwner(role)
      if ((!tail || tail === 'plan') && request.method === 'GET') {
        const data = await snapshot(env, vault)
        return json({ id, ...(tail === 'plan' ? { ownerPlan: data.ownerPlan } : {}), origin: data.origin, revision: vault.revision, name: data.name, role, scope, updatedAt: vault.updated_at, records: visibleRecords(data, scope), storage: isFile(vault.payload) ? 'file' : 'hosted' })
      }
      if (tail === 'delete-web-vault' && request.method === 'POST') {
        requireOwner(role)
        const input = z.object({ baseRevision: z.number().int().positive(), name: webName }).strict().parse(await body(request, 2000))
        const data = await snapshot(env, vault)
        if (data.origin !== 'web') throw new HttpError(400, 'Only web vaults can be removed here.')
        if (input.name !== data.name || vault.revision !== input.baseRevision) throw new HttpError(409, 'Reopen the vault and confirm its current name before deleting.')
        // Lock and check the same revision throughout the transaction. Never remove
        // memberships from a vault which changed while the owner was reviewing it.
        const where = 'id=? AND owner_id=? AND revision=?'
        const args = [id, user.id, input.baseRevision]
        await env.DB.batch([
          env.DB.prepare(`UPDATE vaults SET revision=revision WHERE ${where}`).bind(...args),
          ...['memberships', 'invitations', 'audit'].map(table =>
            env.DB.prepare(`DELETE FROM ${table} WHERE vault_id=? AND EXISTS (SELECT 1 FROM vaults WHERE ${where})`).bind(id, ...args)),
          env.DB.prepare(`DELETE FROM vaults WHERE ${where}`).bind(...args)
        ])
        if (await env.DB.prepare('SELECT id FROM vaults WHERE id=?').bind(id).first()) throw new HttpError(409, 'The vault changed. Reopen it to review the changes.')
        const keys = [vault.payload, ...data.records.flatMap(record => record.attachments.map(file => `attachments/${id}/${file.id}/${file.checksum}`))]
        for (let start = 0; start < keys.length; start += 5) {
          const cleanup = await Promise.allSettled(keys.slice(start, start + 5).map(key => env.FILES.delete(key)))
          if (cleanup.some(result => result.status === 'rejected')) console.error('Web vault object cleanup failed')
        }
        return json({ deleted: true })
      }
      if (tail === 'web' && request.method === 'PUT') {
        requireOwner(role)
        return await changeWebVault(env, user, vault, request)
      }
      if (tail === 'snapshot' && request.method === 'PUT') {
        requireOwner(role)
        const input = z.object({ baseRevision: z.number().int().positive(), snapshot: SharedSnapshotSchema }).parse(await body(request))
        if (input.baseRevision !== vault.revision) throw new HttpError(409, 'The shared vault changed. Sync again before publishing.')
        const previous = await snapshot(env, vault)
        if (previous.origin || input.snapshot.origin) throw new HttpError(400, 'Use the web app to manage this vault.')
        for (const record of input.snapshot.records) {
          const old = previous.records.find(item => item.id === record.id)
          record.version = old ? recordContent(old) === recordContent(record) ? old.version : old.version + 1 : 1
          record.updatedBy = old && recordContent(old) === recordContent(record) ? old.updatedBy : user.email
          record.updatedAt = old && recordContent(old) === recordContent(record) ? old.updatedAt : stamp()
        }
        const payload = await storeSnapshot(env, id, input.snapshot), updatedAt = stamp()
        const changed = await env.DB.prepare('UPDATE vaults SET payload=?,name=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=? AND revision=?').bind(payload, input.snapshot.name, updatedAt, id, user.id, input.baseRevision).run()
        if (!changed.meta.changes) { await env.FILES.delete(payload); throw new HttpError(409, 'Another edit arrived. Sync again.') }
        if (vault.payload) await env.FILES.delete(vault.payload)
        await audit(env, id, user.email, 'synchronized')
        return json({ revision: vault.revision + 1, updatedAt })
      }
      if (tail === 'members' && request.method === 'GET') {
        requireOwner(role)
        const members = await env.DB.prepare('SELECT * FROM memberships WHERE vault_id=?').bind(id).all<Member>()
        return json(members.results.map(member => ({ email: member.email, scope: JSON.parse(member.scope), canEdit: Boolean(member.can_edit), status: member.status, emailStatus: member.email_status, updatedAt: member.updated_at })))
      }
      if (tail === 'invite' && request.method === 'POST') {
        requireOwner(role)
        const input = InvitationSchema.parse(await body(request, 200000))
        if ((isSealed(vault.payload) || !vault.payload) && input.password) throw new HttpError(400, 'File access uses verified email, not the original vault password.')
        if (input.email === user.email) throw new HttpError(400, 'You already own this vault.')
        const secure = isSealed(vault.payload)
        const data = secure ? (await encryptedDocument(env.DB, id)).doc : await snapshot(env, vault)
        if (!isFile(vault.payload) && input.scope.type === 'selected' && input.scope.recordIds.some(recordId => !data.records.some(record => record.id === recordId))) throw new HttpError(400, 'One of the selected records is no longer available.')
        if (secure) {
          const member = await env.DB.prepare('SELECT * FROM memberships WHERE vault_id=? AND email=?').bind(id,input.email).first<Member>()
          if (member && member.status !== 'revoked' && (member.scope !== JSON.stringify(input.scope) || Boolean(member.can_edit) !== input.canEdit)) throw new HttpError(409, 'Change access in People with access.')
        }
        const fingerprint = await digest(`${env.AUTH_SECRET}:${JSON.stringify(input)}`)
        const prior = await env.DB.prepare('SELECT * FROM invitations WHERE request_id=?').bind(input.requestId).first<{ vault_id: string; digest: string; status: string }>()
        if (prior && (prior.vault_id !== id || prior.digest !== fingerprint)) throw new HttpError(409, 'Use a new invitation request after changing its contents.')
        if (prior?.status === 'sent') return json({ sent: true })
        await limit(env, `invite:${user.id}`, 30, 3600000)
        await env.DB.batch([
          env.DB.prepare("INSERT INTO invitations VALUES(?,?,?,?,?,?) ON CONFLICT(request_id) DO NOTHING").bind(input.requestId, id, input.email, fingerprint, 'pending', stamp()),
          env.DB.prepare("INSERT INTO memberships VALUES(?,?,?,?,?,?,?) ON CONFLICT(vault_id,email) DO UPDATE SET scope=excluded.scope,can_edit=excluded.can_edit,status=CASE WHEN memberships.status='active' THEN 'active' ELSE 'pending' END,email_status='pending',updated_at=excluded.updated_at").bind(id, input.email, JSON.stringify(input.scope), input.canEdit ? 1 : 0, 'pending', 'pending', stamp())
        ])
        try {
          const owner = user.email
          const tokenHash = await env.AUTH.createEmailLink(input.email)
          const invitationUrl = `${env.PUBLIC_URL.replace(/\/$/, '')}/#vault/${id}?token_hash=${encodeURIComponent(tokenHash)}`
          await mail(input.email, `${owner} shared ${vault.name} with you`, invitationText(vault.name, owner, invitationUrl, input, isFile(vault.payload) ? 'file' : 'hosted') + '\n\nThis personal sign-in link expires and can be used once. Do not forward it. If it expires, use email sign-in on the portal.', `${input.requestId}:${await digest(tokenHash)}`, invitationHtml(vault.name, owner, invitationUrl, input, isFile(vault.payload) ? 'file' : 'hosted'))
          await env.DB.batch([env.DB.prepare("UPDATE invitations SET status='sent' WHERE request_id=?").bind(input.requestId), env.DB.prepare("UPDATE memberships SET email_status='sent' WHERE vault_id=? AND email=?").bind(id, input.email)])
        } catch (error) { await env.DB.prepare("UPDATE memberships SET email_status='failed' WHERE vault_id=? AND email=?").bind(id, input.email).run(); throw error }
        await audit(env, id, user.email, `invited ${input.email}`)
        return json({ sent: true })
      }
      if (tail === 'grant' && request.method === 'PATCH') {
        requireOwner(role); const input = GrantSchema.parse(await body(request, 200000))
        const data = await snapshot(env, vault)
        if (vault.payload && input.scope.type === 'selected' && input.scope.recordIds.some(recordId => !data.records.some(record => record.id === recordId))) throw new HttpError(400, 'A selected record is unavailable.')
        const result = await env.DB.prepare("UPDATE memberships SET scope=?,can_edit=?,updated_at=? WHERE vault_id=? AND email=? AND status != 'revoked'").bind(JSON.stringify(input.scope), input.canEdit ? 1 : 0, stamp(), id, input.email).run()
        if (!result.meta.changes) throw new HttpError(404, 'Invite this person before changing their access.')
        await audit(env, id, user.email, `changed access for ${input.email}`); return json({})
      }
      if (tail === 'revoke' && request.method === 'POST') {
        requireOwner(role); const { email } = z.object({ email: emailSchema }).parse(await body(request, 2000))
        await env.DB.prepare("UPDATE memberships SET status='revoked',updated_at=? WHERE vault_id=? AND email=?").bind(stamp(), id, email).run()
        await audit(env, id, user.email, `revoked ${email}`); return json({})
      }
      if (tail === 'audit' && request.method === 'GET') { requireOwner(role); return json((await env.DB.prepare('SELECT actor,action,record_id,created_at FROM audit WHERE vault_id=? ORDER BY created_at DESC LIMIT 100').bind(id).all()).results) }
      const editMatch = tail.match(/^records\/([a-f0-9-]{36})$/)
      if (editMatch && request.method === 'PATCH') {
        if (role === 'viewer' || !allowed(scope, editMatch[1])) throw new HttpError(403, 'You cannot edit this record.')
        const input = z.object({ baseVersion: z.number().int().positive(), values: z.record(z.string().max(20000)) }).parse(await body(request, 200000))
        for (let attempt = 0; attempt < 3; attempt++) {
          const latest = await access(env, user, id)
          if (latest.role === 'viewer' || !allowed(latest.scope, editMatch[1])) throw new HttpError(403, 'Your editing access has changed.')
          const data = await snapshot(env, latest.vault), record = data.records.find(item => item.id === editMatch[1])
          if (!record) throw new HttpError(404, 'Record unavailable.')
          if (record.version !== input.baseVersion) return json({ error: 'Someone changed this record. Review the latest version before saving.', current: record }, 409)
          for (const [key, value] of Object.entries(input.values)) {
            const field = record.fields[key]
            if (!field?.editable) throw new HttpError(403, 'This field is not editable.')
            if ((field.required && !value.trim()) || value.length > (field.maxLength ?? 20000) || (field.options && !field.options.some(option => option.value === value))) throw new HttpError(400, `Check ${field.label}.`)
            field.value = value
          }
          record.title = record.fields.fullName?.value || record.fields.accountName?.value || record.fields.institution?.value || record.fields._title?.value || record.title
          if (data.origin === 'web' && !data.ownerPlan) Object.assign(record, checkedWebFields(record.section, Object.fromEntries(Object.entries(record.fields).map(([key, field]) => [key, field.value]))))
          record.version++; record.updatedAt = stamp(); record.updatedBy = user.email
          const payload = await storeSnapshot(env, id, data)
          // Membership is checked again in the same statement that commits the edit.
          const changed = await env.DB.prepare("UPDATE vaults SET payload=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND (owner_id=? OR EXISTS (SELECT 1 FROM memberships WHERE vault_id=? AND email=? AND status='active' AND can_edit=1 AND scope=?))").bind(payload, stamp(), id, latest.vault.revision, user.id, id, user.email, JSON.stringify(latest.scope)).run()
          if (changed.meta.changes) { await env.FILES.delete(latest.vault.payload); await audit(env, id, user.email, 'edited', record.id); return json(record) }
          await env.FILES.delete(payload)
        }
        throw new HttpError(409, 'The vault is changing. Try saving again.')
      }
      const fileMatch = tail.match(/^records\/([a-f0-9-]{36})\/attachments\/([a-f0-9-]{36})$/)
      if (fileMatch && (request.method === 'GET' || request.method === 'PUT')) {
        const data = await snapshot(env, vault), record = data.records.find(item => item.id === fileMatch[1])
        if (!record || !allowed(scope, record.id)) throw new HttpError(403, 'Attachment unavailable.')
        const file = record.attachments.find(item => item.id === fileMatch[2])
        if (!file) throw new HttpError(404, 'Attachment unavailable.')
        const key = `attachments/${id}/${file.id}/${file.checksum}`, context = `${id}:${file.id}:${file.checksum}`
        if (request.method === 'PUT') {
          requireOwner(role)
          const bytes = (await readBytes(request, Math.min(file.size, 50 * 1024 * 1024))).buffer
          if (bytes.byteLength !== file.size || bytes.byteLength > 50 * 1024 * 1024 || hex(await crypto.subtle.digest('SHA-256', bytes)) !== file.checksum) throw new HttpError(400, 'Attachment does not match its record.')
          await env.FILES.put(key, await encrypt(env, id, new Uint8Array(bytes), context)); return json({})
        }
        const fileObject = await env.FILES.get(key)
        if (!fileObject) throw new HttpError(409, 'This attachment has not finished syncing. Please try later.')
        const bytes = await decrypt(env, id, await fileObject.arrayBuffer(), context)
        return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
      }
      throw new HttpError(404, 'Not found')
    } catch (error) {
      if (error instanceof HttpError || error instanceof AuthError || error instanceof BillingError) return json({ error: error.message }, error.status)
      if (error instanceof z.ZodError) return json({ error: error.issues.map(issue => issue.message).join('; ') }, 400)
      return json({ error: 'The sharing service could not complete this request.' }, 500)
    }
  }
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin')
    const allowedOrigin = new URL(env.PUBLIC_URL).origin
    if (origin && origin !== allowedOrigin) return json({ error: 'Origin not allowed.' }, 403)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': allowedOrigin, 'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'authorization,content-type,x-everkeep-client,x-everkeep-growth', 'Access-Control-Max-Age': '600', Vary: 'Origin' } })
    const response = await handle(request)
    response.headers.set('Access-Control-Allow-Origin', allowedOrigin)
    response.headers.set('Access-Control-Expose-Headers', 'Content-Disposition')
    response.headers.set('Vary', 'Origin')
    return response
  }

}

