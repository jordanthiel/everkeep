// Fault-injection drills use the actual renderer transport, handler, and desktop vault service.
// All accounts, keys, database rows, attachments and directories are disposable.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import Database from 'better-sqlite3'
import { createSharingHandler, type SharingEnv } from '../supabase/functions/_shared/sharing/handler'
import { VaultTransport } from '../src/shared/e2ee/transport'
import type { Device } from '../src/shared/e2ee/identity'
import type { SharedVaultView } from '../src/shared/sharing'
import { SharingService } from '../src/main/services/SharingService'
import { VaultService } from '../src/main/services/VaultService'
import { RecentVaultsStore } from '../src/main/repositories/RecentVaultsStore'
import { TEST_ARGON2_PARAMS } from '../src/main/security/EncryptionService'
import { authFixture } from './fixtures/sharing-auth'
import { testDevice } from './fixtures/test-device'
import { testTransaction, testVaultKeys } from './fixtures/vault-keys'

const local = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => local.root },
  safeStorage: { isEncryptionAvailable: () => false },
  BrowserWindow: { getAllWindows: () => [] }
}))
const origin = 'https://recovery.example.invalid'
const email = 'owner@example.invalid'
const bytes = Buffer.from('Original document\x00\x01\x02\xff', 'latin1')
const digest = (content: Buffer) => createHash('sha256').update(content).digest('hex')
const objects = new Map<string,Buffer>()
const codes = new Map<string,string>()
let db: Database.Database
let request: ReturnType<typeof createSharingHandler>
let storageFault: 'before' | 'after' | undefined
let disconnect: ((req: Request, phase: 'before'|'after') => boolean) | undefined
const apps: { vault: VaultService; service: SharingService }[] = []

