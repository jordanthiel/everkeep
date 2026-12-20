import { z } from 'zod'
import type { SharedRecord } from './schema.ts'

// The browser and the function use the same field definitions. Only values come from the browser.
export type WebField = {
  key: string
  label: string
  type?: 'email' | 'tel' | 'date' | 'textarea' | 'sensitive'
  required?: boolean
}
export type WebTopic = { section: string; label: string; hint: string; kind: SharedRecord['kind']; fields: WebField[] }
const field = (key: string, label: string, type?: WebField['type']): WebField => ({ key, label, type })
const notes = field('notes', 'Notes and instructions', 'textarea')
const location = field('location', 'Where to find the original')
const contact = field('contact', 'Who to contact')
const topic = (section: string, label: string, hint: string, title: string, extra: WebField[], kind: WebTopic['kind'] = 'entries'): WebTopic => ({
  section, label, hint, kind,
  fields: [
    { key: kind === 'people' ? 'fullName' : kind === 'accounts' ? 'accountName' : '_title', label: title, required: true },
    ...extra, ...(section === 'Letters & Instructions' ? [] : [notes])
  ]
})
export const webTopics = [
  topic('People & Contacts', 'Contact', 'A relative, friend or advisor', 'Full name', [
    field('relationship', 'Relationship or role'), field('company', 'Company or organization'), field('dateOfBirth', 'Date of birth', 'date'),
    field('phone', 'Phone number', 'tel'), field('email', 'Email address', 'email'), field('address', 'Address'), field('website', 'Website')
  ], 'people'),
  topic('Documents', 'Document', 'A scan, photo or PDF', 'Document name', [location, field('date', 'Document date', 'date')]),
  topic('Financial Accounts', 'Financial account', 'Banking, investments or retirement', 'Account name', [field('institution', 'Bank or institution'), field('number', 'Last four digits', 'sensitive'), field('owner', 'Account holder'), contact], 'accounts'),
  topic('Insurance', 'Insurance policy', 'Health, home, auto or life', 'Policy name', [field('provider', 'Insurer'), field('policy', 'Policy number', 'sensitive'), field('insured', 'Who or what is covered'), contact, field('expires', 'Renewal date', 'date')]),
  topic('Legal & Estate', 'Legal document', 'A will, trust or power of attorney', 'Document name', [field('location', 'Where is the signed original? (optional)'), contact, field('date', 'Signed on', 'date')]),
  topic('Identity', 'Identity document', 'A license, passport or ID', 'Document name', [field('holder', 'Belongs to'), field('number', 'Document number', 'sensitive'), field('issued', 'Issue date', 'date'), field('expires', 'Expiry date', 'date'), location]),
  topic('Healthcare', 'Health information', 'Providers, medications or care', 'Name or subject', [field('patient', 'For whom'), contact, field('phone', 'Phone number', 'tel')]),
  topic('Property', 'Property', 'A home, vehicle or other asset', 'Property name', [field('owner', 'Owner'), field('address', 'Address or description'), location]),
  topic('Household', 'Household note', 'Utilities, pets or home routines', 'Title', [contact, field('phone', 'Phone number', 'tel')]),
  topic('Digital Life', 'Digital account', 'An online account or service', 'Service name', [field('username', 'Email or username'), field('access', 'Where to find access instructions')]),
  topic('Bills & Debts', 'Bill or debt', 'Payments, loans or subscriptions', 'Name', [field('payee', 'Who gets paid'), field('schedule', 'Payment schedule'), contact]),
  topic('Letters & Instructions', 'Letter', 'Words for someone you love', 'Letter title', [field('to', 'For'), { ...field('body', 'Letter', 'textarea'), required: true }]),
  topic('Final Wishes', 'Final wishes', 'Preferences or arrangements', 'Title', [contact, location]),
  topic('Notes', 'Note', 'Anything else worth keeping', 'Title', [])
]
export const webMaxFile = 10 * 1024 * 1024
export const webMaxStorage = 100 * 1024 * 1024
export const webFreeLimit = 5
const uuid = z.string().uuid()
export const webName = z.string().trim().min(1, 'Enter a vault name.').max(100)
export const WebChangeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('rename'), name: webName }),
  z.object({ action: z.literal('remove'), id: uuid }),
  z.object({ action: z.literal('save'), id: uuid.optional(), section: z.string().max(80), values: z.record(z.string().max(20000)), removeFiles: z.array(uuid).max(100) })
])
export type WebChange = z.infer<typeof WebChangeSchema>
export function webFields(section: string, values: Record<string, string>) {
  const definition = webTopics.find(item => item.section === section)
  if (!definition) throw new Error('Choose a record type.')
  const fields: SharedRecord['fields'] = {}
  for (const spec of definition.fields) {
    const value = values[spec.key]?.trim() ?? ''
    const maxLength = spec.type === 'textarea' ? 20000 : spec === definition.fields[0] ? 200 : 500
    if (spec.required && !value) throw new Error(`Enter a value for ${spec.label}.`)
    if (value.length > maxLength) throw new Error(`${spec.label} must be ${maxLength} characters or fewer.`)
    if (value && spec.type === 'email' && !z.string().email().safeParse(value).success) throw new Error('Enter a valid email address.')
    if (value && spec.type === 'date' && !z.string().date().safeParse(value).success) throw new Error(`Check ${spec.label}.`)
    if (spec.key === 'number' && definition.kind === 'accounts' && value && !/^\d{4}$/.test(value)) throw new Error('Enter only the last four digits of the account number.')
    fields[spec.key] = { value, label: spec.label, editable: true, maxLength, required: Boolean(spec.required), sensitive: spec.type === 'sensitive' }
  }
  if (fields.issued?.value && fields.expires?.value && fields.issued.value > fields.expires.value) throw new Error('Expiry cannot be earlier than the issue date.')
  return { section, kind: definition.kind, title: fields[definition.fields[0].key].value, fields }
}
