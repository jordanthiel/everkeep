import { WebChangeSchema, webFields, webMaxFile } from '../../../supabase/functions/_shared/sharing/webVault'
import { SharingRequestError, SharingTransport, type SharingSession } from '../sharingTransport'
import { type FileAccess, type RecordEdit, type SharedMembership, type SharedVaultSummary, type SharedVaultView, type ShareGrant } from '../sharing'
import { aes, hex, Keyring, open, randomKey, seal, unwrap, verificationCode, type Contact, type Device, type Identity } from './identity'
import { decodeDocument, encodeDocument, encodeRecord, prepareSnapshot, type Content, type Remote } from './document'
import type { StoredSnapshot } from '../../../supabase/functions/_shared/sharing/plan'
import type { Box, Mode } from '../../../supabase/functions/_shared/sharing/envelope'

const pathOf = (id: string) => '/vaults/' + id
const encrypted = (id: string) => pathOf(id) + '/e2ee'
type Legacy = { legacy: true }
type ContactStatus = Contact & { approved: boolean }
type Create = { name?: string; initial?: StoredSnapshot; snapshot?: StoredSnapshot; requestId?: string; sourceId?: string }
type Save = { baseRevision: number; snapshot: StoredSnapshot }
type Meta = { packageIds: string[]; hasOwnerKey: boolean }
type Current = { me: Identity; remote: Remote; content: Content }
const requireOwner = (remote: Remote) => {
  if (remote.role !== 'owner') throw new SharingRequestError('Only the owner can do that.',403)
}
const mismatch = () => new SharingRequestError('This vault changed. Reopen it and try again.',409)
function fileFor(content: Content, recordId: string, fileId: string) {
  const attachment = content.records.find(r => r.id === recordId)?.attachments.find(f => f.id === fileId)
  const file = content.files[fileId]
  if (!file || !attachment) throw new Error('This attachment is unavailable.')
  return { attachment, file }
}
async function verifyFile(bytes: Uint8Array, checksum: string, size: number) {
  if (bytes.length !== size || hex(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes))) !== checksum) throw new Error('This attachment failed verification.')
}

export class VaultTransport extends SharingTransport {
  readonly keyring: Keyring
  private names = new Map<string,string>()
  private abandoned = new Set<string>()
  constructor(url: string, onSession: (session: SharingSession | null) => void, saved: unknown, private device: Device, fetcher?: typeof fetch) {
    super(url,onSession,saved,fetcher)
    this.keyring = new Keyring(device,(...args) => super.request(...args),() => this.session?.account)
  }
  override setSession(value: unknown) {
    const previous = this.session?.account.id
    super.setSession(value)
    if (!this.session || previous !== this.session.account.id) { this.keyring.lock(); this.names.clear(); this.abandoned.clear() }
  }
  private async read(id: string) {
    const result = await super.request<Remote | Legacy>(encrypted(id))
    if (!('legacy' in result) && result.id !== id) throw new Error('Unexpected vault response.')
    return result
  }
  private async current(remote: Remote): Promise<Current> {
    const me = await this.keyring.unlock()
    if (!remote.box) {
      const code = await verificationCode(remote.id,{ ...remote.owner, publicKey: remote.ownerPublicKey },{ ...me.account, publicKey: me.publicKey })
      throw new Error('Waiting for owner approval. Compare this safety code with ' + remote.owner.email + ' by phone or in person, then ask them to approve access. ' + code)
    }
    const content = await decodeDocument(me,remote)
    this.checkAccount(me)
    this.names.set(remote.id,content.ring.name)
    return { me,remote,content }
  }
  private checkAccount(me: Identity) {
    if (this.session?.account.id !== me.account.id) throw new Error('Your account changed. Sign in again.')
  }
  private async create(path: string, input: Create) {
    const type: Mode = path === '/web-vaults' ? 'web' : path === '/file-vaults' ? 'file' : 'hosted'
    const me = await this.keyring.unlock()
    const snapshot = input.snapshot ?? input.initial ?? { name: input.name!, records: [] }
    const content = prepareSnapshot(snapshot,me.account)
    if (type === 'file') content.ring.private!.unlock = randomKey()
    const id = crypto.randomUUID()
    const doc = await encodeDocument(me,id,content)
    this.checkAccount(me)
    const result = await super.request<{id:string;existing:boolean}>('/e2ee/create','POST',{ id, sourceId: input.sourceId ?? input.requestId,type,doc })
    if (!result.existing) this.names.set(id,content.ring.name)
    return result
  }
  private async commit(current: Current, action: string, extra: object = {}) {
    const { me,remote,content } = current
    requireOwner(remote)
    const doc = await encodeDocument(me,remote.id,content)
    this.checkAccount(me)
    const result = await super.request<{revision:number;updatedAt:string}>(encrypted(remote.id),'PUT',{
      seq:remote.seq, baseRevision:remote.revision, action, doc, ...extra
    })
    this.names.set(remote.id,content.ring.name)
    return result
  }
  private async encryptedForWrite(id: string) {
    const remote = await this.read(id)
    if ('legacy' in remote) throw new Error('Enable end-to-end encryption in My vaults before saving changes.')
    return this.current(remote)
  }
  async savePlan(id: string, input: Save, file?: File) {
    return this.save(await this.encryptedForWrite(id), input, file)
  }
  async saveWebRecord(id: string, input: { baseRevision: number; change: unknown }, file?: File) {
    return this.webChange(await this.encryptedForWrite(id), input, file)
  }
  async uploadAttachment(id: string, recordId: string, fileId: string, bytes: Uint8Array) {
    const { remote, content } = await this.encryptedForWrite(id)
    requireOwner(remote)
    await this.upload(id, content, recordId, fileId, bytes)
  }
  private async save(current: Current, input: Save, upload?: File) {
    const { me,remote,content } = current
    requireOwner(remote)
    if (input.baseRevision !== remote.revision) throw mismatch()
    if (remote.type === 'web' && content.ring.private?.plan && !input.snapshot.ownerPlan) throw new Error('This vault requires the web editor.')
    const next = prepareSnapshot(input.snapshot,me.account,content)
    const added = next.records.flatMap(r => r.attachments.filter(f => next.files[f.id].blob !== content.files[f.id]?.blob).map(f => ({record:r.id,file:f})))
    if (remote.type === 'web' && added.length !== (upload ? 1 : 0)) throw new Error('Select the attachment again.')
    if (!upload) return this.commit({ ...current, content: next }, 'save')
    const file = added[0]
    return this.withStagedUploads(me, remote.id, async stage => {
      stage(next.files[file.file.id].blob)
      await this.upload(remote.id, next, file.record, file.file.id, new Uint8Array(await upload.arrayBuffer()))
      return this.commit({ ...current, content: next }, 'save')
    })
  }