class Query {
  constructor(readonly text: string, readonly args: unknown[] = []) {}
  bind(...args: unknown[]) { return new Query(this.text,args) }
  async first<T>() { return db.prepare(this.text).get(...this.args) as T ?? null }
  async all<T>() { return { results:db.prepare(this.text).all(...this.args) as T[] } }
  async run() { return { meta:{changes:db.prepare(this.text).run(...this.args).changes} } }
}
beforeEach(() => {
  local.root = mkdtempSync(join(tmpdir(),'everkeep-drill-'))
  db = new Database(':memory:')
  db.exec(readFileSync('tests/fixtures/sharing-sqlite.sql','utf8'))
  const env: SharingEnv = {
    DB: {
      prepare: sql => new Query(sql), transaction:testTransaction(db),
      batch: async statements => db.transaction(() => statements.map(s => {
        const q = s as Query
        return db.prepare(q.text).run(...q.args)
      }))()
    },
    AUTH: authFixture((to,text) => codes.set(to,text.match(/\b\d{6}\b/)![0])),
    FILES: {
      put: async (key,value) => {
        if (storageFault === 'before') throw new Error('Storage unavailable')
        objects.set(key, typeof value === 'string' ? Buffer.from(value) : Buffer.from(new Uint8Array(value)))
        if (storageFault === 'after') throw new Error('Storage response lost')
      },
      get: async key => objects.has(key) ? { arrayBuffer: async () => new Uint8Array(objects.get(key)!).buffer } : null,
      delete: async key => { objects.delete(key) }
    },
    VAULT_KEYS:testVaultKeys(), PUBLIC_URL:origin, AUTH_SECRET:randomUUID(), FROM_EMAIL:'',RESEND_API_KEY:''
  }
  request = createSharingHandler(env,{ mail:async () => {} })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?:RequestInit) => {
    const req = new Request(input,init)
    if (new URL(req.url).origin !== origin) throw new Error('Unexpected network destination')
    if (disconnect?.(req,'before')) throw new TypeError('Simulated disconnection before commit')
    const response = await request(req)
    if (disconnect?.(req,'after')) throw new TypeError('Simulated lost acknowledgement')
    return response
  })
})
afterEach(() => {
  storageFault = undefined
  disconnect = undefined
  for (const {vault,service} of apps.splice(0)) { vault.closeVault(); service.stop() }
  db.close(); objects.clear(); codes.clear()
  vi.unstubAllGlobals()
  rmSync(local.root,{recursive:true,force:true})
})
function desktop(device:Device = testDevice()) {
  const vault = new VaultService({
    recentStore:new RecentVaultsStore(join(local.root,randomUUID() + '.json')),
    argon2Params:TEST_ARGON2_PARAMS, attachmentsRootFactory:id => join(local.root,'attachments',id),
    recoveryDirectory:join(local.root,'recovery')
  })
  const service = new SharingService(vault,origin,undefined,device)
  apps.push({vault,service})
  return {vault,service}
}
async function login(app:SharingService) {
  const challenge = await app.requestCode(email)
  await app.verifyCode(challenge.challengeId,email,codes.get(email)!)
}
async function browser(device:Device = testDevice(), address=email) {
  const client = new VaultTransport(origin,()=>{},null,device)
  const challenge = await client.request<{challengeId:string}>('/auth/request','POST',{email:address})
  await client.verify(challenge.challengeId,address,codes.get(address)!)
  return client
}
function freshDevice(code:string) {
  return { ...testDevice(), recover:async () => ({code,remember:false}) }
}
async function backup() {
  const stored = new Map<string,string>()
  const {vault,service} = desktop(testDevice(stored))
  await login(service)
  const filePath = join(local.root,'original.everkeep')
  await service.createOwnerVault({filePath,ownerFirstName:'Test',ownerEmail:email,name:'Original'})
  const record = vault.createEntry({section:'documents',title:'Insurance document'})
  const source = join(local.root,'source.bin')
  writeFileSync(source,bytes)
  vault.attachFile(record.id,source)
  const {backupPath} = await vault.backup({destinationPath:join(local.root,'safe.everkeep-backup')})
  vault.closeVault()
  await service.logout()
  rmSync(filePath); rmSync(source)
  return {backupPath,code:[...stored.values()][0],record:record.id}
}
async function web(client:VaultTransport, requestId:string = randomUUID()) {
  const {id} = await client.request<{id:string}>('/web-vaults','POST',{name:'Drill household',requestId})
  return '/vaults/' + id
}
async function upload(client:VaultTransport,path:string,revision=1) {
  const data = new FormData()
  data.set('input',JSON.stringify({baseRevision:revision,change:{action:'save',section:'Documents',values:{_title:'Insurance'},removeFiles:[]}}))
  data.set('file',new Blob([new Uint8Array(bytes)]),'insurance.bin')
  return client.fetch(path+'/web',{method:'PUT',body:data})
}
async function verifyFile(client:VaultTransport,path:string) {
  const view = await client.request<SharedVaultView>(path)
  expect(view.records).toHaveLength(1)
  const record = view.records[0]
  const response = await client.fetch(path+'/records/'+record.id+'/attachments/'+record.attachments[0].id)
  expect(digest(Buffer.from(await response.arrayBuffer()))).toBe(digest(bytes))
  return view
}
function blobRows() {
  return (db.prepare('SELECT count(*) AS n FROM e2ee_blobs').get() as {n:number}).n
}

