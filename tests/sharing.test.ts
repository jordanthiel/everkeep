import { VaultTransport } from '../src/shared/e2ee/transport'
import { decodeDocument, type Remote } from '../src/shared/e2ee/document'
import type { SharedVaultView, SharedRecord } from '../src/shared/sharing'
import { testDevice } from './fixtures/test-device'
import { testVaultKeys, testTransaction } from './fixtures/vault-keys'
import { planTables } from '../supabase/functions/_shared/sharing/plan'
import { createAccessFile, openRecord } from '../src/shared/accessFile'
import type { FileAccess } from '../src/shared/sharing'
import { authFixture } from './fixtures/sharing-auth'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { readFileSync } from 'fs'
import { randomUUID, createHash } from 'crypto'
import { createSharingHandler, type SharingEnv } from '../supabase/functions/_shared/sharing/handler'
import { mergeSnapshots, type SharedSnapshot } from '../src/shared/sharing'

let db: Database.Database
let handler: ReturnType<typeof createSharingHandler>
let mails: { to: string; text: string; key: string }[]
let objects: Map<string, Uint8Array>
let environment: SharingEnv
let failMail = false
let failUpload = false
class Statement {
  constructor(readonly sql: string, readonly values: unknown[] = []) {}
  bind(...values: unknown[]) { return new Statement(this.sql, values) }
  async first<T>() { return (db.prepare(this.sql).get(...this.values) as T) ?? null }
  async all<T>() { return { results: db.prepare(this.sql).all(...this.values) as T[] } }
  async run() { return { meta: { changes: db.prepare(this.sql).run(...this.values).changes } } }
}
beforeEach(() => {
  db = new Database(':memory:'); db.exec(readFileSync('tests/fixtures/sharing-sqlite.sql', 'utf8')); mails = []; objects = new Map(); failMail = false; failUpload = false
  const env: SharingEnv = {
    AUTH: authFixture((to, text) => mails.push({ to, text, key: 'supabase-auth' })),
    DB: { transaction: testTransaction(db), prepare: sql => new Statement(sql), batch: async statements => db.transaction(() => statements.map(statement => { const s = statement as Statement; return db.prepare(s.sql).run(...s.values) }))() },
    FILES: { put: async (key, value) => { if (failUpload) throw new Error('Failed storage write'); objects.set(key, typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value)) }, get: async key => objects.has(key) ? { arrayBuffer: async () => new Uint8Array(objects.get(key)!).buffer } : null, delete: async key => { objects.delete(key) } },
    PUBLIC_URL: 'https://share.example.com', FROM_EMAIL: 'sharing@example.com', RESEND_API_KEY: '', AUTH_SECRET: 'test-secret-'.repeat(5), VAULT_KEYS: testVaultKeys()
  }
  environment = env
  handler = createSharingHandler(env, { mail: async (to, _subject, text, key) => { if (failMail) throw new Error('Mail failed'); mails.push({ to, text, key }) } })
})
afterEach(() => db.close())
async function call(path: string, token = '', method = 'GET', input?: unknown) {
  return handler(new Request(`https://share.example.com/api${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Everkeep-Client': 'desktop', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: input === undefined ? undefined : JSON.stringify(input) }))
}
async function signIn(email: string) {
  const response = await call('/auth/request', '', 'POST', { email }); expect(response.status).toBe(200)
  const { challengeId } = await response.json() as { challengeId: string }
  const code = mails.at(-1)!.text.match(/\b\d{6}\b/)![0]
  const verified = await call('/auth/verify', '', 'POST', { challengeId, email, code }); expect(verified.status).toBe(200)
  return (await verified.json() as { token: string }).token
}
const snapshot = (): SharedSnapshot => ({ name: 'Family vault', records: ['Care notes', 'Private letter'].map(title => ({ id: randomUUID(), kind: 'entries', section: 'Notes', title, version: 1, attachments: [], fields: { _title: { value: title, label: 'Name', editable: true, required: true, maxLength: 300 }, notes: { value: `Secret ${title}`, label: 'Notes', editable: true }, relationship: { value: 'Spouse', label: 'Relationship', editable: false } } })) })
async function publish(token: string, data = snapshot(), sourceId = randomUUID()) {
  const response = await call('/vaults', token, 'POST', { sourceId, snapshot: data }); expect(response.status).toBe(201)
  return { id: (await response.json() as { id: string }).id, data, sourceId }
}
describe('verified shared vault access', () => {
  it('rolls back a new vault when its first encrypted upload fails and allows a retry', async () => {
    const owner = await signIn('retry@example.com')
    const input = { requestId: randomUUID(), name: 'New vault' }
    failUpload = true
    expect((await call('/web-vaults', owner, 'POST', input)).status).toBe(500)
    expect(db.prepare('SELECT count(*) AS n FROM vaults').get()).toEqual({ n: 0 })
    failUpload = false
    expect((await call('/web-vaults', owner, 'POST', input)).status).toBe(201)
    expect(objects.size).toBe(1)
  })
  it('makes codes single-use and limits incorrect attempts', async () => {
    const email = 'owner@example.com'; const { challengeId } = await (await call('/auth/request', '', 'POST', { email })).json() as { challengeId: string }
    const code = mails[0].text.match(/\b\d{6}\b/)![0]
    expect((await call('/auth/verify', '', 'POST', { challengeId, email: 'other@example.com', code })).status).toBe(401)
    expect((await call('/auth/verify', '', 'POST', { challengeId, email, code })).status).toBe(200)
    expect((await call('/auth/verify', '', 'POST', { challengeId, email, code })).status).toBe(401)
    const next = await (await call('/auth/request', '', 'POST', { email })).json() as { challengeId: string }
    for (let i = 0; i < 5; i++) await call('/auth/verify', '', 'POST', { ...next, email, code: 'abcdef' }) // malformed input does not consume a valid attempt
    const actual = mails.at(-1)!.text.match(/\b\d{6}\b/)![0]
    for (let i = 0; i < 5; i++) expect((await call('/auth/verify', '', 'POST', { ...next, email, code: actual === '000000' ? '111111' : '000000' })).status).toBe(401)
    expect((await call('/auth/verify', '', 'POST', { ...next, email, code: actual })).status).toBe(401)
  })
  it('filters records, denies viewer writes, permits scoped collaboration, and enforces revocation', async () => {
    const owner = await signIn('owner@example.com'), child = await signIn('child@example.com'), stranger = await signIn('stranger@example.com')
    const { id, data, sourceId } = await publish(owner), recordId = data.records[0].id
    const grant = { email: 'child@example.com', scope: { type: 'selected', recordIds: [recordId] }, canEdit: false }
    expect((await call(`/vaults/${id}/invite`, owner, 'POST', { ...grant, requestId: randomUUID() })).status).toBe(200)
    expect((await call(`/vaults/${id}`, child)).status).toBe(403)
    expect((await call(`/vaults/${id}/accept`, stranger, 'POST', {})).status).toBe(403)
    expect((await call(`/vaults/${id}/accept`, child, 'POST', {})).status).toBe(200)
    const view = await (await call(`/vaults/${id}`, child)).json() as SharedSnapshot
    expect(view.records.map(record => record.id)).toEqual([recordId]); expect(JSON.stringify(view)).not.toContain('Private letter')
    const edit = { baseVersion: 1, values: { notes: 'Updated care instructions' } }
    expect((await call(`/vaults/${id}/records/${recordId}`, child, 'PATCH', edit)).status).toBe(403)
    expect((await call(`/vaults/${id}/grant`, child, 'PATCH', { ...grant, canEdit: true })).status).toBe(403)
    expect((await call('/vaults', child, 'POST', { sourceId, snapshot: data })).status).toBe(403)
    expect((await call(`/vaults/${id}/grant`, owner, 'PATCH', { ...grant, canEdit: true })).status).toBe(200)
    expect((await call(`/vaults/${id}/records/${data.records[1].id}`, child, 'PATCH', edit)).status).toBe(403)
    const saved = await call(`/vaults/${id}/records/${recordId}`, child, 'PATCH', edit); expect(saved.status).toBe(200); expect(await saved.json()).toMatchObject({ version: 2, updatedBy: 'child@example.com' })
    expect((await call(`/vaults/${id}/records/${recordId}`, child, 'PATCH', edit)).status).toBe(409)
    expect((await call(`/vaults/${id}/records/${recordId}`, child, 'PATCH', { baseVersion: 2, values: { relationship: 'Owner' } })).status).toBe(403)
    expect((await call(`/vaults/${id}/records/${recordId}`, child, 'PATCH', { baseVersion: 2, values: { _title: '' } })).status).toBe(400)
    expect((await call(`/vaults/${id}/members`, child)).status).toBe(403)
    expect((await call(`/vaults/${id}/revoke`, owner, 'POST', { email: grant.email })).status).toBe(200)
    expect((await call(`/vaults/${id}`, child)).status).toBe(403)
    expect((await call(`/vaults/${id}/records/${recordId}`, child, 'PATCH', { ...edit, baseVersion: 2 })).status).toBe(403)
  })
  it('encrypts payloads and attachments and never stores invitation passwords', async () => {
    const owner = await signIn('owner@example.com'), viewer = await signIn('viewer@example.com'), data = snapshot()
    const bytes = Buffer.from('Highly private attachment'), fileId = randomUUID(); data.records[1].attachments = [{ id: fileId, name: 'private.txt', size: bytes.length, checksum: createHash('sha256').update(bytes).digest('hex') }]
    const { id } = await publish(owner, data)
    const filePath = `/vaults/${id}/records/${data.records[1].id}/attachments/${fileId}`
    expect((await handler(new Request(`https://share.example.com/api${filePath}`, { method: 'PUT', headers: { Authorization: `Bearer ${owner}` }, body: bytes }))).status).toBe(200)
    const invite = { email: 'viewer@example.com', scope: { type: 'selected', recordIds: [data.records[0].id] }, canEdit: false, requestId: randomUUID(), password: 'NotStoredPassword123' }
    expect((await call(`/vaults/${id}/invite`, owner, 'POST', invite)).status).toBe(200)
    expect(mails.at(-1)!.text).toContain(invite.password)
    const count = mails.length; await call(`/vaults/${id}/invite`, owner, 'POST', invite); expect(mails).toHaveLength(count)
    await call(`/vaults/${id}/accept`, viewer, 'POST', {})
    expect((await call(filePath, viewer)).status).toBe(403)
    expect(await (await call(filePath, owner)).text()).toBe(bytes.toString())
    for (const value of objects.values()) { expect(Buffer.from(value).toString()).not.toContain('Secret'); expect(Buffer.from(value).toString()).not.toContain('Highly private'); expect(Buffer.from(value).toString()).not.toContain(invite.password) }
    expect(db.serialize().includes(Buffer.from(invite.password))).toBe(false)
  })
  it('retains a recoverable failed invitation and deduplicates a successfully sent retry', async () => {
    const owner = await signIn('owner@example.com'), { id } = await publish(owner)
    const invite = { email: 'viewer@example.com', scope: { type: 'all' }, canEdit: false, requestId: randomUUID() }
    failMail = true; expect((await call(`/vaults/${id}/invite`, owner, 'POST', invite)).status).toBe(500)
    expect(await (await call(`/vaults/${id}/members`, owner)).json()).toMatchObject([{ emailStatus: 'failed' }])
    failMail = false; expect((await call(`/vaults/${id}/invite`, owner, 'POST', invite)).status).toBe(200); const sent = mails.at(-1)!
    const tokenHash = decodeURIComponent(sent.text.match(/token_hash=([^\s]+)/)![1])
    expect(sent.key).toBe(`${invite.requestId}:${createHash('sha256').update(tokenHash).digest('hex')}`)
    const count = mails.length
    expect((await call(`/vaults/${id}/invite`, owner, 'POST', invite)).status).toBe(200)
    expect(mails).toHaveLength(count)
  })
  it('prevents stale whole-vault publishing from overwriting a collaborator edit', async () => {
    const owner = await signIn('owner@example.com'), { id, data } = await publish(owner)
    await call(`/vaults/${id}/records/${data.records[0].id}`, owner, 'PATCH', { baseVersion: 1, values: { notes: 'New' } })
    expect((await call(`/vaults/${id}/snapshot`, owner, 'PUT', { baseRevision: 1, snapshot: data })).status).toBe(409)
    expect((await (await call(`/vaults/${id}`, owner)).json() as SharedSnapshot).records[0].fields.notes.value).toBe('New')
  })
})
describe('three-way vault merge', () => {
  it('keeps independent changes and identifies a simultaneous edit', () => {
    const base = snapshot(), local = structuredClone(base), remote = structuredClone(base)
    local.records[0].fields.notes.value = 'local'; remote.records[1].fields.notes.value = 'remote'
    const result = mergeSnapshots(base, local, remote); expect(result.conflicts).toEqual([]); expect(result.snapshot.records.map(record => record.fields.notes.value)).toEqual(['local', 'remote'])
    remote.records[0].fields.notes.value = 'also remote'; expect(mergeSnapshots(base, local, remote).conflicts).toEqual([base.records[0].id])
  })
})

