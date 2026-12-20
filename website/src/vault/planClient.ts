import { SharingRequestError } from '@shared/sharingTransport'
import type { EverkeepApi, IpcResult } from '@shared/types/ipc'
import type { AccountPurchase, LicenseStatus } from '@shared/types/license'
import type { ExportOptions } from '@shared/types/entry'
import type { AttachmentRecordType } from '@shared/types/attachment'
import type { SharedVaultView, SharingAccount } from '@shared/sharing'
import type { VaultDatabase } from '../../../src/main/database/transaction'
import type { Plan } from '../../../supabase/functions/_shared/sharing/plan'
import { CreatePersonSchema, UpdatePersonSchema, CreateAccountSchema, UpdateAccountSchema, CreateVaultEntrySchema, UpdateVaultEntrySchema, HandoffSchema, PacketDraftSchema } from '@shared/schemas'
import { FREE_ENTRY_CAP, FREE_ATTACHMENT_CAP, LIFETIME_PRICE_USD } from '@shared/constants'
import { VaultRepository } from '../../../src/main/repositories/VaultRepository'
import { PersonRepository } from '../../../src/main/repositories/PersonRepository'
import { AccountRepository } from '../../../src/main/repositories/AccountRepository'
import { EntryRepository } from '../../../src/main/repositories/EntryRepository'
import { AttachmentRepository } from '../../../src/main/repositories/AttachmentRepository'
import { HandoffRepository } from '../../../src/main/repositories/HandoffRepository'
import { PacketDraftRepository } from '../../../src/main/repositories/PacketDraftRepository'
import { VaultRecords, VaultServiceError } from '../../../src/main/services/VaultRecords'
import { VaultProjection } from '../../../src/main/services/VaultProjection'
import { ReportBuilder } from '../../../src/main/services/ReportBuilder'
import { ReviewService } from '../../../src/main/services/ReviewService'
import { DashboardService } from '../../../src/main/services/DashboardService'
import { useJourneyStore } from '@renderer/state/journeyStore'
import { client, request, transport, explain } from './api'
import { openDatabase, snapshot } from './planDatabase'

export type PlanView = SharedVaultView & { ownerPlan?: Plan }
type Upload = { file: File; checksum: string }

