import { validate as isUuid } from 'uuid'
import { getSectionDefinition, getVisibleFields } from '../../shared/sections/definitions'
import { parsePersonIds } from '../../shared/people'
import { RecordLoginRepository } from '../repositories/RecordLoginRepository'
import { RecordLoginSchema } from '../../shared/schemas/recordLogin'
import type { RecordLoginInput } from '../../shared/types/recordLogin'
import type { VaultSectionId, VaultEntry, CreateVaultEntryInput, UpdateVaultEntryInput } from '../../shared/types/entry'
import type { PersonRole } from '../../shared/types/person'
import type { AttachmentRecordType } from '../../shared/types/attachment'
import type { Account, CreateAccountInput, UpdateAccountInput } from '../../shared/types/account'
import type { EntryRepository } from '../repositories/EntryRepository'
import type { AccountRepository } from '../repositories/AccountRepository'
import { PersonRepository } from '../repositories/PersonRepository'
import { withTransaction, type VaultDatabase } from '../database/transaction'

export class VaultServiceError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
    this.name = 'VaultServiceError'
  }
}

// All linked writes share one transaction on both desktop and web.
export class VaultRecords {
  constructor(
    private readonly db: VaultDatabase,
    private readonly accounts: AccountRepository,
    private readonly entries: EntryRepository,
    private readonly protectedVault: boolean,
    private readonly assertCanCreateEntry: () => void,
    private readonly attachFile: (id: string, path: string, type: AttachmentRecordType) => void
  ) {}

  listAccounts(): Account[] {
    return this.accounts.list().map(account => ({...account, login:this.recordLogins().get('account',account.id)}))
  }

  // Run inside the same transaction as the record that establishes the role.
  private assignRole(id: string, role: PersonRole) {
    const people = new PersonRepository(this.db)
    const person = people.getById(id)
    if (!person || person.archivedAt) throw new Error('Choose an active contact or restore the archived contact before saving.')
    if (!person.roles.includes(role)) people.update({ id, roles: [...person.roles, role] })
  }

  private assignEntryRoles(entry: VaultEntry) {
    const fields = getVisibleFields(getSectionDefinition(entry.section), entry.kind ?? '', entry)
    for (const field of fields) {
      if (!field.assignRole) continue
      for (const id of parsePersonIds(entry.fields[field.key])) {
        if (isUuid(id)) this.assignRole(id, field.assignRole)
      }
    }
  }

  createAccount(input: CreateAccountInput): Account {
    return withTransaction(this.db, () => {
      this.validateLogin(input.login)
      const account = this.accounts.create(input)
      for (const item of input.beneficiaries ?? []) this.assignRole(item.personId, 'beneficiary')
      this.recordLogins().save('account',account.id,input.login,() => this.assertCanCreateEntry())
      if (input.attachmentPath) this.attachFile(account.id, input.attachmentPath, 'account')
      return {...account,login:this.recordLogins().get('account',account.id)}
    })
  }

  updateAccount(input: UpdateAccountInput): Account {
    return withTransaction(this.db, () => {
      this.validateLogin(input.login)
      const account = this.accounts.update(input)
      for (const item of input.beneficiaries ?? []) this.assignRole(item.personId, 'beneficiary')
      this.recordLogins().save('account',account.id,input.login,() => this.assertCanCreateEntry())
      if (input.attachmentPath) this.attachFile(account.id, input.attachmentPath, 'account')
      return {...account,login:this.recordLogins().get('account',account.id)}
    })
  }

  archiveAccount(id: string): { archived: boolean } {
    return { archived: this.accounts.archive(id) }
  }

  markAccountReviewed(id: string): Account {
    return this.accounts.markReviewed(id)
  }

  private recordLogins() { return new RecordLoginRepository(this.db,this.entries) }
  private withLogin(entry: VaultEntry): VaultEntry {
    return entry.section === 'digital' ? {...entry,linkedRecords:this.recordLogins().references(entry.id)} : {...entry,login:this.recordLogins().get('entry',entry.id)}
  }
  private validateLogin(login: RecordLoginInput | null | undefined) {
    if (!login) return
    RecordLoginSchema.parse(login)
    if (login.password && !this.protectedVault) throw new VaultServiceError('Enable vault password protection in Settings before storing a login password.', 'PASSWORD_PROTECTION_REQUIRED')
  }
  private validateEntryLogin(section: VaultSectionId, login: RecordLoginInput | null | undefined, sensitive?: Record<string,string>) {
    if (section === 'digital' && login) throw new Error('A digital account cannot have another login attached to it.')
    this.validateLogin(login)
    if (section === 'digital' && sensitive?.password && !this.protectedVault) throw new VaultServiceError('Enable vault password protection in Settings before storing a login password.', 'PASSWORD_PROTECTION_REQUIRED')
  }

  private validateIdentityDates(section: VaultSectionId, fields?: Record<string, string>) {
    if (section === 'identity' && fields?.issued && fields.expires && fields.expires < fields.issued) {
      throw new VaultServiceError('The expiration date cannot be before the issue date. Leave unknown dates blank.', 'INVALID_DATES')
    }
  }

  listEntries(section: VaultSectionId): VaultEntry[] {
    return this.entries.list(section).map(entry => this.withLogin(entry))
  }

  createEntry(input: CreateVaultEntryInput): VaultEntry {
    return withTransaction(this.db, () => {
      this.validateEntryLogin(input.section,input.login,input.sensitiveFields)
      this.validateIdentityDates(input.section, input.fields)
      this.assertCanCreateEntry()
      const entry = this.entries.create(input)
      this.assignEntryRoles(entry)
      this.recordLogins().save('entry',entry.id,input.login,() => this.assertCanCreateEntry())
      if (input.attachmentPath) this.attachFile(entry.id, input.attachmentPath, 'entry')
      return this.withLogin(entry)
    })
  }

  updateEntry(input: UpdateVaultEntryInput): VaultEntry {
    return withTransaction(this.db, () => {
      const current = this.entries.getById(input.id)
      if (!current) throw new Error('Entry not found')
      this.validateEntryLogin(current.section,input.login,input.sensitiveFields)
      this.validateIdentityDates(current.section, input.fields)
      const entry = this.entries.update(input)
      if (input.fields) this.assignEntryRoles(entry)
      this.recordLogins().save('entry',entry.id,input.login,() => this.assertCanCreateEntry())
      if (input.attachmentPath) this.attachFile(entry.id, input.attachmentPath, 'entry')
      return this.withLogin(entry)
    })
  }

  archiveEntry(id: string): { archived: boolean } {
    return { archived: this.entries.archive(id) }
  }

  markEntryReviewed(id: string): VaultEntry {
    return this.entries.markReviewed(id)
  }
}