describe('file-based vault permissions', () => {
  it('registers ownership without contents, releases only permitted keys, and retains permissions when hosting is enabled', async () => {
    const owner = await signIn('owner@example.com'), child = await signIn('child@example.com'), stranger = await signIn('stranger@example.com')
    const sourceId = randomUUID(), data = snapshot()
    const attachmentId = randomUUID(), attachmentBytes = new TextEncoder().encode('Confidential attachment bytes')
    data.records[0].attachments = [{ id: attachmentId, name: 'private.txt', size: attachmentBytes.length, checksum: createHash('sha256').update(attachmentBytes).digest('hex') }]
    const registered = await call('/file-vaults', owner, 'POST', { sourceId, name: data.name })
    expect(registered.status).toBe(201)
    const { id, owner: identity } = await registered.json()
    expect(objects.size).toBe(0)
    expect((await call('/file-vaults', child, 'POST', { sourceId, name: data.name })).status).toBe(403)
    expect((await call('/file-vaults', owner, 'POST', { sourceId, name: data.name, snapshot: data })).status).toBe(400)
    const prepared = await call(`/vaults/${id}/file-packages`, owner, 'POST', { recordIds: data.records.map(record => record.id) })
    expect(prepared.status).toBe(200)
    const pkg = await prepared.json() as FileAccess & { packageId: string }
    const file = await createAccessFile(data, id, pkg.packageId, identity, pkg.keys, async () => attachmentBytes)
    expect(JSON.stringify(file)).not.toContain('Private letter')
    expect(JSON.stringify(file)).not.toContain('Confidential attachment bytes')
    expect(JSON.stringify(db.prepare('SELECT * FROM file_packages').all())).not.toContain(pkg.keys[data.records[0].id])
    expect(objects.size).toBe(0)
    const grant = { email: 'child@example.com', scope: { type: 'selected', recordIds: [data.records[0].id] }, canEdit: false }
    const path = `/vaults/${id}/file-packages/${pkg.packageId}`
    expect((await call(path, stranger)).status).toBe(403)
    expect((await call(`/vaults/${id}/invite`, owner, 'POST', { ...grant, requestId: randomUUID(), password: 'local-password' })).status).toBe(400)
    expect((await call(`/vaults/${id}/invite`, owner, 'POST', { ...grant, requestId: randomUUID() })).status).toBe(200)
    expect(mails.at(-1)!.text).toContain('Download the access-controlled .everkeep file')
    expect((await call(path, child)).status).toBe(403)
    await call(`/vaults/${id}/accept`, child, 'POST', {})
    const permitted = await (await call(path, child)).json() as FileAccess
    expect(Object.keys(permitted.keys)).toEqual([data.records[0].id])
    const opened = await openRecord(file, data.records[0].id, permitted)
    expect(opened.record.title).toBe('Care notes')
    expect(atob(opened.attachments[attachmentId])).toBe('Confidential attachment bytes')
    await expect(openRecord(file, data.records[1].id, permitted)).rejects.toThrow('not available')
    await expect(openRecord({ ...file, packageId: randomUUID() }, data.records[0].id, permitted)).rejects.toThrow()
    await expect(openRecord({ ...file, owner: { ...identity, id: randomUUID() } }, data.records[0].id, permitted)).rejects.toThrow('owner')
    expect((await call(`/vaults/${id}/file-packages`, child, 'POST', { recordIds: [] })).status).toBe(403)
    expect((await call(`/vaults/${id}/grant`, child, 'PATCH', grant)).status).toBe(403)
    expect((await call(`/vaults/${id}/grant`, owner, 'PATCH', { ...grant, canEdit: true })).status).toBe(200)
    expect((await (await call(path, child)).json()).role).toBe('collaborator')
    expect((await call(`/vaults/${id}/snapshot`, owner, 'PUT', { baseRevision: 1, snapshot: data })).status).toBe(200)
    expect(objects.size).toBe(1)
    const hosted = await (await call(`/vaults/${id}`, child)).json()
    expect(hosted.storage).toBe('hosted'); expect(hosted.records).toHaveLength(1)
    expect((await call(path, child)).status).toBe(200)
    await call(`/vaults/${id}/revoke`, owner, 'POST', { email: grant.email })
    expect((await call(path, child)).status).toBe(403)
  })
})

