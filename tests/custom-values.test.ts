import { describe, expect, it } from 'vitest'
import { CreateAccountSchema, UpdateAccountSchema } from '../src/shared/schemas/account'
import { CreatePersonSchema, UpdatePersonSchema } from '../src/shared/schemas/person'
import { CreateVaultEntrySchema } from '../src/shared/schemas/entry'
import { getSectionDefinition, getVisibleFields, kindLabelFor } from '../src/shared/sections/definitions'
import { contactInput, contactProfile, contactToForm, emptyContactForm } from '../src/shared/contactForm'
import type { Person } from '../src/shared/types/person'
import type { VaultSectionId } from '../src/shared/types/entry'
import { webFields } from '../supabase/functions/_shared/sharing/webVault'

const id = '00000000-0000-4000-8000-000000000001'

describe('custom section values', () => {
  it('accepts custom account types, relationships, and assignments on create and update', () => {
    const account = { institution: 'Local bank', accountType: 'Employee share plan' }
    expect(CreateAccountSchema.parse(account).accountType).toBe(account.accountType)
    expect(UpdateAccountSchema.parse({ id, ...account }).accountType).toBe(account.accountType)
    const person = { fullName: 'Alex', relationship: 'Cousin', roles: ['Family coordinator'] }
    expect(CreatePersonSchema.parse(person)).toMatchObject(person)
    expect(UpdatePersonSchema.parse({ id, ...person })).toMatchObject(person)
    expect(CreatePersonSchema.safeParse({ ...person, relationship: ' ' }).success).toBe(false)
  })

  it('keeps the Other document fields and custom type label when reopening a record', () => {
    const def = getSectionDefinition('identity')
    const entry = CreateVaultEntrySchema.parse({ section: 'identity', kind: 'Residency permit', title: 'Alex’s permit', fields: { issuingAuthority: 'County office' } })
    expect(kindLabelFor(def, entry.kind)).toBe('Residency permit')
    expect(getVisibleFields(def, entry.kind!)).toEqual(getVisibleFields(def, 'other'))
  })
})

describe('contact forms', () => {
  it('requires a choice and saves only applicable draft details when switching types', () => {
    const draft = { ...emptyContactForm('Casey'), company: 'Family law', dateOfBirth: '1990-01-01', phone: '555-0100', roles: ['executor'] }
    expect(() => contactInput(draft)).toThrow(/choose/i)
    expect(contactInput({ ...draft, type: 'spouse' })).toMatchObject({ relationship: 'spouse', roles: ['executor'], company: null, dateOfBirth: draft.dateOfBirth, phone: draft.phone })
    expect(contactInput({ ...draft, type: 'attorney' })).toMatchObject({ relationship: null, roles: ['attorney', 'executor'], company: draft.company, dateOfBirth: null, phone: draft.phone })
    expect(contactProfile('doctor').companyLabel).toBe('Practice or clinic')
  })

  it('retains custom relationships, multiple roles, and populated fields from older forms', () => {
    const person: Person = { id, fullName: 'Alex', relationship: 'Cousin', roles: ['attorney', 'executor', 'Family coordinator'], company: 'Law office',
      dateOfBirth: '1985-02-01', phone: null, email: null, address: 'Office address', website: 'https://example.org', notes: 'Ask for Alex', createdAt: '', updatedAt: '' }
    const form = contactToForm(person)
    expect(form.type).toBe('attorney')
    expect(contactInput(form, person)).toEqual({ fullName: person.fullName, contactType: 'attorney', relationship: 'Cousin', roles: person.roles, company: person.company,
      dateOfBirth: person.dateOfBirth, website: person.website, notes: person.notes, address: person.address, phone: null, email: null })
    const family = { ...person, relationship: 'spouse', roles: ['executor'] }
    expect(contactInput(contactToForm(family), family)).toMatchObject({ relationship: 'spouse', roles: ['executor'], company: person.company, website: person.website })
    const unclassified = { ...person, relationship: null, roles: [] }
    expect(contactInput(contactToForm(unclassified), unclassified)).toMatchObject({ relationship: null, roles: [] })
    const mixed = { ...person, contactType: 'cpa', relationship: 'sibling', roles: ['attorney', 'cpa', 'executor'] }
    expect(contactToForm(mixed).type).toBe('cpa')
    expect(contactInput(contactToForm(mixed), mixed)).toMatchObject({ contactType: 'cpa', relationship: 'sibling', roles: ['cpa', 'attorney', 'executor'] })
  })

  it('saves tailored details in the original web vault format', () => {
    const { fields } = webFields('People & Contacts', { fullName: 'Alex', relationship: 'Doctor', company: 'Family practice', website: 'example.org' })
    expect(fields.company.value).toBe('Family practice')
    expect(fields.website.value).toBe('example.org')
    expect(webFields('People & Contacts', { fullName: 'Sam', relationship: 'Child', dateOfBirth: '2020-08-05' }).fields.dateOfBirth.value).toBe('2020-08-05')
  })
})

describe('fields by record type', () => {
  const keys = (section: VaultSectionId, kind: string) => getVisibleFields(getSectionDefinition(section), kind).map(field => field.key)
  it.each([
    ['debts', 'bill', 'creditor', 'cosigner'],
    ['insurance', 'auto', 'coveredAsset', 'beneficiaries'],
    ['income', 'rental', 'sourceContact', 'employeeId'],
    ['taxes', 'property_tax', 'propertyAddress', 'filingStatus'],
    ['healthcare', 'allergy', 'patient', 'proxyAgent'],
    ['digital', 'social', 'preference', 'seedWarning'],
    ['household', 'instruction', 'responsiblePerson', 'paymentAccount'],
    ['personal-property', 'heirloom', 'intendedRecipient', 'serialNumber'],
    ['final-wishes', 'obituary', 'obituaryText', 'cemetery'],
    ['documents', 'tax', 'taxYear', 'expirationDate']
  ] as const)('shows the applicable fields for %s / %s', (section, kind, present, absent) => {
    expect(keys(section, kind)).toContain(present)
    expect(keys(section, kind)).not.toContain(absent)
  })

  it('maps the same saved legal contact to the role named in the document', () => {
    const legal = getSectionDefinition('legal')
    for (const [kind, role] of Object.entries({ will: 'executor', trust: 'trustee', poa_financial: 'power_of_attorney', poa_healthcare: 'healthcare_proxy', guardianship: 'guardian' })) {
      expect(getVisibleFields(legal, kind).find(field => field.key === 'executorOrAgent')?.assignRole).toBe(role)
    }
  })
})
