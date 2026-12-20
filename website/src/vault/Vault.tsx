import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  ArrowLeft, ArrowRight, BookOpen, Camera, CheckCircle2, ChevronRight, Cloud, Download, FileText,
  FolderOpen, Heart, House, IdCard, Landmark, Laptop, Mail, NotebookPen, Paperclip, Pencil,
  Plus, Receipt, Scale, Search, ShieldCheck, Stethoscope, Trash2, UserRound, Users, X
} from 'lucide-react'
import { SharingControls } from '../../../src/sharing/SharingControls'
import { SensitiveValue } from '../../../src/sharing/SensitiveValue'
import type { SharedRecord, SharedVaultView, SharingAccount } from '../../../src/shared/sharing'
import { SharingRequestError } from '../../../src/shared/sharingTransport'
import { ContactTypeSelect } from '@renderer/components/people/ContactFields'
import { CONTACT_TYPE_GROUPS, contactProfile } from '@shared/contactForm'
import { webTopics, webFields, webMaxFile, type WebTopic, type WebChange } from '../../../supabase/functions/_shared/sharing/webVault'
import { client, explain, request, save } from './api'

const icons = [UserRound, FileText, Landmark, ShieldCheck, Scale, IdCard, Stethoscope, House, BookOpen, Laptop, Receipt, Mail, Heart, NotebookPen]
function Icon({ section }: { section: string }) {
  const index = webTopics.findIndex(topic => topic.section === section)
  const Glyph = icons[index] || FileText
  return <span className={`badge-icon tone${index % 4}`}><Glyph/></span>
}
type View = SharedVaultView
type Panel = { type: 'choose' | 'rename' | 'export' | 'erase' } | { type: 'detail' | 'remove'; record: SharedRecord } | { type: 'edit'; topic: WebTopic; record?: SharedRecord }
const filesize = (bytes: number) => bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / (1024 * 1024)).toFixed(1) + ' MB'
const contactTypes = CONTACT_TYPE_GROUPS.flatMap(group => group.options)

function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = ref.current!
    element.showModal()
    element.querySelector<HTMLElement>('[data-first]')?.focus()
    return () => element.close()
  }, [])
  return <dialog ref={ref} className="modal" aria-labelledby="panel-title" onCancel={event => { event.preventDefault(); close() }}>
    <div className="row modal-title"><h2 id="panel-title">{title}</h2><button type="button" className="icon-btn" onClick={close} aria-label="Close"><X/></button></div>
    <div className="panel-body">{children}</div>
  </dialog>
}

function Values({ record }: { record: SharedRecord }) {
  return <dl className="values">{Object.entries(record.fields).filter(([,field]) => field.value).map(([key, field]) =>
    <div key={key}><dt>{field.label}</dt><dd>{field.sensitive ? <SensitiveValue value={field.value}/> : field.value}</dd></div>
  )}</dl>
}

