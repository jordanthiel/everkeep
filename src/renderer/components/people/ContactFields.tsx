import type { Dispatch, SetStateAction } from 'react'
import { CONTACT_TYPE_GROUPS, contactProfile, type ContactForm } from '@shared/contactForm'
import { PERSON_RELATIONSHIP_OPTIONS, PERSON_ROLE_OPTIONS, type Person } from '@shared/types/person'
import { CustomSelect } from '../ui/CustomSelect'
import { Input } from '../ui/Input'
import { Label } from '../ui/Label'
import { CustomRole } from './CustomRole'

export function ContactTypeSelect({ id, value, onChange, editing = false }: {
  id: string; value: string; onChange: (type: string) => void; editing?: boolean
}) {
  return <div>
    <Label htmlFor={id}>{editing ? 'Contact type' : 'Who are you adding?'}</Label>
    <select id={id} data-first value={value} onChange={event => onChange(event.target.value)} required
      className="h-10 w-full rounded-md border border-warm-300 bg-ivory-50 px-3 text-sm">
      <option value="" disabled>Choose a contact type</option>
      {CONTACT_TYPE_GROUPS.map(group => <optgroup key={group.label} label={group.label}>
        {group.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </optgroup>)}
      <option value="other">Someone else</option>
    </select>
  </div>
}

export function ContactFields({ form, setForm, prefix = 'person', saved }: {
  form: ContactForm; setForm: Dispatch<SetStateAction<ContactForm>>; prefix?: string; saved?: Person
}) {
  const change = (patch: Partial<ContactForm>) => setForm(current => ({ ...current, ...patch }))
  const profile = contactProfile(form.type, form.roles, form.relationship)
  const input = (key: 'fullName' | 'phone' | 'email' | 'company' | 'website' | 'dateOfBirth' | 'address',
    suffix: string, label: string, maxLength: number, type = 'text') => <div>
    <Label htmlFor={prefix + suffix}>{label}</Label>
    <Input id={prefix + suffix} type={type} maxLength={maxLength} required={key === 'fullName'}
      value={form[key]} onChange={event => change({ [key]: event.target.value })} />
  </div>
  const relationship = <div>
    <Label htmlFor={prefix + 'Relationship'}>Relationship to you (optional)</Label>
    <CustomSelect id={prefix + 'Relationship'} value={form.relationship} options={PERSON_RELATIONSHIP_OPTIONS}
      onChange={value => change({ relationship: value })} />
  </div>
  return <>
    <ContactTypeSelect id={prefix + 'Type'} value={form.type} onChange={type => change({ type })} editing={Boolean(saved)} />
    {form.type && <>
      <div className="grid gap-4 sm:grid-cols-2">
        {input('fullName', 'Name', 'Full name', 200)}
        {form.type === 'other' && relationship}
        {(profile.showCompany || saved?.company) && input('company', 'Company', profile.companyLabel, 200)}
        {(profile.showBirthDate || saved?.dateOfBirth) && input('dateOfBirth', 'Dob', 'Date of birth (optional)', 32, 'date')}
        {input('phone', 'Phone', profile.professional ? 'Office phone' : 'Phone', 50, 'tel')}
        {input('email', 'Email', profile.professional ? 'Work email' : 'Email', 200, 'email')}
        {input('address', 'Address', profile.professional ? 'Office address' : 'Mailing address', 500)}
        {(profile.showCompany || saved?.website) && input('website', 'Website', 'Website', 300, 'url')}
      </div>
      <div>
        <Label htmlFor={prefix + 'Notes'}>{profile.notesLabel}</Label>
        <textarea id={prefix + 'Notes'} rows={3} maxLength={10000} value={form.notes}
          onChange={event => change({ notes: event.target.value })}
          className="w-full rounded-md border border-warm-300 bg-ivory-50 px-3 py-2 text-sm" />
      </div>
      <details className="rounded-lg border border-warm-200 px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium">
          {profile.relationshipIsType || form.type === 'other' ? 'Additional roles' : 'Additional roles and relationship'}
          {form.roles.length > 0 && ' (' + form.roles.length + ')'}
        </summary>
        {!profile.relationshipIsType && form.type !== 'other' && <div className="mt-3">{relationship}</div>}
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Additional roles">
          {PERSON_ROLE_OPTIONS.filter(role => role.value !== form.type || form.type === 'other').map(role => {
            const selected = form.roles.includes(role.value)
            return <button key={role.value} type="button" aria-pressed={selected} onClick={() =>
              change({ roles: selected ? form.roles.filter(value => value !== role.value) : [...form.roles, role.value] })}
              className={selected ? 'rounded-md bg-forest-700 px-2.5 py-1 text-xs text-ivory-50' : 'rounded-md border border-warm-300 bg-white px-2.5 py-1 text-xs text-charcoal-800'}>
              {role.label}
            </button>
          })}
        </div>
        <CustomRole roles={form.roles} onChange={roles => change({ roles })} />
      </details>
    </>}
  </>
}
