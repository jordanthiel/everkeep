import { ContactEmailSchema } from './schemas/person'
import { PERSON_RELATIONSHIP_OPTIONS, PERSON_ROLE_OPTIONS, type CreatePersonInput, type Person } from './types/person'

const organizations: Record<string, string> = {
  attorney: 'Law firm', advisor: 'Advisory firm', cpa: 'Accounting firm', insurance_agent: 'Insurance agency',
  banker: 'Bank or credit union', employer_hr: 'Employer', doctor: 'Practice or clinic', funeral_home: 'Funeral home',
  property_manager: 'Property management company', business_partner: 'Business', clergy: 'Congregation or organization'
}
const noteLabels: Record<string, string> = {
  self: 'What should your family know about you?', executor: 'What should your executor know first?',
  trustee: 'Which trust do they help manage?', guardian: 'Who would they care for?',
  attorney: 'Which legal matters do they handle?', advisor: 'Which accounts do they advise on?',
  cpa: 'Which tax records do they handle?', doctor: 'What care does this clinician provide?',
  insurance_agent: 'Which policies do they handle?', property_manager: 'Which properties do they manage?',
  healthcare_proxy: 'What should they know about your care wishes?', power_of_attorney: 'Where can they find the paperwork?'
}
const relationships = PERSON_RELATIONSHIP_OPTIONS.filter(option => option.value && option.value !== 'other')
const roles = PERSON_ROLE_OPTIONS.filter(option => option.value !== 'other')
export const CONTACT_TYPE_GROUPS = [
  { label: 'Family and friends', options: relationships },
  { label: 'Estate and care roles', options: roles.filter(option => !Object.hasOwn(organizations, option.value)) },
  { label: 'Professional contacts', options: roles.filter(option => Object.hasOwn(organizations, option.value)) }
]

const isRelationship = (value: string) => relationships.some(option => option.value === value)
const isRole = (value: string) => roles.some(option => option.value === value)

export function contactTypeFor(person: Pick<Person, 'contactType' | 'relationship' | 'roles'>): string {
  const selected = person.contactType
  if (selected && (selected === 'other' || (isRelationship(selected) && person.relationship === selected) ||
      (isRole(selected) && person.roles.includes(selected)))) return selected
  if (person.relationship && isRelationship(person.relationship)) return person.relationship
  return person.roles.find(role => Object.hasOwn(organizations, role)) ?? person.roles.find(isRole) ?? 'other'
}

export function contactProfile(type: string, roles: string[] = [], relationship = '') {
  const profession = [type, ...roles].find(role => Object.hasOwn(organizations, role))
  const relationshipIsType = isRelationship(type)
  const personal = relationshipIsType || isRelationship(relationship)
  const professional = Boolean(profession) && !personal
  return {
    relationshipIsType,
    professional,
    companyLabel: profession ? organizations[profession] : 'Company or organization',
    notesLabel: noteLabels[type] ?? (professional ? 'When should your family contact them?' : 'What should your family know?'),
    showCompany: Boolean(profession) || type === 'other',
    showBirthDate: personal || type === 'beneficiary' || type === 'other' || roles.includes('beneficiary')
  }
}

export function emptyContactForm(fullName = '') {
  return { type: '', fullName, relationship: '', dateOfBirth: '', company: '', website: '', phone: '', email: '', address: '', notes: '', roles: [] as string[] }
}
export type ContactForm = ReturnType<typeof emptyContactForm>

export function contactToForm(person: Person): ContactForm {
  const type = contactTypeFor(person)
  return {
    type, fullName: person.fullName, relationship: isRelationship(type) ? '' : person.relationship ?? '',
    roles: person.roles.filter(role => role !== type || type === 'other'),
    dateOfBirth: person.dateOfBirth ?? '', company: person.company ?? '', website: person.website ?? '',
    phone: person.phone ?? '', email: person.email ?? '', address: person.address ?? '', notes: person.notes ?? ''
  }
}

export function contactInput(form: ContactForm, saved?: Person): CreatePersonInput {
  if (!form.type) throw new Error('Choose who you are adding.')
  if (!form.fullName.trim()) throw new Error('Enter a name for this contact.')
  if (!ContactEmailSchema.safeParse(form.email.trim()).success) throw new Error('Enter a valid email address or leave it blank.')
  const relationship = isRelationship(form.type) ? form.type : form.relationship.trim() || null
  const roles = Array.from(new Set([...(isRole(form.type) ? [form.type] : []), ...form.roles.map(role => role.trim()).filter(Boolean)]))
  const profile = contactProfile(form.type, roles, relationship ?? '')
  return {
    fullName: form.fullName.trim(), contactType: form.type, relationship, roles,
    dateOfBirth: profile.showBirthDate || saved?.dateOfBirth ? form.dateOfBirth || null : null,
    company: profile.showCompany || saved?.company ? form.company.trim() || null : null,
    website: profile.showCompany || saved?.website ? form.website.trim() || null : null,
    phone: form.phone.trim() || null, email: form.email.trim() || null, address: form.address.trim() || null,
    notes: form.notes.trim() || null
  }
}