function Editor({ topic, record, submit, busy, dirty, close, feedback }: {
  topic: WebTopic; record?: SharedRecord; busy: boolean; submit: (change: WebChange, file?: File) => void; dirty: () => void; close: () => void; feedback: ReactNode
}) {
  const [values, setValues] = useState<Record<string,string>>(() => Object.fromEntries(Object.entries(record?.fields ?? {}).map(([key, field]) => [key, field.value])))
  // These older web vaults store a single, free-form relationship or role.
  const contact = topic.kind === 'people'
  const [customContact, setCustomContact] = useState(false)
  const relationship = values.relationship?.trim().toLowerCase()
  const knownContact = contactTypes.find(option => option.label.toLowerCase() === relationship || option.value === relationship)
  const contactType = customContact ? 'other' : knownContact?.value ?? (record || relationship ? 'other' : '')
  const showDetails = !contact || Boolean(contactType)
  const profile = contactProfile(contactType)
  const contactLabels: Record<string, string> = { company: profile.companyLabel, notes: profile.notesLabel }
  if (profile.professional) Object.assign(contactLabels, { phone: 'Office phone', email: 'Work email', address: 'Office address' })
  const fields = contact ? topic.fields.filter(spec => {
    if (spec.key === 'relationship') return contactType === 'other'
    if (record?.fields[spec.key]?.value) return true
    if (spec.key === 'company' || spec.key === 'website') return profile.showCompany
    if (spec.key === 'dateOfBirth') return profile.showBirthDate
    return true
  }) : topic.fields
  // After a conflict, preserve the fields this writer actually changed and carry
  // forward the other writer's changes to fields left untouched in the draft.
  const baseline = useRef(record)
  useLayoutEffect(() => {
    const previous = baseline.current
    if (!record || !previous || record.version === previous.version) return
    baseline.current = record
    setValues(current => {
      const merged = Object.fromEntries(Object.entries(record.fields).map(([key, field]) => [key, field.value]))
      for (const [key, value] of Object.entries(current)) if (value !== (previous.fields[key]?.value ?? '')) merged[key] = value
      return merged
    })
  }, [record])
  const [file, setFile] = useState<File>()
  const [removeFiles, setRemoveFiles] = useState<string[]>([])
  const [error, setError] = useState('')
  const pick = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null)
  const [fileError, setFileError] = useState('')
  function selectFile(event: React.ChangeEvent<HTMLInputElement>) {
    const next = event.target.files?.[0]
    event.target.value = ''
    if (!next) return
    if (!next.size || next.size > webMaxFile) {
      setFileError('Choose a nonempty file up to 10 MB.')
      return
    }
    setFileError('')
    setFile(next)
  }
  function handleSave(event: FormEvent) {
    event.preventDefault()
    if (busy || fileError || !showDetails) return
    setError('')
    const payload = contact ? { ...Object.fromEntries(fields.map(spec => [spec.key, values[spec.key] ?? ''])), relationship: values.relationship ?? '' } : values
    try { webFields(topic.section, payload) } catch (err) { setError(explain(err)); return }
    submit({ action: 'save', id: record?.id, section: topic.section, values: payload, removeFiles }, file)
  }
  return <form onSubmit={handleSave} onChangeCapture={() => { dirty(); setError('') }} autoComplete="off">
    <fieldset disabled={busy}>
      {contact && <ContactTypeSelect id="web-contact-type" value={contactType} editing={Boolean(record)} onChange={type => {
        setCustomContact(type === 'other')
        const label = contactTypes.find(option => option.value === type)?.label
        setValues(current => ({ ...current, relationship: label ?? (knownContact ? '' : current.relationship ?? '') }))
      }} />}
      {showDetails && <>
      {fields.map(({ key, label, required, type }, i) => {
        const props = { required, value: values[key] ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValues({ ...values, [key]: e.target.value }), 'data-first': !contact && i === 0 ? true : undefined }
        return <label key={key}>{contact ? contactLabels[key] ?? label : label}{required && <span className="required"> *</span>}
          {type === 'textarea' ? <textarea {...props} rows={key === 'body' ? 7 : 3} maxLength={20000}/> :
            <input {...props} type={type === 'sensitive' ? 'password' : type || 'text'} autoComplete={type === 'sensitive' ? 'new-password' : 'off'} maxLength={i === 0 ? 200 : 500}/>}
        </label>
      })}
      {record?.attachments.map(item => <div className="row attached" key={item.id}><span>{removeFiles.includes(item.id) ? <s>{item.name}</s> : item.name}</span>
        <button type="button" className="link" onClick={() => { dirty(); setRemoveFiles(ids => ids.includes(item.id) ? ids.filter(id => id !== item.id) : [...ids, item.id]) }}>{removeFiles.includes(item.id) ? 'Undo' : 'Remove'}</button></div>)}
      <div className="upload">
        <input ref={pick} type="file" hidden aria-label="Attach a file" onChange={selectFile}/>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="Camera" onChange={selectFile}/>
        {fileError && <div role="alert" className="problem">{fileError} <button type="button" className="link" onClick={() => setFileError('')}>{file ? 'Keep previous file' : 'Continue without a file'}</button></div>}
        {file && <div className="row attached"><span>{file.name} · {filesize(file.size)}</span><button type="button" className="link" onClick={() => { if (pick.current) pick.current.value = ''; setFile(undefined) }}>Remove</button></div>}
        <div className="file-options"><button type="button" className="link" onClick={() => pick.current?.click()}><Paperclip/>{file ? 'Change file' : 'Attach a file'}</button>
          <button type="button" className="link camera" onClick={() => camera.current?.click()}><Camera/>Take a photo</button></div>
        <small>Up to 10 MB per file. Your device encrypts the file and its name before upload. Anyone you share this record with can download its files.</small>
      </div>
      </>}
    </fieldset>
    {error && <p role="alert" className="problem">{error}</p>}{feedback}
    <div className="actions">{showDetails && <button className="btn primary" disabled={busy || Boolean(error || fileError)}>{busy ? 'Saving…' : record ? 'Save changes' : 'Save record'}</button>}
      <button type="button" className="link" disabled={busy} onClick={close}>Cancel</button></div>
  </form>
}