describe('web-first vaults', () => {
  async function create(owner: string, requestId = randomUUID()) {
    const result = await call('/web-vaults', owner, 'POST', { requestId, name: 'Family' })
    expect(result.ok).toBe(true)
    return (await result.json() as {id: string}).id
  }
  const document = (name: string) => ({ action: 'save', section: 'Documents', values: { _title: name }, removeFiles: [] })
  const change = (id: string, token: string, baseRevision: number, input: unknown) => call('/vaults/' + id + '/web', token, 'PUT', { baseRevision, change: input })
  function upload(id: string, token: string, baseRevision: number, bytes: string, title = 'Home deed') {
    const form = new FormData()
    form.set('input', JSON.stringify({ baseRevision, change: document(title) }))
    form.set('file', new Blob([bytes]), 'scan.pdf')
    return handler(new Request('https://share.example.com/api/vaults/' + id + '/web', { method:'PUT', headers:{Authorization:'Bearer ' + token}, body:form }))
  }
  it('saves the owner plan privately and rejects stale drafts without changing shared records', async () => {
    const owner = await signIn('plan@example.com'), recipient = await signIn('family@example.com')
    const requestId = randomUUID()
    const tables = Object.fromEntries(planTables.map(name => [name, name === 'vault_metadata'
      ? [{ id: requestId, name: 'Family', owner_first_name: 'Owner-only data' }] : []]))
    const handoff = { ...snapshot().records[0], id: requestId, kind: 'handoff', section: 'Instructions' }
    const initial = { name: 'Family', origin: 'web', records: [handoff], ownerPlan: { format: 1, tables, progress: {} } }
    const created = await call('/web-vaults', owner, 'POST', { requestId, name: initial.name, initial })
    expect(created.ok).toBe(true)
    const path = '/vaults/' + (await created.json() as { id: string }).id
    const next = { ...initial, ownerPlan: { ...initial.ownerPlan, progress: { legal: 'reviewed' } } }
    const put = (token: string) => call(path + '/plan', token, 'PUT', { baseRevision: 1, snapshot: next })
    expect(await (await put(owner)).json()).toMatchObject({ revision: 2 })
    expect((await put(owner)).status).toBe(409)
    expect(await (await call(path + '/plan', owner)).json()).toMatchObject({ revision: 2, ownerPlan: next.ownerPlan })
    expect(await (await call(path, owner)).json()).not.toHaveProperty('ownerPlan')
    expect((await call(path + '/invite', owner, 'POST', { requestId: randomUUID(), email: 'family@example.com', scope: { type: 'all' }, canEdit: true })).ok).toBe(true)
    expect((await call(path + '/accept', recipient, 'POST', {})).ok).toBe(true)
    expect((await call(path + '/plan', recipient)).status).toBe(403)
    expect((await put(recipient)).status).toBe(403)
    const visible = await (await call(path, recipient)).json()
    expect(visible).toMatchObject({ records: [{ id: requestId }] })
    expect(JSON.stringify(visible)).not.toContain('Owner-only data')
    expect(visible).not.toHaveProperty('ownerPlan')
    for (const bytes of objects.values()) expect(new TextDecoder().decode(bytes)).not.toContain('Owner-only data')
  })

  it('starts without desktop, isolates owners, and keeps desktop vaults out of the web editor', async () => {
    const owner = await signIn('web@example.com'), other = await signIn('other@example.com')
    const requestId = randomUUID(), id = await create(owner, requestId)
    expect(await create(owner, requestId)).toBe(id)
    expect((await call('/web-vaults', '', 'POST', {requestId, name:'New'})).status).toBe(401)
    expect((await call('/vaults/' + id, other)).status).toBe(403)
    expect((await change(id, other, 1, document('Unknown'))).status).toBe(403)
    const desktop = await publish(owner)
    expect((await change(desktop.id, owner, 1, document('New'))).status).toBe(400)
    expect((await call('/vaults/' + id + '/snapshot', owner, 'PUT', { baseRevision:1, snapshot:snapshot() })).status).toBe(400)
    const rename = await change(id, owner, 1, { action:'rename',name:'Home' })
    expect(await rename.json()).toMatchObject({ name:'Home', origin:'web',revision:2, records:[] })
    expect(await (await call('/vaults/' + id, owner)).json()).toMatchObject({ name:'Home', origin:'web',role:'owner' })
  })
  it('rejects invalid input and saves encrypted files atomically, including concurrent writes', async () => {
    const owner = await signIn('web@example.com'), id = await create(owner)
    expect((await upload(id, owner, 1, '')).status).toBe(400)
    expect((await upload(id, owner, 1, 'no record', '  ')).status).toBe(400)
    expect((await change(id, owner, 1, { ...document('ID'),section:'Identity',values:{ _title:'ID',issued:'2026-03-02',expires:'2020-01-01' } })).status).toBe(400)
    expect((await change(id, owner, 1, { ...document('Person'),section:'People & Contacts',values:{ fullName:'Sam', email:'bad' } })).status).toBe(400)
    expect(objects.size).toBe(1)
    const pair = await Promise.all([upload(id,owner,1,'private scan'), upload(id,owner,1,'private scan')])
    expect(pair.map(response => response.status).sort()).toEqual([200,409])
    expect(objects.size).toBe(2)
    for (const bytes of objects.values()) expect(Buffer.from(bytes).toString()).not.toMatch(/private scan|Home deed/)
    const view = await (await call('/vaults/' + id,owner)).json() as SharedSnapshot
    expect(view.records.length).toBe(1)
    const record = view.records[0], fileId = record.attachments[0].id
    const path = '/vaults/' + id + '/records/' + record.id + '/attachments/' + fileId
    expect(await (await call(path,owner)).text()).toBe('private scan')
    expect((await change(id,owner,1,{action:'remove',id:record.id})).status).toBe(409)
    const changed = await change(id,owner,2,{...document('Updated deed'),id:record.id,removeFiles:[fileId]})
    expect(await changed.json()).toMatchObject({revision:3,records:[{title:'Updated deed',version:2,attachments:[]}]})
    expect((await call(path,owner)).status).toBe(404)
    expect(objects.size).toBe(1)
    expect(await (await change(id,owner,3,{action:'remove',id:record.id})).json()).toMatchObject({records:[]})
  })
  it('limits a family member to invited records, checks revisions before removal, and deletes stored copies', async () => {
    const owner = await signIn('web@example.com'), recipient = await signIn('relative@example.com'), id = await create(owner)
    const first = await (await upload(id,owner,1,'family file')).json() as SharedSnapshot
    const record = first.records[0]
    const path = '/vaults/' + id
    await change(id,owner,2,document('Private document'))
    const share = { requestId: randomUUID(), email:'relative@example.com',scope:{type:'selected',recordIds:[record.id]},canEdit:true }
    expect((await call(path + '/invite',owner,'POST',share)).ok).toBe(true)
    expect((await call(path + '/accept',recipient,'POST',{})).ok).toBe(true)
    expect(((await (await call(path,recipient)).json()) as SharedSnapshot).records.map(item => item.title)).toEqual(['Home deed'])
    expect((await change(id,recipient,3,document('Cannot create'))).status).toBe(403)
    expect((await call(path + '/records/' + record.id,recipient,'PATCH',{baseVersion:1,values:{ _title:'Family deed' }})).ok).toBe(true)
    const remove = (token:string,baseRevision:number) => call(path + '/delete-web-vault',token,'POST',{name:'Family',baseRevision})
    expect((await remove(recipient,4)).status).toBe(403)
    expect((await remove(owner,3)).status).toBe(409)
    expect((await call(path,recipient)).ok).toBe(true)
    expect((await remove(owner,4)).status).toBe(200)
    expect((await call(path,recipient)).status).toBe(404)
    expect(objects.size).toBe(0)
    expect(await (await call('/vaults',owner)).json()).toEqual([])
  })
  it('enforces the free limits server-side without restricting edits, downloads or deletion', async () => {
    const owner = await signIn('web@example.com'), id = await create(owner)
    for (let i = 1; i <= 5; i++) expect((await upload(id,owner,i,'contents','Doc '+i)).ok).toBe(true)
    expect((await change(id,owner,6,document('Sixth'))).status).toBe(403)
    expect(objects.size).toBe(6)
    const record = ((await (await call('/vaults/'+id,owner)).json()) as SharedSnapshot).records[0]
    expect((await change(id,owner,6,{...document('Revised'),id:record.id})).ok).toBe(true)
    expect((await change(id,owner,7,{action:'remove',id:record.id})).ok).toBe(true)
    expect((await change(id,owner,8,document('Replacement'))).ok).toBe(true)
  })
})

