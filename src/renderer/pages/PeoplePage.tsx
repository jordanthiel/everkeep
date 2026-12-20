import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { ContactFields } from '@renderer/components/people/ContactFields'
import { contactInput, contactProfile, contactToForm, contactTypeFor, emptyContactForm } from '@shared/contactForm'
import { useJourneyStore } from '@renderer/state/journeyStore'
import { TOPIC_CONTENT } from '@shared/sections/topicContent'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Save } from 'lucide-react'
import { RecordPage } from '@renderer/components/records/RecordPage'
import { useRecordEditor } from '@renderer/hooks/useRecordEditor'
import { RecordActions } from '@renderer/components/records/RecordActions'
import { Button } from '@renderer/components/ui/Button'
import { getEverkeepApi, unwrap } from '@renderer/lib/api'
import { useVaultStore } from '@renderer/state/vaultStore'
import { parsePersonIds } from '@shared/people'
import { kindLabelFor, getSectionDefinition } from '@shared/sections/definitions'
import {
  PERSON_RELATIONSHIP_OPTIONS,
  PERSON_ROLE_OPTIONS,
  type Person
} from '@shared/types/person'

const IDENTITY_SHORTCUTS = [
  { kind: 'legal_name', label: 'Legal name' },
  { kind: 'ssn', label: 'Social Security' },
  { kind: 'drivers_license', label: 'License' },
  { kind: 'passport', label: 'Passport' }
] as const