export function Vault({ initial, account, back }: { initial: View; account: SharingAccount; back: () => void }) {
  const [view, setView] = useState(initial), [panel, setPanel] = useState<Panel | null>(null)
  const [latest, setLatest] = useState<View | null>(null), [dirty, setDirty] = useState(false)
  const [sharing, setSharing] = useState(false), [busy, setBusy] = useState(false)
  const [query, setQuery] = useState(''), [category, setCategory] = useState('')
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [offline, setOffline] = useState(false)
  const [plan, setPlan] = useState(''), [name, setName] = useState(view.name)
  const [conflict, setConflict] = useState(false)
  useEffect(() => {
    void request<{product: string}>('/billing/entitlement').then(result => setPlan(result.product)).catch(() => {})
  }, [])
  useEffect(() => {
    if (!dirty && !busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])
  const refresh = useCallback(async () => {
    const next = await client.get(initial.id)
    if (next.role !== 'owner' || next.origin !== 'web') throw new Error('Access changed. Reopen the vault.')
    return next
  }, [initial.id])
  useEffect(() => {
    if (panel) return
    let active = true
    const poll = async () => {
      if (document.hidden) return
      try {
        const next = await refresh()
        if (active) { setOffline(false); setView(current => next.revision > current.revision ? next : current) }
      } catch { if (active) setOffline(true) }
    }
    const timer = window.setInterval(poll, 20000)
    window.addEventListener('focus', poll)
    window.addEventListener('online', poll)
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', poll); window.removeEventListener('online', poll) }
  }, [refresh, panel])
  function show(next: Panel | null) {
    setPanel(next); setError(''); setNotice(''); setDirty(false); setLatest(null); setConflict(false)
    if (next?.type === 'rename') setName(view.name)
    if (next?.type === 'erase') setName('')
  }
  function close() {
    if (busy || (dirty && !window.confirm('Discard your unsaved changes?'))) return
    if (latest) setView(latest)
    show(null)
  }
  async function commit(change: WebChange, file?: File) {
    if (busy || conflict) return
    setBusy(true); setError('')
    try {
      const next = await save(view, change, file)
      setView(next); setOffline(false); show(null); setQuery(''); setCategory('')
      setNotice(change.action === 'rename' ? 'Vault renamed.' : change.action === 'remove' ? 'Record deleted.' : file ? 'Record and file saved.' : 'Record saved.')
    } catch (err) {
      setError(explain(err))
      if (err instanceof SharingRequestError && err.status === 409) {
        try { setLatest(await refresh()); setConflict(true) } catch { setError('Couldn’t load the latest vault. Reconnect and try saving again.') }
      }
    } finally { setBusy(false) }
  }
  async function task(work: () => Promise<void>, done?: string) {
    setBusy(true); setError('')
    try { await work(); if (done) { show(null); setNotice(done) } }
    catch (err) { setError(explain(err)) } finally { setBusy(false) }
  }
  const original = panel && 'record' in panel ? panel.record : null
  const changed = latest?.records.find(record => record.id === original?.id)
  const feedback = <>
    {error && <p role="alert" className="problem">{error}</p>}
    {latest && <div className="review"><h3>Latest saved version</h3>
      {original ? changed ? <><p>{panel?.type === 'remove' ? 'Close this window and review the updated record before deleting.' : 'Your edits will replace the fields you changed. Other fields will use the latest saved values.'}</p><Values record={changed}/>{changed.attachments.map(item => <p key={item.id}>{item.name}</p>)}</> : <p>This record was deleted. Close the form to return to your vault.</p> :
        <p>{latest.name} · {latest.records.length} records. Last update {new Date(latest.updatedAt).toLocaleString()}.</p>}
      {panel?.type !== 'remove' && (!original || changed) && <button type="button" className="btn" onClick={() => {
        if (changed && panel?.type === 'edit') setPanel({ ...panel, record: changed })
        setView(latest); setLatest(null); setConflict(false); setError('')
      }}>Keep my edits and review again</button>}
    </div>}
  </>
  const files = view.records.flatMap(record => record.attachments)
  const visible = view.records.filter(record => (!category || record.section === category) && [record.title, record.section, ...record.attachments.map(file => file.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase())).sort((a,b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
  const edit = (record: SharedRecord) => show({type:'edit', topic: webTopics.find(topic => topic.section === record.section)!, record})
  const topics = (items: WebTopic[]) => <div className="topics">{items.map(topic =>
    <button key={topic.section} className="item" onClick={() => show({type:'edit', topic})}>
      <Icon section={topic.section}/><span><strong>{topic.label}</strong><small>{topic.hint}</small></span><ChevronRight/>
    </button>)}</div>
  const title = !panel ? '' : panel.type === 'edit' ? (panel.record ? 'Edit ' : 'Add ') + panel.topic.label.toLowerCase()
    : panel.type === 'detail' ? panel.record.title : panel.type === 'choose' ? 'What would you like to add?'
    : panel.type === 'erase' ? 'Delete web vault?' : panel.type === 'rename' ? 'Rename vault' : panel.type === 'remove' ? 'Delete this record?' : 'Download a personal copy'
  return <main className="wrap vault">
    <button className="link crumb" onClick={back}><ArrowLeft/>My vaults</button>
    <div className="row page-heading"><div><div className="eyebrow"><Cloud/> Web vault</div><h1>{view.name}</h1></div>
      {!sharing && <button className="btn primary" onClick={() => show({type:'choose'})}><Plus/>Add record</button>}
    </div>
    <nav className="tabs" aria-label="Vault">
      <button aria-current={!sharing ? 'page' : undefined} onClick={() => setSharing(false)}><FolderOpen/>Records</button>
      <button aria-current={sharing ? 'page' : undefined} onClick={() => { setSharing(true); setNotice('') }}><Users/>Sharing</button>
    </nav>
    {offline && <p className="problem" role="alert">We couldn’t refresh this vault. You’re seeing the last saved copy. Reconnect to check for changes.</p>}
    {notice && <p className="notice" role="status"><CheckCircle2/>{notice}</p>}
    {sharing ? <div className="ek-sharing"><SharingControls client={client} id={view.id} snapshot={view} owner={account.email} url={location.origin + '/share'}/></div> :
      <div className="workspace"><section>
        {view.records.length === 0 ? <div className="surface start">
          <h2>Start with one thing</h2><p>Choose a place to begin. You can come back to fill in the rest.</p>
          {topics(webTopics.slice(0,4))}
          <button className="link" onClick={() => show({type:'choose'})}>See all record types <ArrowRight/></button>
        </div> : <>
          <div className="filters"><label><Search/><input type="search" placeholder="Search records and files" aria-label="Search records and files" value={query} onChange={e => setQuery(e.target.value)}/></label>
            <select aria-label="Filter by category" value={category} onChange={e => setCategory(e.target.value)}><option value="">All categories</option>{[...new Set(view.records.map(record => record.section))].sort().map(section => <option key={section}>{section}</option>)}</select></div>
          <div className="surface list">{visible.map(record =>
            <button className="item" key={record.id} onClick={() => show({type:'detail', record})}>
              <Icon section={record.section}/><span><strong>{record.title}</strong><small>{record.section}{record.attachments.length > 0 && <> · <Paperclip/>{record.attachments.length}</>}</small></span><ChevronRight/>
            </button>)}
            {!visible.length && <div className="zero"><p>No matching records.</p><button className="link" onClick={() => { setQuery(''); setCategory('') }}>Clear filters</button></div>}
          </div>
        </>}
      </section>
      <aside><h3>Vault details</h3>
        <p>{view.records.length} {view.records.length === 1 ? 'record' : 'records'} · {files.length} {files.length === 1 ? 'file' : 'files'}</p>
        <p className="fine">{plan === 'free' ? 'Free vault · 5 records and 5 files. ' : ''}{(files.reduce((sum,item) => sum + item.size,0)/1048576).toFixed(1)} of 100 MB used.</p>
        <hr/><button className="link" onClick={() => show({type:'rename'})}><Pencil/>Rename vault</button>
        <button className="link" onClick={() => show({type:'export'})}><Download/>Download a copy</button>
        <button className="link danger" onClick={() => show({type:'erase'})}><Trash2/>Delete vault</button>
        <hr/><small>Records and files are stored encrypted online. Review Sharing to see who can access them.</small>
      </aside></div>}
    {panel && <Dialog key={panel.type} title={title} close={close}>
      {panel.type === 'choose' && topics(webTopics)}
      {panel.type === 'edit' && <Editor topic={panel.topic} record={panel.record} submit={commit} busy={busy || conflict} dirty={() => setDirty(true)} close={close} feedback={feedback}/>}
      {panel.type === 'detail' && <>
        <div className="eyebrow">{panel.record.section}</div>
        <Values record={panel.record}/>
        {panel.record.attachments.map(file => <button type="button" className="link file" key={file.id} disabled={busy} onClick={() => task(() => client.attachment(view.id, panel.record.id, file.id))}><Download/>{file.name} · {filesize(file.size)}</button>)}
        {feedback}
        <div className="actions"><button className="btn primary" disabled={busy} onClick={() => edit(panel.record)}><Pencil/>Edit record</button>
        <button className="link danger" disabled={busy} onClick={() => show({ type: 'remove', record: panel.record })}><Trash2/>Delete</button></div>
      </>}
      {panel.type === 'remove' && <><p>Delete <strong>{panel.record.title}</strong> and its attached files for everyone with access? This cannot be undone. Copies already downloaded will remain.</p>
        {feedback}<div className="actions"><button data-first className="btn" disabled={busy} onClick={close}>Cancel</button><button className="btn delete" disabled={busy || conflict} onClick={() => commit({ action:'remove', id:panel.record.id })}>Delete record</button></div></>}
      {panel.type === 'rename' && <form onSubmit={e => { e.preventDefault(); void commit({ action:'rename', name }) }}>
        <label>Vault name<input data-first required value={name} disabled={busy} maxLength={100} onChange={e => { setDirty(true); setName(e.target.value) }}/></label>
        {feedback}<div className="actions"><button className="btn primary" disabled={busy || !name.trim() || conflict}>Save name</button><button className="link" type="button" disabled={busy} onClick={close}>Cancel</button></div></form>}
      {panel.type === 'erase' && <form onSubmit={event => {
        event.preventDefault()
        if (name !== view.name || busy) return
        void task(async () => {
          await request(`/vaults/${view.id}/delete-web-vault`, 'POST', { name, baseRevision: view.revision })
          back()
        })
      }}>
        <p>This permanently removes the vault, its {view.records.length} records, all attached files and everyone’s access. Copies people already downloaded will remain.</p>
        <label>Type <strong>{view.name}</strong> to confirm<input required value={name} autoComplete="off" disabled={busy} onChange={event => setName(event.target.value)}/></label>
        {feedback}<div className="actions"><button className="btn" data-first type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="btn delete" disabled={busy || name !== view.name}>{busy ? 'Deleting…' : 'Permanently delete vault'}</button></div></form>}
      {panel.type === 'export' && <><p>This ZIP contains an offline HTML copy of all {view.records.length} records and {files.length} attachments, including sensitive fields. Open index.html after extracting it.</p>
        <p className="problem">This copy is unencrypted. Store it somewhere private. It won’t update when your vault changes.</p>
        {feedback}<div className="actions"><button className="btn primary" disabled={busy} onClick={() => task(async () => (await import('./export')).exportVault(view), 'Your personal copy is ready. Check your downloads.')}><Download/>{busy ? 'Preparing…' : 'Download ZIP'}</button><button className="link" disabled={busy} onClick={close}>Cancel</button></div></>}
    </Dialog>}
  </main>
}
