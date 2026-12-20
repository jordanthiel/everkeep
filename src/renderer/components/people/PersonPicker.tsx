import { ContactFields } from './ContactFields'
import { contactInput, emptyContactForm } from '@shared/contactForm'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Plus, X } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/Input'
import { getEverkeepApi, unwrap } from '@renderer/lib/api'
import { useVaultStore } from '@renderer/state/vaultStore'
import { formatPersonIds, parsePersonIds } from '@shared/people'
import { PERSON_ROLE_OPTIONS, type Person } from '@shared/types/person'

export function PersonPicker({
  id,
  people,
  value,
  onChange,
  multi = false,
  placeholder = 'Type a name…'
}: {
  id?: string
  people: Person[]
  value: string
  onChange: (next: string) => void
  multi?: boolean
  placeholder?: string
}) {
  const queryClient = useQueryClient()
  const setSaveStatus = useVaultStore((s) => s.setSaveStatus)
  const dialog = useRef<HTMLDialogElement>(null)
  const pickerId = useId()
  const prefix = (id ?? pickerId) + 'New'
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState(() => emptyContactForm())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!creating) return
    dialog.current?.showModal()
    dialog.current?.querySelector('select')?.focus()
  }, [creating])

  const selectedIds = parsePersonIds(value)
  const selectedPeople = selectedIds
    .map((personId) => people.find((person) => person.id === personId))
    .filter((person): person is Person => Boolean(person))

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return people
      .filter((person) => !selectedIds.includes(person.id))
      .filter((person) => !needle || person.fullName.toLowerCase().includes(needle))
      .slice(0, 8)
  }, [people, query, selectedIds])

  const canAdd =
    query.trim().length > 0 &&
    !people.some((person) => person.fullName.toLowerCase() === query.trim().toLowerCase())

  function selectPerson(person: Person) {
    const nextIds = multi ? [...selectedIds, person.id] : [person.id]
    onChange(formatPersonIds(nextIds))
    setQuery('')
    setOpen(false)
  }

  function removePerson(personId: string) {
    onChange(formatPersonIds(selectedIds.filter((id) => id !== personId)))
  }

  function startCreate(name: string) {
    setDraft(emptyContactForm(name.trim()))
    setError(null)
    setCreating(true)
    setOpen(false)
  }

  async function saveNewPerson() {
    if (saving) return
    setError(null)
    setSaving(true)
    setSaveStatus('saving')
    try {
      const created = await unwrap(getEverkeepApi().people.create(contactInput(draft)))
      await queryClient.invalidateQueries({ queryKey: ['people'] })
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      const nextIds = multi ? [...selectedIds, created.id] : [created.id]
      onChange(formatPersonIds(nextIds))
      setCreating(false)
      setQuery('')
      setSaveStatus('saved')
      window.setTimeout(() => setSaveStatus('idle'), 1500)
    } catch (err) {
      setSaveStatus('error')
      setError(err instanceof Error ? err.message : 'Unable to save this contact.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="relative">
      {selectedPeople.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2">
          {selectedPeople.map((person) => (
            <span
              key={person.id}
              className="inline-flex items-center gap-1 rounded-md bg-forest-700/10 px-2 py-1 text-xs font-medium text-forest-700"
            >
              {person.fullName}
              <button
                type="button"
                className="text-forest-700/70 hover:text-forest-700"
                onClick={() => removePerson(person.id)}
                aria-label={`Remove ${person.fullName}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <Input
        id={id}
        value={query}
        placeholder={selectedPeople.length && !multi ? selectedPeople[0].fullName : placeholder}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          window.setTimeout(() => setOpen(false), 150)
        }}
        autoComplete="off"
      />
      {open && (matches.length > 0 || canAdd) && (
        <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-md border border-warm-200 bg-ivory-50 shadow-soft">
          {matches.map((person) => (
            <button
              key={person.id}
              type="button"
              className="flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-warm-100"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => selectPerson(person)}
            >
              <span className="text-charcoal-900">{person.fullName}</span>
              {person.roles.length > 0 && (
                <span className="text-xs text-warm-400">
                  {person.roles
                    .slice(0, 3)
                    .map(
                      (role) => PERSON_ROLE_OPTIONS.find((item) => item.value === role)?.label ?? role
                    )
                    .join(' · ')}
                </span>
              )}
            </button>
          ))}
          {canAdd && (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-t border-warm-200 px-3 py-2 text-left text-sm text-forest-700 hover:bg-forest-700/5"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => startCreate(query)}
            >
              <Plus className="h-3.5 w-3.5" />
              Add “{query.trim()}” as a contact
            </button>
          )}
        </div>
      )}

      {creating && <dialog ref={dialog} aria-labelledby={prefix + 'Heading'}
        onCancel={event => { event.preventDefault(); if (!saving) setCreating(false) }}
        className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl border border-warm-200 bg-ivory-50 p-5 shadow-soft backdrop:bg-charcoal-900/30">
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 id={prefix + 'Heading'} className="font-display text-xl">New contact</h2>
          <button type="button" disabled={saving} onClick={() => setCreating(false)} aria-label="Close" className="rounded-md p-1 hover:bg-warm-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        <fieldset disabled={saving} className="grid gap-4">
          <ContactFields prefix={prefix} form={draft} setForm={setDraft} />
          {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setCreating(false)}>Cancel</Button>
            {draft.type && <Button type="button" size="sm" disabled={saving || !draft.fullName.trim()} onClick={() => void saveNewPerson()}>
              {saving ? 'Saving…' : 'Save contact'}
            </Button>}
          </div>
        </fieldset>
      </dialog>}
    </div>
  )
}