async function result<T>(work: () => T | Promise<T>): Promise<IpcResult<T>> {
  try { return { ok: true, data: await work() } }
  catch (error) { return { ok: false, error: { code: error instanceof VaultServiceError ? error.code : 'WEB_VAULT', message: explain(error) } } }
}
async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')
}
async function pickFile() {
  const input = document.createElement('input')
  input.type = 'file'
  const file = await new Promise<File | null>(resolve => {
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
  if (file && (!file.size || file.size > 10 * 1024 * 1024)) throw new Error('Choose a nonempty file up to 10 MB.')
  return file
}

export class WebPlan {
  onConflict?: () => void
  private tail = Promise.resolve()
  private files = new Map<string, File>()
  private closed = false
  private paid = false
  private preview?: { token: string; html: string; fingerprint: string }
  private constructor(public view: PlanView, readonly account: SharingAccount, private db: VaultDatabase) {}
  static async open(view: PlanView, account: SharingAccount) {
    if (!view.ownerPlan) throw new Error('Missing owner data.')
    const db = await openDatabase(view.ownerPlan)
    try {
      // Recipients edit only the fields included in their sharing scope.
      new VaultProjection(db, null, null).apply(view)
      return new WebPlan(view, account, db)
    } catch (error) { db.close(); throw error }
  }
  get metadata() { return { ...new VaultRepository(this.db).getMetadata()!, ownerEmail: this.account.email } }
  get session() { return { metadata: this.metadata, isLocked: false, filePath: 'web:' + this.view.id } }
  get progress() { return useJourneyStore.getState().vaults[this.metadata.id] ?? {} }
  close() { this.closed = true; this.files.clear(); this.preview = undefined; this.db.close() }
  async flush() { await this.tail }
  // Writes run in order on independent copies. A rejected revision cannot leave a
  // half-applied edit in the displayed vault or leak into a subsequent save.
  write<T>(job: (db: VaultDatabase, upload?: Upload) => T, file?: File): Promise<T> {
    const commit = this.tail.then(async () => {
      if (this.closed) throw new Error('Reopen this vault to continue.')
      const draft = await openDatabase(snapshot(this.db, this.progress).ownerPlan)
      try {
        const upload = file ? { file, checksum: await digest(await file.arrayBuffer()) } : undefined
        if (this.closed) throw new Error('The vault was closed.')
        const value = job(draft, upload)
        const next = snapshot(draft, this.progress)
        const revision = await transport.savePlan(this.view.id, { baseRevision: this.view.revision, snapshot: next }, file)
        if (this.closed) throw new Error('The vault was closed.')
        this.view = { ...this.view, ...next, ...revision }
        this.db.close()
        this.db = draft
        return value
      } catch (error) {
        draft.close()
        if (error instanceof SharingRequestError && error.status === 409) this.onConflict?.()
        throw error
      }
    })
    this.tail = commit.then(() => {}, () => {})
    return commit
  }
  async saveProgress() {
    if (JSON.stringify(this.view.ownerPlan?.progress) !== JSON.stringify(this.progress)) await this.write(() => {})
  }
  async license(): Promise<LicenseStatus> {
    const purchase = await request<AccountPurchase>('/billing/entitlement')
    this.paid = purchase.product === 'lifetime'
    return { ...purchase, source: this.paid ? 'account' : 'free', activated: this.paid, entitlement: purchase.product,
      seats: this.paid ? 1 : null, entryCap: this.paid ? null : FREE_ENTRY_CAP,
      attachmentCap: this.paid ? null : FREE_ATTACHMENT_CAP, lifetimePriceUsd: LIFETIME_PRICE_USD }
  }
  private async choose() {
    const file = await pickFile()
    if (!file) return null
    if (this.closed) throw new Error('Reopen this vault to continue.')
    const path = crypto.randomUUID()
    this.files.set(path, file)
    return { path, filename: file.name }
  }
  private attach(db: VaultDatabase, recordId: string, recordType: AttachmentRecordType, upload?: Upload) {
    if (!upload) throw new Error('Choose the file again before saving.')
    const repo = new AttachmentRepository(db)
    if (!this.paid && repo.countActive() >= FREE_ATTACHMENT_CAP) throw new VaultServiceError('You’ve reached the free attachment limit.', 'FREEMIUM_LIMIT')
    const { file, checksum } = upload
    const attachment = repo.create({ recordId, recordType, filename: file.name, mimeType: file.type || null, sizeBytes: file.size, storagePath: 'hosted', checksum })
    if (!attachment) throw new VaultServiceError('This record is no longer available.', recordType === 'entry' ? 'ENTRY_NOT_FOUND' : 'ACCOUNT_NOT_FOUND')
    return attachment
  }
  private attachTo(recordId: string, type: AttachmentRecordType, file?: File) {
    return this.write((db, upload) => this.attach(db, recordId, type, upload), file)
  }
  private async writeRecord<T>(path: string | undefined, save: (records: VaultRecords) => T) {
    const file = path ? this.files.get(path) : undefined
    const value = await this.write((db, upload) => save(this.records(db, upload)), file)
    if (path) this.files.delete(path)
    return value
  }
  private records(db: VaultDatabase, upload?: Upload) {
    const entries = new EntryRepository(db, null, null)
    return new VaultRecords(db, new AccountRepository(db, null, null), entries, true,
      () => { if (!this.paid && entries.countActive() >= FREE_ENTRY_CAP) throw new VaultServiceError('You’ve reached the free record limit.', 'FREEMIUM_LIMIT') },
      (id, _path, type) => this.attach(db, id, type, upload))
  }
  private report(input: ExportOptions, date?: string) {
    return new ReportBuilder(this.db, null, null).buildHtml(this.metadata, { ...input, includeSensitive: this.paid && input.includeSensitive }, !this.paid, date)
  }
  private fingerprint(input: ExportOptions) { return digest(new TextEncoder().encode(this.report(input, '')).buffer) }

  api(signOut: () => Promise<void>) {
    const vault: Partial<EverkeepApi['vault']> = {
      getDashboard: () => result(() => new DashboardService(this.db).getSummary()),
      lock: () => result(async () => { const session = this.session; await signOut(); return { ...session, isLocked: true } }),
      getHandoff: () => result(() => new HandoffRepository(this.db).get()),
      updateHandoff: input => result(() => this.write(db => new HandoffRepository(db).update(HandoffSchema.parse(input)))),
      getPacketDraft: () => result(() => new PacketDraftRepository(this.db).get()),
      savePacketDraft: (input, id) => result(() => this.write(db => {
        if (id !== this.metadata.id) throw new Error('Reopen the original vault to save this draft.')
        return new PacketDraftRepository(db).save(PacketDraftSchema.parse(input))
      })),
      clearPacketDraft: () => result(() => this.write(db => new PacketDraftRepository(db).clear())),
      getExportCatalog: () => result(() => new ReportBuilder(this.db, null, null).catalog()),
      reportFingerprint: input => result(() => this.fingerprint(input)),
      previewReport: input => result(async () => {
        const preview = { html: this.report(input), token: crypto.randomUUID(), fingerprint: await this.fingerprint(input) }
        this.preview = preview
        return preview
      }),
      pickExportPath: name => result(() => name.endsWith('.html') ? name : name + '.html'),
      exportReport: input => result(async () => {
        const preview = this.preview
        if (!preview || preview.token !== input.previewToken || preview.fingerprint !== await this.fingerprint(input)) throw new Error('Your packet changed. Preview it again before saving.')
        const link = document.createElement('a')
        link.href = URL.createObjectURL(new Blob([preview.html], { type: 'text/html;charset=utf-8' }))
        link.download = input.destinationPath
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 30000)
        return { path: link.download }
      })
    }
    const api: Pick<EverkeepApi, 'people' | 'accounts' | 'entries' | 'review' | 'attachments'> = {
      people: {
        list: () => result(() => new PersonRepository(this.db).list()),
        archived: () => result(() => new PersonRepository(this.db).list(true).filter(person => person.archivedAt)),
        get: id => result(() => new PersonRepository(this.db).getById(id)),
        create: input => result(() => this.write(db => new PersonRepository(db).create(CreatePersonSchema.parse(input)))),
        update: input => result(() => this.write(db => new PersonRepository(db).update(UpdatePersonSchema.parse(input)))),
        archive: id => result(() => this.write(db => ({ archived: new PersonRepository(db).archive(id) }))),
        restore: id => result(() => this.write(db => ({ restored: new PersonRepository(db).restore(id) }))),
        markReviewed: id => result(() => this.write(db => new PersonRepository(db).markReviewed(id)))
      },
      accounts: {
        list: () => result(() => this.records(this.db).listAccounts()),
        create: input => result(() => this.writeRecord(input.attachmentPath, records => records.createAccount(CreateAccountSchema.parse(input)))),
        update: input => result(() => this.writeRecord(input.attachmentPath, records => records.updateAccount(UpdateAccountSchema.parse(input)))),
        archive: id => result(() => this.write(db => this.records(db).archiveAccount(id))),
        markReviewed: id => result(() => this.write(db => this.records(db).markAccountReviewed(id)))
      },
      entries: {
        list: section => result(() => this.records(this.db).listEntries(section)),
        create: input => result(() => this.writeRecord(input.attachmentPath, records => records.createEntry(CreateVaultEntrySchema.parse(input)))),
        update: input => result(() => this.writeRecord(input.attachmentPath, records => records.updateEntry(UpdateVaultEntrySchema.parse(input)))),
        archive: id => result(() => this.write(db => this.records(db).archiveEntry(id))),
        markReviewed: id => result(() => this.write(db => this.records(db).markEntryReviewed(id)))
      },
      review: { list: () => result(() => new ReviewService(this.db).listStaleItems()) },
      attachments: {
        list: (id, type = 'entry') => result(() => new AttachmentRepository(this.db).listForRecord(id, type)),
        pickFile: () => result(() => this.choose()),
        discardPickedFile: path => { this.files.delete(path) },
        attach: (id, path, type = 'entry') => result(async () => {
          const attachment = await this.attachTo(id, type, this.files.get(path))
          this.files.delete(path)
          return attachment
        }),
        pickAndAttach: (id, type = 'entry') => result(async () => {
          const file = await pickFile()
          return file ? this.attachTo(id, type, file) : null
        }),
        open: id => result(async () => {
          const file = new AttachmentRepository(this.db).getById(id)
          const recordId = file?.entryId ?? file?.accountId
          if (!recordId) throw new Error('Attachment unavailable.')
          await client.attachment(this.view.id, recordId, id)
          return { opened: true }
        }),
        reveal: () => result(() => { throw new Error('Download this attachment to see it on your device.') }),
        remove: id => result(() => this.write(db => ({ removed: new AttachmentRepository(db).archive(id) })))
      }
    }
    const sharing: Partial<EverkeepApi['sharing']> = {
      ...client, logout: signOut,
      status: async () => ({ configured: true, account: this.account, url: location.origin + '/share', local: {
        filePath: this.session.filePath, sharedId: this.view.id, ownsShared: true, storage: 'hosted', ownerEmail: this.account.email, lastSyncedAt: this.view.updatedAt, state: 'synced', error: null } }),
      conflicts: async () => null, snapshot: async () => ({ ...new VaultProjection(this.db, null, null).snapshot(), origin: 'web' }),
      setEditing: async value => { this.editing = value }
    }
    const license: Partial<EverkeepApi['license']> = {
      getStatus: () => result(() => this.license()),
      openCheckout: () => result(async () => {
        const { url } = await request<{ url: string }>('/billing/checkout')
        if (new URL(url).origin !== 'https://buy.stripe.com') throw new Error('Checkout is unavailable.')
        window.open(url, '_blank', 'noopener,noreferrer')
        return { opened: true }
      })
    }
    // Native file paths, updates and desktop activation have no browser routes.
    return { ...api, vault, sharing, license } as EverkeepApi
  }
  editing = false
}
