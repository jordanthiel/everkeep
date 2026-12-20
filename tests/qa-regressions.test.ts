import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { RecentVaultsStore } from '../src/main/repositories/RecentVaultsStore'
import { TEST_ARGON2_PARAMS } from '../src/main/security/EncryptionService'
import { VaultService } from '../src/main/services/VaultService'
import { FREE_ATTACHMENT_CAP, FREE_ENTRY_CAP } from '../src/shared/constants'
import { CreateVaultEntrySchema } from '../src/shared/schemas/entry'
import { CreatePersonSchema, UpdatePersonSchema } from '../src/shared/schemas/person'
import { createPacketDraft, packetOptions } from '../src/shared/packet'
import { EMPTY_HANDOFF } from '../src/shared/types/handoff'
import { parseRecipientFile } from '../src/shared/accessFile'

let root: string, service: VaultService
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'everkeep-qa-'))
  service = new VaultService({ recentStore: new RecentVaultsStore(join(root, 'recent.json')), argon2Params: TEST_ARGON2_PARAMS, attachmentsRootFactory: id => join(root, id) })
  service.createVault({ name: 'Verification', filePath: join(root, 'test.everkeep'), password: 'test password' })
})
afterEach(() => { service.closeVault(); rmSync(root, { recursive: true, force: true }) })

it('keeps one entry and one attachment after a missing or oversized file is corrected', () => {
  const attachmentPath = join(root, 'will.pdf')
  const document = CreateVaultEntrySchema.parse({ title: 'Will', section: 'documents', attachmentPath })
  expect(() => service.createEntry(document)).toThrow(/not found/)
  writeFileSync(attachmentPath, '')
  truncateSync(attachmentPath, 51 * 1024 * 1024)
  expect(() => service.createEntry(document)).toThrow(/50 MB/)
  expect(service.listEntries('documents')).toHaveLength(0)
  writeFileSync(attachmentPath, 'signed')
  const saved = service.createEntry(document)
  service.lockVault()
  service.unlockVault('test password')
  expect(service.listEntries('documents').map(item => item.id)).toEqual([saved.id])
  expect(service.listAttachments(saved.id)).toHaveLength(1)
  for (let i = 1; i < FREE_ATTACHMENT_CAP; i++) service.attachFile(saved.id, attachmentPath)
  expect(() => service.createEntry(document)).toThrow(/attachments/)
  expect(service.listEntries('documents')).toHaveLength(1)
})

it('rolls back the account and assigned role together on a late failure', () => {
  const person = service.createPerson({ fullName: 'Sam', roles: ['friend'] })
  const beneficiaries = [{ personId: person.id, designationType: 'contingent' as const, percentage: 100 }]
  const account = { institution: 'Local Bank', accountType: 'checking' as const, beneficiaries }
  for (let i = 0; i < FREE_ENTRY_CAP; i++) service.createEntry({ section: 'documents', title: 'Document ' + i })
  expect(() => service.createAccount({ ...account, login: { provider: 'Bank', username: '', password: '', website: '', instructions: '' } })).toThrow(/entries/)
  expect(service.listAccounts()).toHaveLength(0)
  expect(service.getPerson(person.id)?.roles).toEqual(['friend'])
  const saved = service.createAccount(account)
  expect(service.getPerson(person.id)?.roles).toEqual(['beneficiary', 'friend'])
  expect(service.previewReport({}).html).toContain('Contingent beneficiary</dt><dd>Sam — 100%')
  const second = service.createPerson({ fullName: 'Dee' })
  expect(() => service.updateAccount({ id: saved.id, beneficiaries: [{ ...beneficiaries[0], personId: second.id, percentage: 30 }] })).toThrow(/total/)
  expect(service.getPerson(second.id)?.roles).toEqual([])
  service.updateAccount({ id: saved.id, beneficiaries: [{ ...beneficiaries[0], personId: second.id }] })
  expect(service.getPerson(second.id)?.roles).toEqual(['beneficiary'])
})