export function PeoplePage() {
  const navigate = useNavigate()
  const location = useLocation()
  const identityId = location.state?.identityId
  const queryClient = useQueryClient()
  const setSaveStatus = useVaultStore((s) => s.setSaveStatus)
  const [form, setForm] = useState(() => emptyContactForm())
  const editor = useRecordEditor(form)
  const openEditor = editor.open
  const [editingId, setEditingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [archive, setArchive] = useState<{ person: Person; description: string } | null>(null)
  const archived = useQuery({ queryKey: ['people', 'archived'], queryFn: () => unwrap(getEverkeepApi().people.archived()) })
  const archiveCheck = useMutation({
    mutationFn: async (person: Person) => {
      const api = getEverkeepApi()
      const [ids, draft, plan, accounts] = await Promise.all([
        unwrap(api.entries.list('identity')), unwrap(api.vault.getPacketDraft()), unwrap(api.vault.getHandoff()), unwrap(api.accounts.list())
      ])
      const links = ids.filter(item => parsePersonIds(item.fields.personId).includes(person.id)).map(item => item.title)
      const financial = accounts.filter(a => a.ownerPersonIds.includes(person.id) || a.beneficiaries.some(b => b.personId === person.id))
      const references = [
        links.length && 'IDs: ' + links.join(', '),
        financial.length && 'Accounts: ' + financial.map(a => a.accountName || a.institution).join(', '),
        draft?.recipientMode === 'contact' && draft.recipientContactId === person.id && 'Packet recipient',
        draft?.selection.people.includes(person.id) && 'Selected packet contact',
        draft?.introduction.helpers.some(h => h.personId === person.id) && 'Packet helper',
        [plan.primaryContactId, plan.alternateContactId].includes(person.id) && 'Default packet helper'
      ].filter(Boolean)
      return { person, description: (references.length ? 'Linked information will need review. ' + references.join(' · ') + '. ' : '') +
        'This hides the contact. You can restore them from Archived contacts. Previously exported files stay unchanged.' }
    },
    onSuccess: setArchive,
    onError: () => editor.setMessage('Unable to check linked records. Please retry before archiving.')
  })
  const changeArchive = useMutation({
    mutationFn: async ({ person, restore }: { person: Person; restore: boolean }) => {
      if (restore) await unwrap(getEverkeepApi().people.restore(person.id))
      else await unwrap(getEverkeepApi().people.archive(person.id))
    },
    onSuccess: async (_, { person, restore }) => {
      await Promise.all(['people', 'dashboard', 'accounts', 'review', 'export-catalog', 'packet-fingerprint'].map(key => queryClient.invalidateQueries({ queryKey: [key] })))
      editor.setMessage(person.fullName + (restore ? ' restored.' : ' archived. Restore them below in Archived contacts.'))
    },
    onError: err => editor.setMessage(err.message)
  })
  const identityDef = getSectionDefinition('identity')

  const peopleQuery = useQuery({
    queryKey: ['people'],
    queryFn: () => unwrap(getEverkeepApi().people.list())
  })

  const identityQuery = useQuery({
    queryKey: ['entries', 'identity'],
    queryFn: () => unwrap(getEverkeepApi().entries.list('identity'))
  })

  useEffect(() => {
    if (!identityId || !peopleQuery.isSuccess || !identityQuery.isSuccess) return
    const target = document.getElementById('contact-id-' + identityId)
    if (!target) return
    requestAnimationFrame(() => {
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'center' })
    })
    navigate(location.pathname, { replace: true, state: null })
  }, [identityId, peopleQuery.isSuccess, identityQuery.isSuccess, location.pathname, navigate])

  function resetForm() {
    setForm(emptyContactForm())
    setEditingId(null)
    setError(null)
  }

  function startEdit(person: Person) {
    setEditingId(person.id)
    const initial = contactToForm(person)
    setForm(initial)
    openEditor(initial)
    setError(null)
  }

  const editingPerson = peopleQuery.data?.find(person => person.id === editingId)
  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = contactInput(form, editingPerson)
      if (editingId) {
        return unwrap(
          getEverkeepApi().people.update({
            id: editingId,
            ...payload,
            lastReviewedAt: new Date().toISOString()
          })
        )
      }
      return unwrap(getEverkeepApi().people.create(payload))
    },
    onMutate: () => {
      setError(null)
      setSaveStatus('saving')
    },
    onSuccess: async (saved) => {
      const vaultId = useVaultStore.getState().session?.metadata.id
      const status = vaultId ? useJourneyStore.getState().vaults[vaultId]?.['people'] : undefined
      if (vaultId && (!status || status === 'reviewed' || status === 'not-applicable')) useJourneyStore.getState().mark(vaultId, 'people', 'in-progress')
      await queryClient.invalidateQueries({ queryKey: ['people'] })
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      await queryClient.invalidateQueries({ queryKey: ['review'] })
      resetForm()
      setSaveStatus('saved')
      editor.saved(saved.id)
      window.setTimeout(() => setSaveStatus('idle'), 1500)
    },
    onError: (err) => {
      setSaveStatus('error')
      setError(err instanceof Error ? err.message : 'Unable to save.')
    }
  })

  return (
    <>
    <RecordPage title="Contacts" description="Keep the people your family can turn to in one place."
      collection={TOPIC_CONTENT.people.collection} noun={'contact'} empty={TOPIC_CONTENT.people.empty}
      count={peopleQuery.data?.length ?? 0} loading={peopleQuery.isPending} failed={peopleQuery.isError} retry={() => void peopleQuery.refetch()}
      editor={editor} saving={saveMutation.isPending}
      onAdd={() => { resetForm(); openEditor(emptyContactForm()) }}
      onCancel={() => { resetForm(); editor.close() }}
      saveAction={form.type && <div>
          <Button
            disabled={!form.fullName.trim() || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            <Save className="h-4 w-4" />
            {saveMutation.isPending ? 'Saving…' : 'Save contact'}
          </Button>
          {error && <p role="alert" className="mt-2 text-sm text-red-800">{error}</p>}
        </div>}
      form={<div className="mb-6 grid max-w-3xl gap-5 rounded-xl border border-warm-200 bg-ivory-50/80 p-5">
        <h2 className="font-display text-2xl text-charcoal-900">{editingId ? 'Edit contact' : 'Add contact'}</h2>
        <ContactFields form={form} setForm={setForm} saved={editingPerson} />
      </div>}
    >



      <div className="space-y-3">
        {(peopleQuery.data ?? []).map((person) => {
          const profile = contactProfile(contactTypeFor(person), person.roles, person.relationship ?? '')
          const ids = (identityQuery.data ?? []).filter(
            (entry) => parsePersonIds(entry.fields.personId)[0] === person.id
          )
          return (
            <article
              key={person.id}
              data-record-id={person.id} tabIndex={-1}
              className="rounded-xl border border-warm-200 bg-ivory-50/80 px-5 py-4 shadow-soft"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <h3 className="font-medium text-charcoal-900">{person.fullName}</h3>
                  {(person.relationship || person.company) && <p className="mt-1 text-sm text-warm-500">
                    {[
                      PERSON_RELATIONSHIP_OPTIONS.find((item) => item.value === person.relationship)
                        ?.label ?? person.relationship,
                      person.company
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>}
                  {(person.phone || person.email) && (
                    <p className="mt-2 text-sm text-warm-500">
                      {[person.phone, person.email].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  {person.address && <p className="mt-1 text-sm text-warm-500">{person.address}</p>}
                  {person.website && <p className="mt-1 break-words text-sm text-warm-500">{person.website}</p>}
                  {person.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-charcoal-800">{person.notes}</p>}
                  {person.roles.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {person.roles.map((role) => (
                        <span
                          key={role}
                          className="rounded-md bg-forest-700/10 px-2 py-1 text-xs font-medium text-forest-700"
                        >
                          {PERSON_ROLE_OPTIONS.find((item) => item.value === role)?.label ?? role}
                        </span>
                      ))}
                    </div>
                  )}
                  <details open={!profile.professional || ids.length > 0} className="mt-4 rounded-lg border border-warm-200 bg-white/60 px-3 py-3">
                    <summary className="cursor-pointer text-xs font-medium uppercase tracking-wide text-warm-500">
                      IDs and documents
                    </summary>
                    {ids.length === 0 ? (
                      <p className="mt-1 text-sm text-warm-500">None yet for this person.</p>
                    ) : (
                      <ul className="mt-2 space-y-1 text-sm text-charcoal-800">
                        {ids.map((entry) => (
                          <li key={entry.id}>
                            <button
                              id={`contact-id-${entry.id}`}
                              type="button"
                              className="text-left text-forest-700 underline-offset-2 hover:underline"
                              onClick={() =>
                                navigate(`/identity?edit=${entry.id}&returnTo=people`)
                              }
                            >
                              {entry.title || kindLabelFor(identityDef, entry.kind)}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {IDENTITY_SHORTCUTS.map((item) => (
                        <Button
                          key={item.kind}
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            navigate(`/identity?personId=${person.id}&kind=${item.kind}&returnTo=people`)
                          }
                        >
                          Add {item.label}
                        </Button>
                      ))}
                    </div>
                  </details>
                </div>
                <RecordActions
                  onEdit={() => startEdit(person)}
                  onArchive={() => { if (!archiveCheck.isPending && !changeArchive.isPending) archiveCheck.mutate(person) }}
                />
              </div>
            </article>
          )
        })}


      </div>
    </RecordPage>
    {!editor.isOpen && Boolean(archived.data?.length) && <details className="mt-5 rounded-xl border border-warm-200 p-4">
      <summary className="cursor-pointer font-medium">Archived contacts ({archived.data?.length})</summary>
      {archived.data?.map(person => <div key={person.id} className="mt-3 flex items-center justify-between gap-3">
        <span>{person.fullName}</span>
        <Button size="sm" variant="secondary" disabled={changeArchive.isPending} onClick={() => changeArchive.mutate({ person, restore: true })}>Restore</Button>
      </div>)}
    </details>}
    {archived.isError && <Button variant="ghost" onClick={() => void archived.refetch()}>Retry loading archived contacts</Button>}
    {archive && <ConfirmDialog open title={'Archive ' + archive.person.fullName + '?'} description={archive.description}
      confirmLabel="Archive contact" cancelLabel="Cancel" onCancel={() => setArchive(null)}
      onConfirm={() => { changeArchive.mutate({ person: archive.person, restore: false }); setArchive(null) }} />}
    </>
  )
}
