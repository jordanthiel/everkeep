import { setAnalyticsUser } from './AnalyticsService'
import type { LicenseService } from './LicenseService'
import { z } from 'zod'
import type { CreateVaultInput, OwnerProtection } from '../../shared/types/vault'
import { VaultServiceError } from './VaultService'
import { ensureVaultExtension } from '../files/paths'
import { createAccessFile } from '../../shared/accessFile'
import type { FileAccess } from '../../shared/sharing'
import { VaultTransport } from '../../shared/e2ee/transport'
import { desktopDevice } from './vaultDevice'
import type { Device } from '../../shared/e2ee/identity'
import { app, safeStorage, BrowserWindow } from 'electron'
import { existsSync, readFileSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { createHash, randomUUID } from 'crypto'
import type { VaultService } from './VaultService'
import type { SharingLink } from '../repositories/SharingLinkRepository'
import { mergeSnapshots, recordContent, type SharedSnapshot, type SharedVaultView, type SharingAccount, type SharingStatus } from '../../shared/sharing'

export interface SyncConflicts { revision: number; fingerprint: string; items: Array<{ id: string; local: string; shared: string }> }
const fingerprint = (value: SharedSnapshot) => createHash('sha256').update(JSON.stringify({ name: value.name, records: value.records.map(recordContent) })).digest('hex')
export class SharingService {
  private transport: VaultTransport
  private get account(): SharingAccount | null { return this.transport.session?.account ?? null }
  private error: string | null = null
  private state: NonNullable<SharingStatus['local']>['state'] = 'local'
  private pending: Promise<void> | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private editing = false
  private conflict: SyncConflicts | null = null
  private generation = 0
  private accountId: string | null = null
  private activeFile: string | null = null
  private readonly authFile: string
  private portalUrl = ''
  readonly url: string
  constructor(private readonly vault: VaultService, url = process.env.EVERKEEP_SHARING_URL || process.env.EVERKEEP_SHARING_BUILD_URL || '', private readonly license?: LicenseService, device: Device = desktopDevice) {
    this.url = url.replace(/\/$/, '')
    if (this.url) { const parsed = new URL(this.url); if (parsed.protocol !== 'https:' && !(['localhost', '127.0.0.1'].includes(parsed.hostname) && parsed.protocol === 'http:')) throw new Error('Sharing requires HTTPS.') }
    this.authFile = join(app.getPath('userData'), 'sharing-session.bin')
    let saved: unknown
    if (existsSync(this.authFile) && safeStorage.isEncryptionAvailable()) {
      try { const stored = JSON.parse(safeStorage.decryptString(readFileSync(this.authFile))); if (stored.url === this.url) saved = stored } catch { /* Ask for a fresh sign-in when the OS keychain changes. */ }
    }
    this.transport = new VaultTransport(this.url, session => {
      if (!session || session.account.id !== this.accountId) {
        this.generation++
        this.lockOwnerVault()
      }
      this.license?.setAccount(session?.account ?? null)
      this.accountId = session?.account.id ?? null
      setAnalyticsUser(this.accountId)
      if (session && safeStorage.isEncryptionAvailable()) writeFileSync(this.authFile, safeStorage.encryptString(JSON.stringify({ url: this.url, ...session })), { mode: 0o600 })
      else rmSync(this.authFile, { force: true })
    }, saved,device)
    this.license?.connectAccount(
      async () => z.object({ email: z.string().email(), product: z.enum(['free', 'lifetime']), orderId: z.string().nullable(), issuedAt: z.string().nullable() }).parse(await this.request('/billing/entitlement')),
      async () => z.object({ url: z.string().url() }).parse(await this.request('/billing/checkout')).url
    )
    this.license?.setAccount(this.account)
    void this.license?.refreshAccount()
    this.accountId = this.account?.id ?? null
    setAnalyticsUser(this.accountId)
    vault.setOwnerSecretResolver(owner => this.ownerSecret(owner), () => this.generation)
  }
  private lockOwnerVault() {
    const current = this.vault.getStatus().session
    if (!current?.metadata.ownerEmail || current.isLocked) return
    // A save conflict must not leave an old identity's decrypted vault in memory.
    try { this.vault.lockVault() } catch { /* lockVault clears keys even if saving fails. */ }
    const locked = this.vault.getStatus().session
    if (locked?.isLocked) for (const window of BrowserWindow.getAllWindows()) window.webContents.send('vault:locked', locked)
  }

  async ownerSecret(owner: OwnerProtection): Promise<string> {
    if (!this.account || this.account.id !== owner.ownerId) throw new VaultServiceError(`Sign in as ${owner.email} to open this vault.`, 'EMAIL_REQUIRED')
    const generation = this.generation
    try {
      const result = z.object({ secret: z.string().regex(/^[A-Za-z0-9+/]{43}=$/), owner: z.object({ id: z.string().uuid(), email: z.string().email() }), vaultId: z.string().uuid() }).parse(await this.request(`/vaults/${owner.vaultId}/owner-key`))
      if (generation !== this.generation || result.owner.id !== owner.ownerId || result.vaultId !== owner.vaultId) throw new Error('Your account changed. Verify your email again.')
      return result.secret
    } catch (error) {
      const detail = error instanceof Error ? error.message : ''
      if (generation !== this.generation || /\[(401|403)\]|account changed/i.test(detail)) {
        throw new VaultServiceError(`Sign in again as ${owner.email} to open this vault.`, 'EMAIL_REQUIRED')
      }
      if (/recovery|encryption|trusted device/i.test(detail)) throw new VaultServiceError(detail, 'VERIFICATION_UNAVAILABLE')
      throw new VaultServiceError('Everkeep could not reach the verification service. Your file is still on this computer. Check your internet connection and try again. If you are online, try again later.', 'VERIFICATION_UNAVAILABLE')
    }
  }

  async createOwnerVault(input: CreateVaultInput) {
    if (!this.account || this.account.email.toLowerCase() !== input.ownerEmail?.trim().toLowerCase()) throw new VaultServiceError('Verify your owner email before creating a vault.', 'EMAIL_REQUIRED')
    if (existsSync(ensureVaultExtension(input.filePath))) throw new VaultServiceError('A vault already exists at this location.', 'VAULT_EXISTS')
    const generation = this.generation, account = this.account, sourceId = randomUUID()
    const registration = await this.request<{ id: string }>('/file-vaults', 'POST', { sourceId, name: input.name })
    const result = z.object({ secret: z.string().regex(/^[A-Za-z0-9+/]{43}=$/), owner: z.object({ id: z.string().uuid(), email: z.string().email() }), vaultId: z.string().uuid() }).parse(await this.request(`/vaults/${registration.id}/owner-key`, 'POST', {}))
    if (generation !== this.generation || result.owner.id !== account.id || result.vaultId !== registration.id) throw new VaultServiceError('Your account changed. Verify your email again.', 'EMAIL_REQUIRED')
    const owner = { vaultId: registration.id, ownerId: account.id, email: result.owner.email }
    const session = this.vault.createVault({ ...input, password: result.secret }, { sourceId, owner })
    this.vault.saveSharingLink({ serviceUrl: this.url, remoteId: registration.id, ownerId: account.id, ownerEmail: owner.email, storage: 'file', revision: 1, base: { name: input.name, records: [] }, lastSyncedAt: '' })
    return session
  }

  start() { if (this.timer) return; this.timer = setInterval(() => { void this.license?.refreshAccount(); if (this.account && !this.editing && this.vault.getStatus().session && !this.vault.getStatus().session?.isLocked && this.vault.getSharingLink() && this.vault.getSharingLink()?.storage !== 'file') void this.sync().catch(() => {}) }, 15000); this.timer.unref() }
  recoveryKey() { return this.transport.keyring.show() }
  upgradeEncryption(id: string) { return this.transport.upgrade(id) }
  stop() { this.transport.keyring.lock(); this.license?.setAccount(null); if (this.timer) clearInterval(this.timer); this.generation++; this.transport.session = null; this.conflict = null }
  setEditing(value: boolean) { this.editing = value }
  getConflicts() { return this.conflict }
  async loadConfiguration() {
    if (!this.url || this.portalUrl) return
    const config = await this.request<{ portalUrl: string }>('/config')
    const parsed = new URL(config.portalUrl)
    if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) throw new Error('The sharing portal requires HTTPS.')
    this.portalUrl = config.portalUrl.replace(/\/$/, '')
  }
  status(): SharingStatus {
    const session = this.vault.getStatus().session
    const activeFile = session && !session.isLocked ? session.filePath : null
    if (this.activeFile !== activeFile) { this.activeFile = activeFile; this.conflict = null; this.error = null; this.state = 'local'; this.generation++ }
    const link = session && !session.isLocked ? this.vault.getSharingLink() : null
    return { configured: Boolean(this.url), url: this.portalUrl, account: this.account, local: session && !session.isLocked ? { filePath: session.filePath, sharedId: link?.remoteId ?? null, storage: link?.storage || 'hosted', ownerEmail: link?.ownerEmail, ownsShared: Boolean(link && link.ownerId === this.account?.id), lastSyncedAt: link?.lastSyncedAt || null, state: link ? this.state === 'local' ? 'synced' : this.state : 'local', error: this.error } : null }
  }
  request<T>(path: string, method = 'GET', input?: unknown): Promise<T> { return this.transport.request<T>(path, method, input) }
  requestCode(email: string) { return this.request<{ challengeId: string }>('/auth/request', 'POST', { email }) }
  async verifyCode(challengeId: string, email: string, code: string) {
    this.generation++
    const account = await this.transport.verify(challengeId, email, code)
    await this.license?.refreshAccount(true)
    return account
  }
  async logout() {
    this.conflict = null
    // The transport clears its session and locks the vault synchronously via onSession.
    await this.transport.logout()
  }
  async registerFile() {
    await this.loadConfiguration()
    this.status()
    if (!this.account) throw new Error('Sign in to register ownership.')
    const current = this.vault.getSharingLink()
    if (current) {
      if (current.serviceUrl !== this.url || current.ownerId !== this.account.id) throw new Error('Sign in as the registered owner.')
      return current.remoteId
    }
    const session = this.vault.getStatus().session!
    const generation = this.generation
    const result = await this.request<{ id: string; owner: SharingAccount; storage: 'file' | 'hosted' }>('/file-vaults', 'POST', { sourceId: session.metadata.id, name: session.metadata.name })
    if (generation !== this.generation || this.vault.getStatus().session?.filePath !== session.filePath || this.vault.getStatus().session?.isLocked) throw new Error('The active vault changed. Reopen it to finish registration.')
    this.vault.saveSharingLink({ serviceUrl: this.url, remoteId: result.id, ownerId: result.owner.id, ownerEmail: result.owner.email, storage: result.storage, revision: 1, base: { name: session.metadata.name, records: [] }, lastSyncedAt: '' })
    return result.id
  }
  async createSharedFile() {
    const id = await this.registerFile(), session = this.vault.getStatus().session!, generation = this.generation
    const snapshot = this.vault.getSharingSnapshot()
    const result = await this.request<FileAccess & { packageId: string }>(`/vaults/${id}/file-packages`, 'POST', { recordIds: snapshot.records.map(record => record.id) })
    const file = await createAccessFile(snapshot, id, result.packageId, result.owner, result.keys, async attachmentId => this.vault.getSharingAttachment(attachmentId))
    if (generation !== this.generation || this.vault.getStatus().session?.filePath !== session.filePath || this.vault.getStatus().session?.isLocked) throw new Error('The active vault changed. Save again.')
    return JSON.stringify(file)
  }
  async publish() {
    await this.loadConfiguration()
    this.status()
    if (!this.account) throw new Error('Sign in before sharing.')
    if (this.vault.getSharingLink()) {
      const link = this.vault.getSharingLink()!
      if (link.ownerId !== this.account.id || link.serviceUrl !== this.url) throw new Error('Sign in as the registered owner.')
      if (link.storage === 'file') {
        const remote = await this.request<SharedVaultView>(`/vaults/${link.remoteId}`)
        this.vault.saveSharingLink({ ...link, storage: 'hosted', revision: remote.revision, base: remote })
      }
      await this.sync(); return link.remoteId
    }
    const session = this.vault.getStatus().session!
    const source = this.vault.getSharingSnapshot(), generation = this.generation, accountId = this.account.id
    const created = await this.request<{ id: string; revision: number; existing: boolean }>('/vaults', 'POST', { sourceId: session.metadata.id, snapshot: source })
    if (this.vault.getStatus().session?.filePath !== session.filePath || this.vault.getStatus().session?.isLocked || this.generation !== generation) throw new Error('The active vault changed. Reopen it to finish sharing.')
    const remote = await this.request<SharedVaultView>(`/vaults/${created.id}`)
    if (this.vault.getStatus().session?.filePath !== session.filePath || this.vault.getStatus().session?.isLocked || this.generation !== generation) throw new Error('The active vault changed.')
    const link: SharingLink = { serviceUrl: this.url, remoteId: created.id, ownerId: accountId, revision: remote.revision, base: created.existing ? { name: source.name, records: [] } : source, lastSyncedAt: '' }
    this.vault.saveSharingLink(link)
    await this.sync()
    return created.id
  }
  async sync(resolution?: { revision: number; fingerprint: string; choices: Record<string, 'local' | 'shared'> }): Promise<void> {
    this.status()
    if (this.pending) return this.pending
    if (this.editing) throw new Error('Finish editing your record before synchronizing.')
    const run = async () => {
      const session = this.vault.getStatus().session, account = this.account, generation = this.generation
      if (!session || session.isLocked || !account) return
      const link = this.vault.getSharingLink(); if (!link || link.storage === 'file') return
      if (link.serviceUrl !== this.url || link.ownerId !== account.id) throw new Error('This file belongs to another sharing account. Use Shared with me to access it.')
      const stillCurrent = () => {
        if (generation !== this.generation || this.vault.getStatus().session?.filePath !== session.filePath || this.vault.getStatus().session?.isLocked || this.editing) throw new Error('The active vault or editor changed. Sync will resume later.')
      }
      this.state = 'syncing'; this.error = null
      try {
        const local = this.vault.getSharingSnapshot(), originalFingerprint = fingerprint(local)
        const remote = await this.request<SharedVaultView>(`/vaults/${link.remoteId}`)
        stillCurrent()
        if (fingerprint(this.vault.getSharingSnapshot()) !== originalFingerprint) throw new Error('Local records changed during synchronization. Sync will retry.')
        const merged = mergeSnapshots(link.base, local, remote)
        if (merged.conflicts.length) {
          this.conflict = { revision: remote.revision, fingerprint: originalFingerprint, items: merged.conflicts.map(id => ({ id, local: id === 'name' ? local.name : JSON.stringify(local.records.find(record => record.id === id) ?? null), shared: id === 'name' ? remote.name : JSON.stringify(remote.records.find(record => record.id === id) ?? null) })) }
          if (!resolution || resolution.revision !== remote.revision || resolution.fingerprint !== originalFingerprint || merged.conflicts.some(id => !resolution.choices[id])) { this.state = 'conflict'; throw new Error('Some records changed in both places. Review the conflicting versions.') }
          for (const id of merged.conflicts) {
            const selected = resolution.choices[id] === 'shared' ? remote : local
            if (id === 'name') merged.snapshot.name = selected.name
            else { merged.snapshot.records = merged.snapshot.records.filter(record => record.id !== id); const record = selected.records.find(record => record.id === id); if (record) merged.snapshot.records.push(record) }
          }
        }
        // Applying remote changes uses the original validated repositories and a single transaction.
        this.vault.applySharingSnapshot(merged.snapshot)
        stillCurrent()
        // Read-only derived fields (e.g. contact names) are recomputed from the local records.
        const outgoing = this.vault.getSharingSnapshot()
        let revision = remote.revision
        if (fingerprint(outgoing) !== fingerprint(remote)) {
          const result = await this.request<{ revision: number; updatedAt: string }>(`/vaults/${link.remoteId}/snapshot`, 'PUT', { baseRevision: remote.revision, snapshot: outgoing })
          revision = result.revision
        }
        stillCurrent()
        const uploaded = new Set(link.uploaded ?? [])
        for (const record of outgoing.records) for (const attachment of record.attachments) {
          const key = `${attachment.id}:${attachment.checksum}`
          if (uploaded.has(key)) continue
          stillCurrent()
          const bytes = this.vault.getSharingAttachment(attachment.id)
          const response = await this.transport.fetch(`/vaults/${link.remoteId}/records/${record.id}/attachments/${attachment.id}`, { method: 'PUT', body: new Uint8Array(bytes), signal: AbortSignal.timeout(120000) })
          if (!response.ok) throw new Error(`Unable to sync attachment ${attachment.name}. Try again.`)
          uploaded.add(key)
        }
        stillCurrent()
        this.vault.saveSharingLink({ ...link, revision, base: outgoing, lastSyncedAt: new Date().toISOString(), uploaded: [...uploaded] })
        this.conflict = null; this.state = 'synced'; this.error = null
      } catch (error) { if (this.state !== 'conflict') this.state = 'offline'; this.error = error instanceof Error ? error.message : 'Sync failed.'; throw error }
    }
    this.pending = run()
    try { await this.pending } finally { this.pending = null }
  }
  async download(id: string, recordId: string, attachmentId: string): Promise<{ bytes: Buffer; name: string }> {
    const view = await this.request<SharedVaultView>(`/vaults/${id}`)
    const file = view.records.find(record => record.id === recordId)?.attachments.find(item => item.id === attachmentId)
    if (!file) throw new Error('Attachment unavailable.')
    const response = await this.transport.fetch(`/vaults/${id}/records/${recordId}/attachments/${attachmentId}`, { signal: AbortSignal.timeout(120000) })
    if (!response.ok) throw new Error('Unable to download this attachment. Your access may have changed.')
    return { bytes: Buffer.from(await response.arrayBuffer()), name: file.name }
  }
}