describe('Desktop recovery drills',() => {
  it('restores the only surviving backup on a fresh device and reopens its attachment',async () => {
    const {backupPath,code,record} = await backup()
    const {vault,service} = desktop(freshDevice(code))
    await login(service)
    const destinationPath = join(local.root,'replacement.everkeep')
    const result = await vault.restoreBackup({backupPath,destinationPath})
    expect(result.metadata.name).toBe('Original')
    vault.closeVault()
    await vault.openVerifiedVault({filePath:destinationPath})
    expect(vault.listEntries('documents')[0].id).toBe(record)
    expect(digest(vault.getSharingAttachment(vault.listAttachments(record)[0].id))).toBe(digest(bytes))
  })
  it('rejects a truncated archive without overwriting a working vault and accepts an intact retry',async () => {
    const {backupPath,code} = await backup()
    const {vault,service} = desktop(freshDevice(code))
    await login(service)
    const truncated = join(local.root,'cut.everkeep-backup')
    const destinationPath = join(local.root,'restored.everkeep')
    writeFileSync(truncated,readFileSync(backupPath).subarray(0,100))
    await expect(vault.restoreBackup({backupPath:truncated,destinationPath})).rejects.toThrow()
    expect(existsSync(destinationPath)).toBe(false)
    await vault.restoreBackup({backupPath,destinationPath})
    const hash = digest(readFileSync(destinationPath))
    await expect(vault.restoreBackup({backupPath,destinationPath})).rejects.toMatchObject({code:'VAULT_EXISTS'})
    expect(digest(readFileSync(destinationPath))).toBe(hash)
  })
  it('uses a single authorization and leaves the destination free after a failed check', async () => {
    const {backupPath,code,record} = await backup()
    const {vault,service} = desktop(freshDevice(code))
    await login(service)
    const destinationPath = join(local.root,'second-check.everkeep')
    disconnect = (req,phase) => phase==='before' && req.url.endsWith('/e2ee')
    await expect(vault.restoreBackup({backupPath,destinationPath})).rejects.toThrow()
    expect(existsSync(destinationPath)).toBe(false)
    let attempts = 0
    disconnect = (req,phase) => phase==='before' && req.url.endsWith('/e2ee') && ++attempts===2
    const restored = await vault.restoreBackup({backupPath,destinationPath})
    expect(attempts).toBe(1)
    expect(restored.metadata.name).toBe('Original')
    expect(digest(vault.getSharingAttachment(vault.listAttachments(record)[0].id))).toBe(digest(bytes))
  })
  it('leaves no output if the signed-in account changes while authorizing restore', async () => {
    const {backupPath,code} = await backup()
    const {vault,service} = desktop(freshDevice(code))
    await login(service)
    let generation = 0
    vault.setOwnerSecretResolver(async owner => {
      const password = await service.ownerSecret(owner)
      generation++
      return password
    }, () => generation)
    const destinationPath = join(local.root,'old-account.everkeep')
    await expect(vault.restoreBackup({backupPath,destinationPath})).rejects.toMatchObject({code:'EMAIL_REQUIRED'})
    expect(existsSync(destinationPath)).toBe(false)
    expect(vault.getStatus().isOpen).toBe(false)
  })
  it('can retry the same destination if a local open fails after writing', async () => {
    const {backupPath,code} = await backup()
    const {vault,service} = desktop(freshDevice(code))
    await login(service)
    const destinationPath = join(local.root,'retry.everkeep')
    vi.spyOn(vault, 'openVault').mockImplementationOnce(() => { throw new Error('Simulated open error') })
    await expect(vault.restoreBackup({backupPath,destinationPath})).rejects.toThrow('Simulated open error')
    expect(existsSync(destinationPath)).toBe(false)
    expect((await vault.restoreBackup({backupPath,destinationPath})).metadata.name).toBe('Original')
  })
  it('retains five daily copies per file and leaves copies from older versions alone', () => {
    const {vault} = desktop()
    const folder = join(local.root,'recovery')
    const password = 'Temporary fixture password'
    const filePath = join(local.root,'Family.everkeep')
    const clone = join(local.root,'Other','Family.everkeep')
    mkdirSync(join(local.root,'Other'))
    vi.useFakeTimers({toFake:['Date']})
    try {
      vi.setSystemTime(new Date('2026-01-01T12:00:00Z'))
      vault.createVault({filePath,name:'Original',ownerFirstName:'Alex',password})
      vault.closeVault()
      const legacy = join(folder,'Family-2025-12-31.everkeep')
      writeFileSync(legacy,bytes)
      writeFileSync(clone,readFileSync(filePath))
      vault.openVault({filePath:clone,password})
      vault.closeVault()
      for (let day = 2; day <= 7; day++) {
        vi.setSystemTime(new Date(Date.UTC(2026,0,day,12)))
        vault.openVault({filePath,password})
        vault.closeVault()
      }
      expect(readFileSync(legacy)).toEqual(bytes)
      expect(readdirSync(folder).map(name => name.slice(-19,-9)).sort()).toEqual([
        '2025-12-31','2026-01-01','2026-01-03','2026-01-04','2026-01-05','2026-01-06','2026-01-07'
      ])
    } finally { vi.useRealTimers() }
  })
  it('keeps each vault’s retention history when filenames share a prefix', async () => {
    const {vault} = desktop()
    for (const name of ['Family-East','Family-West','Family-North','Family-South','Family-Central','Family']) {
      vault.createVault({filePath:join(local.root,name+'.everkeep'),name,ownerFirstName:name,password:'Temporary fixture password'})
      vault.closeVault()
    }
    expect(readdirSync(join(local.root,'recovery')).length).toBe(6)
  })
  it('keeps separate automatic copies for different vaults with the same filename',async () => {
    const {vault} = desktop()
    for (const name of ['North','South']) {
      mkdirSync(join(local.root,name))
      vault.createVault({filePath:join(local.root,name,'Family.everkeep'),name,ownerFirstName:name,password:'Temporary fixture password'})
      vault.createEntry({section:'documents',title:name})
      vault.closeVault()
    }
    const folder = join(local.root,'recovery')
    const recovered: string[] = []
    for (const file of readdirSync(folder)) {
      const {vault:reader} = desktop()
      reader.openVault({filePath:join(folder,file),password:'Temporary fixture password'})
      recovered.push(reader.listEntries('documents')[0].title)
    }
    expect(recovered.sort()).toEqual(['North','South'])
  })
})