describe('end-to-end encrypted web and desktop transport', () => {
  const url = 'https://share.example.com'
  function deviceClient(device = testDevice(), trace: string[] = []) {
    return new VaultTransport(url, () => {}, null,device,async (input,init) => {
      const req = new Request(input,init)
      if (req.method !== 'GET') trace.push(await req.clone().text())
      return handler(req)
    })
  }
  async function login(client: VaultTransport,email: string) {
    const {challengeId} = await client.request<{challengeId:string}>('/auth/request','POST',{email})
    await client.verify(challengeId,email,mails.at(-1)!.text.match(/\b\d{6}\b/)![0])
  }
  it('records a verified signup, completed vault setup and first committed record without capturing private inputs',async()=>{
    db.exec(readFileSync('supabase/migrations/20261222031000_growth.sql','utf8').split('ALTER TABLE growth_visitors ENABLE')[0])
    environment.GROWTH_ENABLED=true
    const visitor=randomUUID(),owner=deviceClient(),email='growth-fixture@example.org'
    const send=(name:string)=>call('/growth/events','','POST',{v:1,consent:true,id:randomUUID(),visitor,name,page:'/family',at:Date.now()})
    await call('/growth/consent','','POST',{v:1,consent:true,visitor,touch:{page:'/family',device:'mobile',source:'family-feed'}})
    for(const name of ['landing_page_viewed','primary_cta_clicked'])expect((await send(name)).ok).toBe(true)
    owner.growthVisitor=()=>visitor
    await login(owner,email)
    await login(owner,email)
    await send('onboarding_started')
    const data=snapshot()
    const {id}=await owner.request<{id:string}>('/web-vaults','POST',{requestId:randomUUID(),initial:data})
    expect(db.prepare("SELECT COUNT(*) AS n FROM growth_events WHERE name='activation_completed'").get()).toEqual({n:0})
    data.records.push({...data.records[0],id:randomUUID(),title:'Private family location'})
    await owner.savePlan(id,{baseRevision:1,snapshot:data})
    await expect(owner.savePlan(id,{baseRevision:1,snapshot:data})).rejects.toThrow()
    await owner.savePlan(id,{baseRevision:2,snapshot:data})
    const events=db.prepare('SELECT * FROM growth_events ORDER BY at').all() as {name:string}[]
    for(const name of ['signup_started','signup_completed','onboarding_completed','first_record_created','activation_completed'])expect(events.filter(e=>e.name===name)).toHaveLength(1)
    expect(JSON.stringify(events)).not.toMatch(/growth-fixture|family location|Care notes|Private letter/)
    expect(JSON.stringify(events)).not.toContain(id)
  })
  it('keeps data off the wire, verifies recipients, rotates grants and protects edits',async () => {
    const ownerDevice = testDevice(), traffic: string[] = []
    const owner = deviceClient(ownerDevice,traffic), guest = deviceClient(testDevice(),traffic)
    await login(owner,'owner@example.com')
    await login(guest,'guest@example.com')
    const data = snapshot(), [shared,hidden] = data.records
    const {id} = await owner.request<{id:string}>('/vaults','POST',{sourceId:randomUUID(),snapshot:data})
    const path = '/vaults/' + id
    const grant = {email:'guest@example.com',scope:{type:'selected',recordIds:[shared.id]},canEdit:true}
    await owner.request(path + '/invite','POST',{...grant,requestId:randomUUID()})
    await guest.request(path + '/accept','POST',{})
    await expect(guest.request(path)).rejects.toThrow('Waiting for owner approval')
    ownerDevice.confirm = async () => { throw new Error('Codes do not match') }
    await expect(owner.request(path + '/grant','PATCH',grant)).rejects.toThrow('Codes do not match')
    await expect(guest.request(path)).rejects.toThrow('Waiting for owner approval')
    ownerDevice.confirm = async (_email,code) => { expect(code).toHaveLength(39) }
    await owner.request(path + '/grant','PATCH',grant)
    const records = (await guest.request<SharedVaultView>(path)).records
    expect(records.map(r => r.id)).toEqual([shared.id])
    const raw = async (client:VaultTransport) => (await client.fetch(path + '/e2ee')).json() as Promise<Remote>
    const former = await decodeDocument(await guest.keyring.unlock(),await raw(guest))
    expect(former.ring.keys[hidden.id]).toBeUndefined()
    expect(former.ring.private).toBeUndefined()
    const saved = await guest.request<SharedRecord>(path + '/records/' + shared.id,'PATCH',{baseVersion:1,values:{notes:'UPDATED PRIVATELY'}})
    expect(saved.version).toBe(2)
    expect((await owner.request<SharedVaultView>(path)).records[0].fields.notes.value).toBe('UPDATED PRIVATELY')
    await expect(guest.request(path + '/records/' + hidden.id,'PATCH',{baseVersion:1,values:{}})).rejects.toMatchObject({status:403})
    await expect(owner.request(path + '/snapshot','PUT',{baseRevision:1,snapshot:data})).rejects.toMatchObject({status:409})
    await owner.request(path + '/revoke','POST',{email:grant.email})
    await expect(guest.request(path)).rejects.toMatchObject({status:403})
    const current = await decodeDocument(await owner.keyring.unlock(),await raw(owner))
    expect(current.ring.keys[shared.id]).not.toBe(former.ring.keys[shared.id])
    const persisted = JSON.stringify(db.prepare('SELECT * FROM e2ee_documents').all()) + JSON.stringify(db.prepare('SELECT * FROM vaults').all()) + traffic.join('')
    for (const needle of [data.name,shared.title,hidden.title,'UPDATED PRIVATELY',current.ring.keys[shared.id]]) expect(persisted).not.toContain(needle)
    expect((await call(path,owner.session!.token)).status).toBe(426)
  })

  it('recovers on a new device, rejects email-only access, and verifies encrypted attachment bytes',async () => {
    const stored = new Map<string,string>(), traffic: string[] = []
    const owner = deviceClient(testDevice(stored),traffic), email = 'recovery@example.com'
    await login(owner,email)
    const initial = snapshot()
    const {id} = await owner.request<{id:string}>('/web-vaults','POST',{requestId:randomUUID(),initial,name:initial.name})
    const code = stored.get(owner.session!.account.id)!
    const path = '/vaults/' + id
    const data = Buffer.from('encrypted attachment with a secret'), fileId = randomUUID()
    initial.records[0].attachments.push({id:fileId,name:'Secret itinerary.pdf',checksum:createHash('sha256').update(data).digest('hex'),size:data.length})
    const form = new FormData()
    form.set('input',JSON.stringify({baseRevision:1,snapshot:{...initial,origin:'web',ownerPlan:{format:1,progress:{},tables:{private:'PRIVATE PLAN'}}}}))
    form.set('file',new Blob([data]),'Secret itinerary.pdf')
    const result = await owner.fetch(path + '/plan',{method:'PUT',body:form})
    expect(result.ok).toBe(true)
    const attachment = path + '/records/' + initial.records[0].id + '/attachments/' + fileId
    const object = [...objects.values()][0]
    expect(Buffer.from(object).includes(data)).toBe(false)
    for (const value of [code,'PRIVATE PLAN','Secret itinerary.pdf',data.toString()]) expect(traffic.join('')).not.toContain(value)
    await owner.logout()
    const device = testDevice(), other = deviceClient(device)
    await login(other,email)
    await expect(other.request(path)).rejects.toThrow('Recovery required')
    device.recover = async () => ({code:'f'.repeat(64),remember:false})
    await expect(other.request(path)).rejects.toThrow('does not match')
    device.recover = async () => ({code,remember:false})
    expect(await (await other.fetch(attachment)).text()).toBe(data.toString())
    object[20] ^= 1
    await expect(other.fetch(attachment)).rejects.toThrow()
    expect(await other.request(path + '/plan')).toMatchObject({ownerPlan:{tables:{private:'PRIVATE PLAN'}}})
    await other.request(path + '/delete-web-vault','POST',{name:initial.name,baseRevision:2})
    expect(objects.size).toBe(0)
    expect(db.prepare('SELECT * FROM e2ee_documents').all()).toHaveLength(0)
  })

  it('encrypts document copies before uploading and grants downloads with the selected record', async () => {
    const traffic: string[] = []
    const owner = deviceClient(testDevice(), traffic), recipient = deviceClient()
    await login(owner, 'files-owner@example.com')
    await login(recipient, 'files-recipient@example.com')
    const data = snapshot(), [will, account] = data.records
    will.section = 'Legal & Estate'
    account.section = 'Financial'
    account.kind = 'accounts'
    const { id } = await owner.request<{id: string}>('/web-vaults', 'POST', {requestId: randomUUID(), initial: data})
    const path = '/vaults/' + id
    let revision = 1
    async function attach(record: SharedRecord, name: string, contents: string) {
      const file = new File([contents], name, { type: 'application/pdf' })
      const attachment = { id: randomUUID(), name, size: file.size, checksum: createHash('sha256').update(contents).digest('hex') }
      record.attachments.push(attachment)
      const saved = await owner.savePlan(id, { baseRevision: revision, snapshot: data }, file)
      revision = saved.revision
      return path + '/records/' + record.id + '/attachments/' + attachment.id
    }
    const allowed = await attach(will, 'Private signed will.pdf', 'private signed will bytes')
    const privateFile = await attach(account, 'Private statement.pdf', 'private statement bytes')
    const grant = { email: 'files-recipient@example.com', scope: { type: 'selected', recordIds: [will.id] }, canEdit: false }
    await owner.request(path + '/invite', 'POST', { ...grant, requestId: randomUUID() })
    await recipient.request(path + '/accept', 'POST', {})
    await owner.request(path + '/grant', 'PATCH', grant)
    const visible = await recipient.request<SharedVaultView>(path)
    expect(visible.records.map(r => r.attachments.map(f => f.name))).toEqual([['Private signed will.pdf']])
    expect(await (await recipient.fetch(allowed)).text()).toBe('private signed will bytes')
    await expect(recipient.fetch(privateFile)).rejects.toThrow()
    expect(await (await owner.fetch(privateFile)).text()).toBe('private statement bytes')
    const stored = [...objects.values()].map(bytes => Buffer.from(bytes).toString()).join('')
    const persisted = JSON.stringify(db.prepare('SELECT * FROM e2ee_documents').all())
    for (const value of ['Private signed will.pdf', 'private signed will bytes', 'Private statement.pdf', 'private statement bytes']) {
      expect(traffic.join('') + stored + persisted).not.toContain(value)
    }
    await owner.request(path + '/revoke', 'POST', { email: grant.email })
    await expect(recipient.fetch(allowed)).rejects.toMatchObject({status: 403})
  })

  it('upgrades an earlier web vault with an attachment and continues editing on the device', async () => {
    const traffic: string[] = []
    const owner = deviceClient(testDevice(), traffic)
    await login(owner,'early-web@example.com')
    const token = owner.session!.token
    const { id } = await (await call('/web-vaults',token,'POST',{requestId:randomUUID(),name:'Previous web vault'})).json()
    const path = '/vaults/' + id
    const form = new FormData()
    form.set('input',JSON.stringify({baseRevision:1,change:{action:'save',section:'Documents',values:{_title:'Important'},removeFiles:[]}}))
    form.set('file',new Blob(['Original file']),'private.txt')
    const added = await handler(new Request(url + '/api' + path + '/web',{ method:'PUT',headers:{Authorization:'Bearer ' + token},body:form }))
    expect(added.status).toBe(200)
    const before = await owner.request<SharedVaultView>(path)
    const writes = traffic.length
    await expect(owner.savePlan(id, { baseRevision: before.revision, snapshot: before }, new File(['private draft'], 'will.pdf'))).rejects.toThrow('Enable end-to-end encryption')
    await expect(owner.request(path + '/file-packages', 'POST', { recordIds: [before.records[0].id] })).rejects.toThrow('enable end-to-end encryption')
    expect(traffic).toHaveLength(writes)
    await owner.upgrade(id)
    const current = await owner.request<SharedVaultView>(path)
    expect(current.records).toEqual(before.records)
    const item = current.records[0]
    const download = await owner.fetch(path + '/records/' + item.id + '/attachments/' + item.attachments[0].id)
    expect(await download.text()).toBe('Original file')
    const renamed = await owner.request<SharedVaultView>(path + '/web','PUT',{baseRevision:current.revision,change:{action:'rename',name:'Renamed'}})
    expect(renamed.name).toBe('Renamed')
    expect(await owner.request('/vaults')).toMatchObject([{name:'Renamed',encrypted:true}])
  })

  it('upgrades existing hosted and local-file registrations while preserving their original keys',async () => {
    const owner = deviceClient()
    await login(owner,'migrate@example.com')
    const token = owner.session!.token
    const data = snapshot()
    const registered = await call('/vaults',token,'POST',{sourceId:randomUUID(),snapshot:data})
    const {id} = await registered.json()
    const path = '/vaults/' + id
    const secret = (await (await call(path + '/owner-key',token,'POST',{})).json()).secret
    const pkg = await (await call(path + '/file-packages',token,'POST',{recordIds:[data.records[0].id]})).json()
    await owner.upgrade(id)
    expect((await owner.request<SharedVaultView>(path)).records).toEqual(data.records)
    expect(await owner.request(path + '/owner-key')).toMatchObject({secret})
    expect(await owner.request(path + '/file-packages/' + pkg.packageId)).toMatchObject({keys:pkg.keys})
    expect(db.prepare('SELECT * FROM file_packages').all()).toHaveLength(0)
    expect(db.prepare('SELECT * FROM owner_vault_keys').all()).toHaveLength(0)
    expect((await call(path + '/owner-key',token)).status).toBe(426)
    const file = await (await call('/file-vaults',token,'POST',{sourceId:randomUUID(),name:'Legacy file'})).json()
    const filePath = '/vaults/' + file.id
    const previous = (await (await call(filePath + '/owner-key',token,'POST',{})).json()).secret
    await owner.upgrade(file.id)
    expect(await owner.request(filePath + '/owner-key')).toMatchObject({secret:previous})
  })
})
