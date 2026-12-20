import { SharedRecordSchema, recordContent, type SharedRecord, type ShareGrant, type ShareScope, type SharingAccount } from '../sharing'
import type { StoredSnapshot } from '../../../supabase/functions/_shared/sharing/plan'
import type { Box, CipherRecord, Document, Mode } from '../../../supabase/functions/_shared/sharing/envelope'
import { aes, hex, pack, unpack, wrap, unwrap, randomKey, type Contact, type Identity } from './identity'

type Keys = Record<string,string>
export interface FileKey { blob: string; secret: string; checksum: string }
type Grant = Contact & Pick<ShareGrant,'scope'>
export interface Ring {
  name: string
  keys: Keys
  policies: Keys
  packages: Record<string, Keys>
  private?: { plan?: StoredSnapshot['ownerPlan']; unlock?: string; grants: Grant[] }
}
export interface Remote {
  id: string; revision: number; seq: number; owner: SharingAccount; ownerPublicKey: string
  scope: ShareScope; role: 'owner' | 'viewer' | 'collaborator'; updatedAt: string
  type: Mode; box: Box | null; records: CipherRecord[]
}
export type Content = { ring: Ring; records: SharedRecord[]; files: Record<string,FileKey> }
const allowed = (scope: ShareScope, id: string) => scope.type === 'all' || scope.recordIds.includes(id)
function subset(keys: Keys, scope: ShareScope) {
  return Object.fromEntries(Object.entries(keys).filter(([id]) => allowed(scope,id)))
}
export function fileKeys(records: SharedRecord[], prior: Record<string,FileKey> = {}) {
  return Object.fromEntries(records.flatMap(r => r.attachments.map(f => [f.id, prior[f.id]?.checksum === f.checksum
    ? prior[f.id] : { blob: crypto.randomUUID(), secret: randomKey(), checksum: f.checksum }] as const)))
}

// A collaborator can change values of editable fields. Only an owner-issued
// envelope can authorize a new schema, protected value or attachment identity.
async function policy(item: SharedRecord, files: Record<string,FileKey>) {
  const fields = Object.entries(item.fields).map(([name,f]) => [name,{ ...f, value:f.editable ? null : f.value }])
  const fixed = [item.id,item.kind,item.section,fields,item.attachments.map(f => [f,files[f.id]])]
  return hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(fixed))))
}
export async function encodeRecord(id: string, item: SharedRecord, secret: string, files: Record<string,FileKey>): Promise<CipherRecord> {
  const ownFiles = Object.fromEntries(item.attachments.map(f => [f.id,files[f.id]]))
  const body = await pack(await aes(secret), { item, files: ownFiles }, ['record',id,item.id,String(item.version)])
  return { id: item.id, version: item.version, body, files: Object.values(ownFiles).map(f => f.blob) }
}

// Re-seal with fresh independent record keys on owner writes, including access reductions.
// Immutable file ciphertext is addressed by random ID. Changed files get fresh keys.
export async function encodeDocument(me: Identity, id: string, content: Content): Promise<Document> {
  const { ring, records, files } = content
  if (!ring.private) throw new Error('Owner access required.')
  const keys = Object.fromEntries(records.map(r => [r.id, randomKey()]))
  const policies: Keys = {}
  for (const item of records) policies[item.id] = await policy(SharedRecordSchema.parse(item),files)
  const owner = await wrap(me,id,null,{ ...ring, keys, policies })
  const shares = await Promise.all(ring.private.grants.map(async contact => {
    const packages = Object.fromEntries(Object.entries(ring.packages).map(([p, values]) => [p,subset(values,contact.scope)]))
    const value: Ring = { name: ring.name, keys: subset(keys,contact.scope), policies: subset(policies,contact.scope), packages }
    return { email: contact.email, box: await wrap(me,id,contact,value), label:await wrap(me,id,contact,ring.name,'title') }
  }))
  const sealed = []
  for (const item of records) sealed.push(await encodeRecord(id,item,keys[item.id],files))
  return { owner, label:await wrap(me,id,null,ring.name,'title'), shares, records: sealed, entries: records.filter(r => r.kind === 'entries').length }
}

export async function decodeDocument(me: Identity, remote: Remote): Promise<Content> {
  const { id, box, owner, ownerPublicKey } = remote
  if (!box) throw new Error('Ask the owner to approve your encryption key before opening this vault.')
  if (remote.role === 'owner' && (me.account.id !== owner.id || ownerPublicKey !== me.publicKey)) throw new Error('Unexpected vault identity.')
  const ring = await unwrap<Ring>(me,id,{ ...owner, publicKey: ownerPublicKey },box)
  if ((remote.role === 'owner') !== !!ring.private) throw new Error('Incorrect access envelope.')
  const records: SharedRecord[] = [], files: Record<string, FileKey> = {}
  for (const r of remote.records) {
    if (!allowed(remote.scope,r.id) || !ring.keys[r.id]) throw new Error('Unexpected shared record.')
    const data = await unpack<{item: SharedRecord; files: Record<string,FileKey>}>(await aes(ring.keys[r.id]),r.body,['record',id,r.id,String(r.version)])
    const item = SharedRecordSchema.parse(data.item)
    if (r.id !== item.id || r.version !== item.version || r.files.length !== item.attachments.length) throw new Error('Record verification failed.')
    for (const [index,f] of item.attachments.entries()) {
      const file = data.files[f.id]
      if (files[f.id] || !file || file.blob !== r.files[index] || file.checksum !== f.checksum) throw new Error('Attachment verification failed.')
      files[f.id] = file
    }
    if (await policy(item,files) !== ring.policies[item.id]) throw new Error('A protected field or attachment changed. This record could not be verified.')
    records.push(item)
  }
  if (Object.keys(ring.keys).length !== records.length || new Set(records.map(r => r.id)).size !== records.length) throw new Error('Encrypted records are missing. Reopen the vault.')
  return { ring, records, files }
}
export function prepareSnapshot(snapshot: StoredSnapshot, user: SharingAccount, previous?: Content): Content {
  const prior = new Map(previous?.records.map(item => [item.id,item]))
  const records = snapshot.records.map(raw => {
    const item = SharedRecordSchema.parse(raw)
    const old = prior.get(item.id)
    if (old && recordContent(old) === recordContent(item)) return old
    return { ...item, version: (old?.version ?? 0) + 1, updatedBy: user.email, updatedAt: new Date().toISOString() }
  })
  const ring: Ring = { name: snapshot.name, keys: {}, policies: {}, packages: previous?.ring.packages ?? {},
    private: { grants: previous?.ring.private?.grants ?? [], unlock: previous?.ring.private?.unlock, plan: snapshot.ownerPlan } }
  return { ring, records, files: fileKeys(records,previous?.files) }
}