describe('Encrypted web recovery drills',() => {
  it('recovers when the server creates a profile but the initial response is lost', async () => {
    let saved = ''
    const client = await browser({...testDevice(), setup:async (_account,code) => {saved=code;return false}})
    disconnect = (req,phase) => phase==='after' && req.url.endsWith('/e2ee/profile') && req.method==='POST'
    await expect(web(client)).rejects.toThrow('lost acknowledgement')
    disconnect = undefined
    expect(saved.length).toBeGreaterThan(60)
    const next = await browser(freshDevice(saved))
    const path = await web(next)
    expect(await next.request(path)).toMatchObject({name:'Drill household'})
  })
  it('deduplicates creation after a lost acknowledgement',async () => {
    const client = await browser(), id = randomUUID()
    disconnect = (req,phase) => phase==='after' && req.url.endsWith('/e2ee/create')
    await expect(web(client,id)).rejects.toThrow('lost acknowledgement')
    disconnect = undefined
    const path = await web(client,id)
    expect(await client.request('/vaults')).toMatchObject([{id:path.split('/')[2]}])
  })
  it('does not enroll a replacement identity when the restored database lacks the account profile', async () => {
    const store = new Map<string,string>()
    const owner = await browser(testDevice(store))
    const path = await web(owner)
    await upload(owner,path)
    const [accountId,code] = [...store.entries()][0]
    const profile = db.prepare('SELECT * FROM e2ee_profiles WHERE account_id=?').get(accountId) as { public_key:string; backup:string }
    await owner.logout()
    db.prepare('DELETE FROM e2ee_profiles WHERE account_id=?').run(accountId)
    let offeredNewIdentity = false
    const device = { ...freshDevice(code), setup:async () => { offeredNewIdentity=true; return false } }
    const other = await browser(device)
    await expect(other.request(path)).rejects.toThrow()
    const replaced = !!db.prepare('SELECT 1 FROM e2ee_profiles WHERE account_id=?').get(accountId)
    db.prepare('INSERT OR REPLACE INTO e2ee_profiles VALUES(?,?,?)').run(accountId,profile.public_key,profile.backup)
    await verifyFile(await browser(freshDevice(code)),path)
    expect({offeredNewIdentity,replaced}).toEqual({offeredNewIdentity:false,replaced:false})
  })
  it('does not create a new profile when unlocking vault names after an incomplete restore',async () => {
    const stored = new Map<string,string>()
    const old = await browser(testDevice(stored))
    const path = await web(old)
    const [accountId,code] = [...stored.entries()][0]
    const profile = db.prepare('SELECT public_key,backup FROM e2ee_profiles WHERE account_id=?').get(accountId) as {public_key:string;backup:string}
    await old.logout()
    db.prepare('DELETE FROM e2ee_profiles WHERE account_id=?').run(accountId)
    let newSetup = false
    const fresh = await browser({...freshDevice(code),setup:async () => {newSetup=true;return false}})
    const rows = await fresh.request<{name:string;encrypted:boolean}[]>('/vaults')
    expect(rows[0].encrypted).toBe(true)
    // VaultHome invokes unlock directly for the "Unlock vault names" control.
    await expect(fresh.keyring.unlock()).rejects.toThrow('original encryption profile is missing')
    await expect(fresh.keyring.show()).rejects.toMatchObject({status:503})
    await expect(fresh.request('/e2ee/profile','POST',{publicKey:profile.public_key,backup:profile.backup})).rejects.toMatchObject({status:503})
    const unexpectedProfile = Boolean(db.prepare('SELECT 1 FROM e2ee_profiles WHERE account_id=?').get(accountId))
    await expect(fresh.request(path)).rejects.toThrow()
    db.prepare('INSERT OR REPLACE INTO e2ee_profiles VALUES(?,?,?)').run(accountId,profile.public_key,profile.backup)
    expect(await (await browser(freshDevice(code))).request(path)).toMatchObject({name:'Drill household'})
    expect({newSetup,unexpectedProfile}).toEqual({newSetup:false,unexpectedProfile:false})
  })
  it('can use the correct recovery key when a trusted device has a stale cached key', async () => {
    const store = new Map<string,string>()
    const owner = await browser(testDevice(store))
    const path = await web(owner)
    const code = [...store.values()][0]
    const stale = freshDevice(code)
    stale.load = async () => '00'.repeat(32)
    const attempt = await browser(stale)
    const resumed = await attempt.request(path).catch(() => null)
    expect(await (await browser(freshDevice(code))).request(path)).toMatchObject({name:'Drill household'})
    expect(resumed,'The cached key prevented a new recovery prompt').toMatchObject({name:'Drill household'})
  })
  it('keeps a stale device copy after cancellation or wrong input and saves only a verified replacement', async () => {
    const store = new Map<string,string>()
    const path = await web(await browser(testDevice(store)))
    const [id,code] = [...store.entries()][0]
    const stale = '00'.repeat(32)
    store.set(id,stale)
    const recover = vi.fn<Device['recover']>()
      .mockRejectedValueOnce(new Error('Recovery cancelled'))
      .mockResolvedValueOnce({code:'01'.repeat(32),remember:true})
      .mockResolvedValueOnce({code,remember:true})
    const client = await browser({...testDevice(store),recover})
    await expect(client.request(path)).rejects.toThrow('Recovery cancelled')
    await expect(client.request(path)).rejects.toThrow('does not match')
    expect(store.get(id)).toBe(stale)
    expect(await client.request(path)).toMatchObject({name:'Drill household'})
    expect(store.get(id)).toBe(code)
    expect(recover).toHaveBeenCalledTimes(3)
    expect(await (await browser(testDevice(store))).request(path)).toMatchObject({name:'Drill household'})
  })
  it('allows manual recovery without trusting a device whose local storage is unreadable',async () => {
    const store = new Map<string,string>()
    const path = await web(await browser(testDevice(store)))
    const save = vi.fn()
    const client = await browser({...freshDevice([...store.values()][0]),save,load:async () => {throw new Error('Storage unavailable')}})
    expect(await client.keyring.available()).toBe(false)
    expect(await client.request(path)).toMatchObject({name:'Drill household'})
    expect(save).not.toHaveBeenCalled()
  })
  it('recovers the original attachment after an interrupted upload without extra storage',async () => {
    const client = await browser(), path = await web(client)
    disconnect = (req,phase) => phase==='after' && req.method==='PUT' && req.url.includes('/blobs/')
    await expect(upload(client,path)).rejects.toThrow('lost acknowledgement')
    disconnect = undefined
    expect(await client.request(path)).toMatchObject({revision:1,records:[]})
    await upload(client,path)
    await verifyFile(client,path)
    expect({objects:objects.size,quotaRows:blobRows()}).toEqual({objects:1,quotaRows:1})
  })
  it('retries cleanup on the next upload if the first cleanup request could not reach the server',async () => {
    const client = await browser(), path = await web(client)
    disconnect = (req,phase) => req.url.includes('/blobs/') && ((req.method==='PUT' && phase==='after') || (req.method==='DELETE' && phase==='before'))
    await expect(upload(client,path)).rejects.toThrow('lost acknowledgement')
    expect(blobRows()).toBe(1)
    disconnect = undefined
    await upload(client,path)
    await verifyFile(client,path)
    expect({objects:objects.size,quotaRows:blobRows()}).toEqual({objects:1,quotaRows:1})
  })
  it('reclaims abandoned uploads after a restart while protecting live and recently staged files',async () => {
    const stored = new Map<string,string>()
    const client = await browser(testDevice(stored)), path = await web(client)
    disconnect = (req,phase) => req.url.includes('/blobs/') && ((req.method==='PUT' && phase==='after') || (req.method==='DELETE' && phase==='before'))
    await expect(upload(client,path)).rejects.toThrow('lost acknowledgement')
    disconnect = undefined
    const [abandoned] = objects.keys()
    const code = [...stored.values()][0]
    const other = await browser(freshDevice(code))
    await upload(other,path)
    await verifyFile(other,path)
    expect(objects.has(abandoned)).toBe(true)
    expect(blobRows()).toBe(2)
    const published = db.prepare('SELECT blob_id FROM e2ee_blobs WHERE staged_at IS NULL').get() as {blob_id:string}
    expect((await other.fetch(path+'/e2ee/blobs/'+published.blob_id,{method:'DELETE'})).status).toBe(403)
    db.prepare('UPDATE e2ee_blobs SET staged_at=? WHERE staged_at IS NOT NULL').run('2000-01-01T00:00:00.000Z')
    await upload(other,path,2)
    expect(objects.has(abandoned)).toBe(false)
    expect({objects:objects.size,quotaRows:blobRows()}).toEqual({objects:2,quotaRows:2})
    const view = await other.request<SharedVaultView>(path)
    expect(view.records).toHaveLength(2)
    for (const entry of view.records) {
      const file = await other.fetch(path+'/records/'+entry.id+'/attachments/'+entry.attachments[0].id)
      expect(Buffer.from(await file.arrayBuffer())).toEqual(bytes)
    }
  })
  it('releases a failed Storage reservation and verifies bytes after Storage loses its response',async () => {
    const client = await browser(), path = await web(client)
    storageFault = 'before'
    await expect(upload(client,path)).rejects.toMatchObject({status:500})
    expect({objects:objects.size,quotaRows:blobRows()}).toEqual({objects:0,quotaRows:0})
    storageFault = 'after'
    await upload(client,path)
    await verifyFile(client,path)
    expect({objects:objects.size,quotaRows:blobRows()}).toEqual({objects:1,quotaRows:1})
  })
  it('preserves a committed document if its acknowledgement is lost and blocks a stale retry',async () => {
    const client = await browser(), path = await web(client)
    disconnect = (req,phase) => phase==='after' && req.method==='PUT' && req.url.endsWith('/e2ee')
    await expect(upload(client,path)).rejects.toThrow('lost acknowledgement')
    disconnect = undefined
    await expect(upload(client,path)).rejects.toMatchObject({status:409})
    const v = await verifyFile(client,path)
    expect(v.revision).toBe(2)
    expect(blobRows()).toBe(1)
  })
  it('reopens a vault and its files on another device after a full store restore',async () => {
    const store = new Map<string,string>()
    const owner = await browser(testDevice(store)), path = await web(owner)
    await upload(owner,path)
    const dbBackup = db.serialize()
    const storageCopy = [...objects.entries()].map(([id,data]) => [id,Buffer.from(data)] as const)
    await owner.logout()
    db.close()
    db = new Database(dbBackup)
    objects.clear()
    const fresh = await browser(freshDevice([...store.values()][0]))
    await expect(verifyFile(fresh,path)).rejects.toThrow('Attachment unavailable')
    for (const [name,data] of storageCopy) objects.set(name,data)
    await verifyFile(fresh,path)
  })
  it('rolls back a failed grant removal and completes it on retry',async () => {
    const owner = await browser(), path = await web(owner)
    const other = 'recipient@example.invalid'
    const recipient = await browser(testDevice(),other)
    await upload(owner,path)
    const grant = {email:other,scope:{type:'all'},canEdit:false}
    await owner.request(path + '/invite','POST',{...grant,requestId:randomUUID()})
    await recipient.request(path + '/accept','POST',{})
    await owner.request(path + '/grant','PATCH',grant)
    await verifyFile(recipient,path)
    db.exec("CREATE TRIGGER simulate_full_disk BEFORE UPDATE ON e2ee_documents BEGIN SELECT RAISE(ABORT, 'fixture write failed'); END")
    await expect(owner.request(path+'/revoke','POST',{email:other})).rejects.toMatchObject({status:500})
    db.exec('DROP TRIGGER simulate_full_disk')
    await verifyFile(recipient,path)
    await owner.request(path+'/revoke','POST',{email:other})
    await expect(recipient.request(path)).rejects.toMatchObject({status:403})
    await verifyFile(owner,path)
  })
  it('blocks replacement identities for approved recipients until the original profile is restored', async () => {
    const owner = await browser(), path = await web(owner)
    const other = 'approved@example.invalid'
    const store = new Map<string,string>()
    const recipient = await browser(testDevice(store),other)
    const grant = {email:other,scope:{type:'all'},canEdit:false}
    await owner.request(path + '/invite','POST',{...grant,requestId:randomUUID()})
    await recipient.request(path + '/accept','POST',{})
    await owner.request(path + '/grant','PATCH',grant)
    const [id,code] = [...store.entries()][0]
    const profile = db.prepare('SELECT public_key,backup FROM e2ee_profiles WHERE account_id=?').get(id) as {public_key:string;backup:string}
    await recipient.logout()
    db.prepare('DELETE FROM e2ee_profiles WHERE account_id=?').run(id)
    const next = await browser(freshDevice(code),other)
    await expect(next.keyring.unlock()).rejects.toMatchObject({status:503})
    await expect(next.request('/e2ee/profile','POST',{publicKey:profile.public_key,backup:profile.backup})).rejects.toMatchObject({status:503})
    db.prepare('INSERT INTO e2ee_profiles VALUES(?,?,?)').run(id,profile.public_key,profile.backup)
    expect(await next.request(path)).toMatchObject({name:'Drill household'})
  })
  it('can still open an approved recipient’s data without the owner device or session',async () => {
    const owner = await browser()
    const path = await web(owner)
    const address = 'trusted@example.invalid'
    const saved = new Map<string,string>()
    const trusted = await browser(testDevice(saved),address)
    await upload(owner,path)
    const grant = {email:address,scope:{type:'all'},canEdit:false}
    await owner.request(path+'/invite','POST',{...grant,requestId:randomUUID()})
    await trusted.request(path+'/accept','POST',{})
    await expect(trusted.request(path)).rejects.toThrow('Waiting for owner approval')
    await owner.request(path+'/grant','PATCH',grant)
    await owner.logout()
    await trusted.logout()
    const replacement = await browser(freshDevice([...saved.values()][0]),address)
    await verifyFile(replacement,path)
    await expect(replacement.request(path+'/plan')).rejects.toMatchObject({status:403})
  })
  it('survives a lost upgrade response and can open the upgraded vault after signing in again',async () => {
    const store = new Map<string,string>()
    const owner = await browser(testDevice(store))
    const response = await owner.fetch('/web-vaults',{method:'POST',body:JSON.stringify({requestId:randomUUID(),name:'Upgrade test'})})
    const {id} = await response.json()
    disconnect = (req,phase) => phase === 'after' && req.method === 'PUT' && req.url.endsWith('/e2ee')
    await expect(owner.upgrade(id)).rejects.toThrow('lost acknowledgement')
    disconnect = undefined
    await owner.logout()
    const second = await browser(freshDevice([...store.values()][0]))
    expect(await second.request('/vaults')).toMatchObject([{encrypted:true}])
    expect(await second.request('/vaults/'+id)).toMatchObject({name:'Upgrade test'})
  })
  it('keeps the old vault readable if the upgrade transaction is interrupted',async () => {
    const owner = await browser()
    const response = await owner.fetch('/web-vaults',{method:'POST',body:JSON.stringify({requestId:randomUUID(),name:'Before'})})
    const {id} = await response.json()
    const path = '/vaults/' + id
    const legacy = new FormData()
    legacy.set('input',JSON.stringify({baseRevision:1,change:{action:'save',section:'Documents',values:{_title:'Insurance'},removeFiles:[]}}))
    legacy.set('file',new Blob([new Uint8Array(bytes)]),'insurance.bin')
    const seed = new Request(origin + '/api' + path + '/web',{
      method:'PUT',headers:{Authorization:'Bearer '+owner.session!.token},body:legacy
    })
    expect((await request(seed)).ok).toBe(true)
    db.exec("CREATE TRIGGER simulate_unavailable BEFORE INSERT ON e2ee_documents BEGIN SELECT RAISE(ABORT, 'fixture write failed'); END")
    await expect(owner.upgrade(id)).rejects.toMatchObject({status:500})
    db.exec('DROP TRIGGER simulate_unavailable')
    expect(blobRows()).toBe(0)
    expect([...objects.keys()].filter(key => key.startsWith('sealed/'))).toHaveLength(0)
    await verifyFile(owner,path)
    await owner.upgrade(id)
    expect(blobRows()).toBe(1)
    await verifyFile(owner,path)
    expect(await owner.request('/vaults')).toMatchObject([{encrypted:true}])
  })
})