  // A lost upload response can leave ciphertext behind even before verification.
  // The server serializes deletion with publication and refuses referenced files.
  private async withStagedUploads<T>(me: Identity, id: string, run: (stage: (blob: string) => void) => Promise<T>) {
    const prefix = encrypted(id) + '/blobs/'
    const cleanup = async () => {
      for (const path of this.abandoned) {
        if (!path.startsWith(prefix) || this.session?.account.id !== me.account.id) continue
        try {
          const response = await super.fetch(path, { method: 'DELETE', signal: AbortSignal.timeout(5000) })
          if (response.ok || [403, 404].includes(response.status)) this.abandoned.delete(path)
          else break
        } catch { break } // Try again on the next upload, or let server expiry handle it.
      }
    }
    await cleanup()
    this.checkAccount(me)
    const staged: string[] = []
    try {
      return await run(blob => staged.push(prefix + blob))
    } catch (error) {
      if (this.session?.account.id === me.account.id) {
        for (const path of staged) this.abandoned.add(path)
        await cleanup()
      }
      throw error
    }
  }
  private async webChange(current: Current, input: {baseRevision: number; change: unknown}, upload?: File): Promise<SharedVaultView> {
    const {content,remote} = current
    requireOwner(remote)
    if (remote.type !== 'web' || content.ring.private?.plan) throw new Error('Use the current vault editor.')
    const change = WebChangeSchema.parse(input.change)
    const snapshot: StoredSnapshot = { name:content.ring.name,records:[...content.records],origin:'web' }
    if (change.action === 'rename') snapshot.name = change.name
    else {
      const existing = snapshot.records.find(r => r.id === change.id)
      if (change.id && !existing) throw mismatch()
      if (change.action === 'remove') snapshot.records = snapshot.records.filter(r => r.id !== change.id)
      else {
        if (existing && existing.section !== change.section) throw new Error('The record category cannot change.')
        const attachments = (existing?.attachments ?? []).filter(f => !change.removeFiles.includes(f.id))
        if (upload) {
          if (!upload.size || upload.size > webMaxFile) throw new Error('Choose a file up to 10 MB.')
          const checksum = hex(await crypto.subtle.digest('SHA-256',await upload.arrayBuffer()))
          attachments.push({id:crypto.randomUUID(),name:upload.name,size:upload.size,checksum})
        }
        const record = { ...webFields(change.section,change.values),id:change.id ?? crypto.randomUUID(),attachments,version:1 }
        if (existing) snapshot.records[snapshot.records.indexOf(existing)] = record
        else snapshot.records.push(record)
      }
    }
    const revision = await this.save(current,{baseRevision:input.baseRevision,snapshot},upload)
    return { ...snapshot,...revision,role:remote.role,scope:remote.scope,id:remote.id,storage:'hosted' }
  }
  private async upload(id: string, content: Content, recordId: string, fileId: string, bytes: Uint8Array) {
    const { attachment, file } = fileFor(content,recordId,fileId)
    await verifyFile(bytes,attachment.checksum,attachment.size)
    const body = await seal(await aes(file.secret),bytes,['attachment',id,recordId,fileId,file.blob])
    const response = await super.fetch(encrypted(id) + '/blobs/' + file.blob,{method:'PUT',body,signal:AbortSignal.timeout(120000)})
    if (response.status === 409) {
      // A previous upload may have succeeded before a lost acknowledgement.
      await this.download(id,content,recordId,fileId)
    } else if (!response.ok) throw new SharingRequestError('Could not save this encrypted attachment.',response.status)
    else await this.download(id,content,recordId,fileId)
  }
  private async download(id: string, content: Content, recordId: string, fileId: string) {
    const { attachment, file } = fileFor(content,recordId,fileId)
    const response = await super.fetch(encrypted(id) + '/blobs/' + file.blob,{signal:AbortSignal.timeout(120000)})
    if (!response.ok) throw new SharingRequestError('Attachment unavailable.',response.status)
    const bytes = await open(await aes(file.secret),new Uint8Array(await response.arrayBuffer()),['attachment',id,recordId,fileId,file.blob])
    await verifyFile(bytes,attachment.checksum,attachment.size)
    return new Response(bytes,{ headers: { 'Content-Type':'application/octet-stream', 'Content-Disposition':"attachment; filename*=UTF-8''" + encodeURIComponent(attachment.name) } })
  }
  private async edit(current: Current, recordId: string, input: RecordEdit) {
    const { remote, me, content } = current
    const item = content.records.find(r => r.id === recordId)
    if (!item || remote.role === 'viewer') throw new SharingRequestError('Editing is unavailable.',403)
    if (item.version !== input.baseVersion) throw mismatch()
    for (const [name,value] of Object.entries(input.values)) {
      const field = item.fields[name]
      if (!field?.editable || (field.required && !value.trim()) || value.length > (field.maxLength ?? 20000) || (field.options && !field.options.some(o => o.value === value))) throw new Error('Check the edited fields.')
      field.value = value
    }
    item.title = item.fields.fullName?.value || item.fields.accountName?.value || item.fields.institution?.value || item.fields._title?.value || item.title
    item.version++; item.updatedAt = new Date().toISOString(); item.updatedBy = me.account.email
    if (remote.role === 'owner') await this.commit(current,'save')
    else {
      const record = await encodeRecord(remote.id,item,content.ring.keys[item.id],content.files)
      this.checkAccount(me)
      await super.request(encrypted(remote.id),'PATCH',{ baseRevision:remote.revision,seq:remote.seq,record })
    }
    return item
  }
  private async grant(current: Current, input: ShareGrant) {
    const { remote,me,content } = current
    requireOwner(remote)
    const contacts = await super.request<ContactStatus[]>(encrypted(remote.id) + '/contacts')
    const contact = contacts.find(c => c.email === input.email)
    if (!contact) throw new Error('They need to accept the invitation and set up encryption first.')
    const grants = content.ring.private!.grants
    const known = grants.find(g => g.email === contact.email)
    if (known && (known.publicKey !== contact.publicKey || known.id !== contact.id)) throw new Error('Their encryption identity changed. Revoke access and verify them again.')
    if (!known) await this.device.confirm(contact.email,await verificationCode(remote.id,{ ...me.account,publicKey:me.publicKey },contact))
    content.ring.private!.grants = [...grants.filter(g => g.email !== input.email),{ ...contact, scope:input.scope }]
    return this.commit(current,'approve',{grant:input})
  }
  private async view(current: Current, plan: boolean): Promise<SharedVaultView & Pick<StoredSnapshot,'ownerPlan'>> {
    const { remote:r,content:c } = current
    if (plan) requireOwner(r)
    return { id:r.id,name:c.ring.name,records:c.records,role:r.role,scope:r.scope,revision:r.revision,updatedAt:r.updatedAt,
      storage:r.type === 'file' ? 'file':'hosted',origin:r.type === 'web' ? 'web':undefined, ...(plan ? {ownerPlan:c.ring.private?.plan} : {}) }
  }
  private async packages(current: Current, path: string, method: string, input: {recordIds:string[]}) {
    const { remote,me,content } = current
    const { ring } = content
    let packageId = path.split('/')[1]
    if (method === 'POST') {
      requireOwner(remote)
      if (remote.type === 'web') throw new Error('Web vaults do not use recipient files.')
      packageId = crypto.randomUUID()
      ring.packages[packageId] = Object.fromEntries(input.recordIds.map(recordId => [recordId,randomKey()]))
      await this.commit(current,'keys')
    }
    if (!ring.packages[packageId]) throw new Error('File not available.')
    return { packageId,keys:ring.packages[packageId],owner:remote.owner,actor:me.account,role:remote.role,scope:remote.scope }
  }
  async upgrade(id: string) {
    const path = pathOf(id)
    const me = await this.keyring.unlock()
    const legacy = await super.request<StoredSnapshot & SharedVaultView>(path + '/plan')
    if (legacy.id !== id || legacy.role !== 'owner') throw new Error('Only the owner can upgrade a vault.')
    const meta = await super.request<Meta>(encrypted(id) + '/legacy')
    const content = prepareSnapshot(legacy,me.account)
    content.records = legacy.records
    if (meta.hasOwnerKey) content.ring.private!.unlock = (await super.request<{secret:string}>(path + '/owner-key')).secret
    for (const p of meta.packageIds) content.ring.packages[p] = (await super.request<FileAccess>(path + '/file-packages/' + p)).keys
    const type = legacy.storage === 'file' ? 'file' : legacy.origin === 'web' ? 'web' : 'hosted'
    await this.withStagedUploads(me, id, async stage => {
      for (const record of legacy.records) for (const file of record.attachments) {
        const response = await super.fetch(path + '/records/' + record.id + '/attachments/' + file.id)
        if (!response.ok) throw new Error('A file could not be read. The original vault is unchanged.')
        stage(content.files[file.id].blob)
        await this.upload(id,content,record.id,file.id,new Uint8Array(await response.arrayBuffer()))
      }
      const doc = await encodeDocument(me,id,content)
      const test: Remote = { ...legacy,seq:0,owner:me.account,ownerPublicKey:me.publicKey,type,box:doc.owner,records:doc.records }
      const recovered = await decodeDocument(me,test)
      if (JSON.stringify(recovered.ring.private) !== JSON.stringify(content.ring.private) || JSON.stringify(recovered.ring.packages) !== JSON.stringify(content.ring.packages) || recovered.records.length !== legacy.records.length) throw new Error('Could not verify the encrypted copy.')
      this.checkAccount(me)
      await super.request(encrypted(id),'PUT',{ seq:0,baseRevision:legacy.revision,doc,type,action:'upgrade',...meta })
    })
    this.names.set(id,content.ring.name)
  }
  override async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    // Older callers pass an in-memory form. Only a sealed blob may cross the network.
    if (init.body instanceof FormData) {
      const plan = path.match(/^\/vaults\/([a-f0-9-]{36})\/(plan|web)$/)
      if (!plan || init.method !== 'PUT') throw new Error('Unrecognized document upload.')
      const input = JSON.parse(String(init.body.get('input')))
      const file = init.body.get('file')
      if (typeof file === 'string') throw new Error('Choose a file to attach.')
      return Response.json(plan[2] === 'web'
        ? await this.saveWebRecord(plan[1], input, file ?? undefined)
        : await this.savePlan(plan[1], input, file ?? undefined))
    }
    const file = path.match(/^\/vaults\/([a-f0-9-]{36})\/records\/([a-f0-9-]{36})\/attachments\/([a-f0-9-]{36})$/)
    if (!file) return super.fetch(path,init)
    const [, id, recordId, fileId] = file
    if (init.method === 'PUT') {
      await this.uploadAttachment(id, recordId, fileId, new Uint8Array(await new Response(init.body).arrayBuffer()))
      return Response.json({})
    }
    if (init.method && init.method !== 'GET') throw new Error('Unsupported attachment operation.')
    const remote = await this.read(id)
    if ('legacy' in remote) return super.fetch(path,init)
    const { content } = await this.current(remote)
    return this.download(id, content, recordId, fileId)
  }
  override async request<T>(path: string, method = 'GET', input?: unknown): Promise<T> {
    const result = await this.route(path,method,input)
    return result as T
  }
  private async route(path: string, method: string, input: unknown): Promise<unknown> {
    if (method === 'POST' && ['/web-vaults','/vaults','/file-vaults'].includes(path)) return this.create(path,input as Create)
    if (path === '/vaults' && method === 'GET') {
      const rows = await super.request<SharedVaultSummary[]>(path)
      if (rows.some(r => r.encrypted && r.status === 'active') && await this.keyring.available()) {
        const me = await this.keyring.unlock()
        for (const row of rows.filter(r => r.encrypted && r.status === 'active')) {
          const { owner,label } = await super.request<{ owner:Contact;label:Box|null }>(encrypted(row.id) + '/label')
          this.checkAccount(me)
          if (label) this.names.set(row.id,await unwrap<string>(me,row.id,owner,label,'title'))
          else this.names.delete(row.id)
        }
      }
      for (const row of rows) if (row.encrypted) row.name = this.names.get(row.id) || 'Encrypted vault · ' + row.id.slice(0,6)
      return rows
    }
    const match = path.match(/^\/vaults\/([a-f0-9-]{36})(?:\/(.*))?$/)
    if (!match) return super.request(path,method,input)
    const [,id,tail = ''] = match
    if (tail === 'audit') return super.request(path,method,input)
    if (tail === 'accept') {
      const rows = await super.request<SharedVaultSummary[]>('/vaults')
      if (rows.find(r => r.id === id)?.encrypted) await this.keyring.unlock()
      return super.request(path,method,input)
    }
    const remote = await this.read(id)
    if ('legacy' in remote) {
      // Never downgrade a protected write to a plaintext API on a server-supplied mode change.
      if ((method !== 'GET' && ['web','plan','snapshot','file-packages','delete-web-vault'].includes(tail)) || (method === 'PATCH' && tail.startsWith('records/'))) {
        throw new Error('Ask the owner to enable end-to-end encryption in My vaults before making changes.')
      }
      return super.request(path,method,input)
    }
    if (tail === 'invite') {
      const invite = input as ShareGrant & {requestId:string; instructions:string; password?:string}
      if (invite.password) throw new Error('Never send a password with an encrypted vault invitation.')
      return super.request(path,method,invite)
    }
    if (tail === 'members') {
      requireOwner(remote)
      const rows = await super.request<SharedMembership[]>(path)
      const contacts = await super.request<ContactStatus[]>(encrypted(id) + '/contacts')
      return rows.map(row => {
        const person = contacts.find(c => c.email === row.email)
        return { ...row,encryption:person ? person.approved ? 'ready' : 'approve' : 'waiting' }
      })
    }
    if (['owner-key','plan','revoke','grant','delete-web-vault'].includes(tail)) requireOwner(remote)
    const current = await this.current(remote)
    const { content } = current
    if ((tail === 'plan' || !tail) && method === 'GET') return this.view(current,tail === 'plan')
    if (tail === 'web' && method === 'PUT') return this.webChange(current,input as {baseRevision:number;change:unknown})
    if (['plan','snapshot'].includes(tail) && method === 'PUT') return this.save(current,input as Save)
    if (tail === 'delete-web-vault') {
      const confirm = input as {name:string; baseRevision:number}
      if (confirm.name !== content.ring.name || confirm.baseRevision !== remote.revision) throw mismatch()
      return super.request(encrypted(id),'DELETE',{baseRevision:remote.revision})
    }
    if (tail === 'grant') return this.grant(current,input as ShareGrant)
    if (tail === 'revoke') {
      const { email } = input as {email:string}
      content.ring.private!.grants = content.ring.private!.grants.filter(g => g.email !== email)
      return this.commit(current,'revoke',{email})
    }
    if (tail === 'owner-key') {
      const own = content.ring.private!
      if (!own.unlock && method === 'POST' && remote.type !== 'web') { own.unlock = randomKey(); await this.commit(current,'keys') }
      if (!own.unlock) throw new Error('Owner key unavailable.')
      return { secret:own.unlock,owner:remote.owner,vaultId:id }
    }
    if (tail.startsWith('file-packages')) return this.packages(current,tail,method,input as {recordIds:string[]})
    if (tail.startsWith('records/') && method === 'PATCH') return this.edit(current,tail.split('/')[1],input as RecordEdit)
    throw new Error('Update Everkeep to use this encrypted vault.')
  }
}