it('commits insurance and contact roles together, including when a later operation fails', () => {
  const contact = service.createPerson({ fullName: 'Sam' })
  const policy = { section: 'insurance' as const, title: 'Life policy', fields: { beneficiaries: contact.id } }
  const existing = service.createEntry({ section: 'insurance', title: 'Policy' })
  for (let i = 1; i < FREE_ENTRY_CAP; i++) service.createEntry({ section: 'documents', title: 'Record ' + i })
  expect(() => service.updateEntry({ id: existing.id, fields: policy.fields, login: {
    provider: 'Insurer', username: '', password: '', website: '', instructions: ''
  } })).toThrow(/entries/)
  expect(service.getPerson(contact.id)?.roles).toEqual([])
  service.updateEntry({ id: existing.id, fields: policy.fields })
  expect(service.getPerson(contact.id)?.roles).toEqual(['beneficiary'])
})

it('detects changed selected records and helpers, ignoring unrelated changes', () => {
  const helper = service.createPerson({ fullName: 'Pat', phone: '123' })
  const entry = service.createEntry({ section: 'household', title: 'Electricity', notes: 'Call provider' })
  const draft = createPacketDraft(EMPTY_HANDOFF, service.getExportCatalog())
  draft.recipientMode = 'general'
  draft.selection = { people: [], accounts: [], entries: [entry.id] }
  draft.introduction.helpers = [{ personId: helper.id, help: 'Call first' }]
  const options = packetOptions(draft, service.listPeople(), false)
  const { fingerprint } = service.previewReport(options)
  service.createPerson({ fullName: 'Unrelated' })
  expect(service.reportFingerprint(options)).toBe(fingerprint)
  service.updatePerson({ id: helper.id, phone: '456' })
  const updated = service.reportFingerprint(options)
  expect(updated).not.toBe(fingerprint)
  service.updateEntry({ id: entry.id, notes: 'Revised' })
  expect(service.reportFingerprint(options)).not.toBe(updated)
})

it('restores the same contact and reconnects a saved ID and packet recipient', () => {
  const person = service.createPerson({ fullName: 'Sam' })
  const passport = service.createEntry({ section: 'identity', title: 'Passport', kind: 'passport', fields: { personId: person.id } })
  const draft = createPacketDraft(EMPTY_HANDOFF, service.getExportCatalog())
  draft.recipientContactId = person.id
  draft.selection.entries = [passport.id]
  service.savePacketDraft(draft)
  service.archivePerson(person.id)
  expect(service.listArchivedPeople().map(p => p.id)).toEqual([person.id])
  expect(() => service.previewReport({})).toThrow(/Restore the contact/)
  expect(service.restorePerson(person.id).restored).toBe(true)
  expect(service.restorePerson(person.id).restored).toBe(false)
  expect(service.listPeople()).toHaveLength(1)
  expect(service.listArchivedPeople()).toHaveLength(0)
  const options = packetOptions(service.getPacketDraft()!, service.listPeople(), false)
  expect(options.recipient).toBe('Sam')
  expect(service.previewReport(options).html).toContain('Belongs to</dt><dd>Sam')
})

it('rejects invalid contact email and reversed dates but keeps partial and historical IDs', () => {
  const person = service.createPerson(CreatePersonSchema.parse({ fullName: 'Pat', email: null }))
  expect(person.relationship).toBeNull()
  expect(CreatePersonSchema.safeParse({ fullName: 'Pat', email: 'bad' }).success).toBe(false)
  expect(UpdatePersonSchema.safeParse({ id: person.id, email: 'bad' }).success).toBe(false)
  const id = { section: 'identity' as const, title: 'Passport', kind: 'passport' }
  const invalid = { issued: '2028-01-01', expires: '2020-01-01' }
  expect(() => service.createEntry({ ...id, fields: invalid })).toThrow(/expiration/)
  const partial = service.createEntry({ ...id, fields: { expires: '2020-01-01' } })
  expect(() => service.updateEntry({ id: partial.id, fields: invalid })).toThrow(/expiration/)
  expect(service.updateEntry({ id: partial.id, fields: { issued: '2010-01-01', expires: '2020-01-01' } }).fields.issued).toBe('2010-01-01')
})

it('distinguishes email-protected originals, older vaults and unreadable files', () => {
  expect(() => parseRecipientFile('{"format":"everkeep-owner-encrypted"}')).toThrow(/owner-only.*Save a file for recipients/)
  expect(() => parseRecipientFile('{"format":"everkeep-encrypted"}')).toThrow(/password-protected/)
  expect(() => parseRecipientFile('SQLite format 3')).toThrow(/local vault/)
  expect(() => parseRecipientFile('invalid')).toThrow(/unreadable/)
})
