import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookOpen, ChevronRight, FileText, FolderClosed, FolderOpen,
  Landmark, LayoutGrid, ListChecks, Mail, Paperclip, Search, UsersRound, type LucideIcon
} from 'lucide-react'
import type { SharedRecord, SharedVaultView } from '../shared/sharing'
import { findRecipientRecords, isLetter, letterExcerpt, presentationFields, recipientContent, recordValue } from '../shared/recipient'
import { SensitiveValue } from './SensitiveValue'

type IndexPage = 'home' | 'library'
type Page = { type: IndexPage } | { type: 'record'; id: string; from: IndexPage; field?: string }

function recordIcon(record: SharedRecord) {
  if (isLetter(record)) return Mail
  if (record.kind === 'people') return UsersRound
  if (record.kind === 'accounts') return Landmark
  if (record.kind === 'handoff') return ListChecks
  return FileText
}

function recordSections(records: SharedRecord[]) {
  const groups = new Map<string, { name: string; count: number; icon: LucideIcon }>()
  for (const record of records) {
    const group = groups.get(record.section)
    if (group) group.count++
    else groups.set(record.section, { name: record.section, count: 1, icon: recordIcon(record) })
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name))
}

function RecordLink({ icon: Icon, title, detail, onClick }: { icon: LucideIcon; title: string; detail?: string; onClick: () => void }) {
  return <button type="button" className="ek-record-link" onClick={onClick}>
    <span className="ek-record-icon"><Icon size={19} aria-hidden="true" /></span>
    <span className="ek-link-copy"><strong>{title}</strong>{detail && <small>{detail}</small>}</span>
    <ChevronRight className="ek-link-arrow" size={16} aria-hidden="true" />
  </button>
}

function letterRecipient(record: SharedRecord) {
  return recordValue(record, 'recipient') || recordValue(record, 'to')
}

function WelcomeMessage({ message }: { message: string }) {
  const [expanded, setExpanded] = useState(false)
  const excerpt = letterExcerpt(message)
  return <>
    <p className="ek-prose">{expanded ? message : excerpt}</p>
    {excerpt !== message && <button className="ek-read-welcome" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Show less' : 'Read full welcome'}
    </button>}
  </>
}

export function RecipientVault({ view, busy = false, onEdit, onAttachment, active = true }: {
  view: SharedVaultView; busy?: boolean; active?: boolean; onEdit?: (record: SharedRecord) => void
  onAttachment?: (record: SharedRecord, attachmentId: string) => void
}) {
  const [page, setPage] = useState<Page>({ type: 'home' })
  const [section, setSection] = useState(''), [query, setQuery] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const { instructions, letters, featured, helpers } = recipientContent(view.records)
  const current = page.type === 'record' ? view.records.find(record => record.id === page.id) : undefined
  const welcome = recordValue(instructions, 'welcomeMessage'), signature = recordValue(instructions, 'welcomeSignature')
  const care = recordValue(instructions, 'careInstructions')
  const instructionLinks = ['incapacityInstructions', 'deathInstructions'].filter(key => recordValue(instructions, key).trim())
  const moreLetters = letters.filter(letter => letter.id !== featured?.id)
  const hasPersonalContent = Boolean(letters.length || care.trim() || instructionLinks.length || helpers.length)
  const accessKey = JSON.stringify([view.role, view.scope, view.records.map(record => record.id).sort()])
  const sections = recordSections(view.records)
  const results = page.type === 'library' ? findRecipientRecords(view.records, section, query) : []
  useEffect(() => { if (page.type === 'record' && !current) setPage({ type: 'home' }) }, [page, current])
  useEffect(() => { if (active) heading.current?.focus() }, [page, active])
  useEffect(() => { if (section && !view.records.some(record => record.section === section)) setSection('') }, [section, view.records])

  function open(record: SharedRecord, field?: string) {
    setPage({ type: 'record', id: record.id, field, from: page.type === 'record' ? page.from : page.type })
  }
  function browse(name = '') {
    setSection(name)
    setQuery('')
    setPage({ type: 'library' })
  }
  function attachments(record: SharedRecord) {
    return record.attachments.length > 0 && <section className="ek-letter-attachments">
      <h3>Included with this {isLetter(record) ? 'letter' : 'record'}</h3>
      {record.attachments.map(file => <p key={file.id}><button disabled={busy || !onAttachment} onClick={() => onAttachment?.(record, file.id)}>
        <Paperclip size={16} aria-hidden="true" />Save attachment: {file.name}
      </button></p>)}
      {!onAttachment && <p className="ek-muted">Attachments can be downloaded when the recipient opens the shared vault.</p>}
    </section>
  }
  function fields(record: SharedRecord, only?: string) {
    return <dl>{Object.entries(record.fields).filter(([key, field]) => field.value && key !== '_title' && !presentationFields.has(key) && (!only || key === only)).map(([key, field]) =>
      <div key={key} className="ek-field"><dt>{field.label}</dt><dd>{field.sensitive
        ? <SensitiveValue key={`${accessKey}:${record.id}:${key}:${field.value}`} value={field.value} />
        : field.options?.find(option => option.value === field.value)?.label ?? field.value}</dd></div>
    )}</dl>
  }
  return <div className="ek-recipient">
    <nav className="ek-recipient-nav" aria-label="Shared vault navigation">
      <button aria-current={page.type === 'home' ? 'page' : undefined} onClick={() => setPage({ type: 'home' })}><BookOpen size={17} aria-hidden="true" />Welcome</button>
      <button aria-current={page.type === 'library' ? 'page' : undefined} onClick={() => browse()}><LayoutGrid size={16} aria-hidden="true" />All information</button>
    </nav>
    {page.type === 'home' && <>
      <header className="ek-welcome">
        <div className="ek-welcome-copy">
          <p className="ek-cover-meta"><FolderClosed size={16} aria-hidden="true" />Shared vault<span className="ek-access-mode">{view.role === 'viewer' ? 'View only' : view.role === 'owner' ? 'Owner' : 'Can edit'}</span></p>
          <h1 ref={heading} tabIndex={-1}>{view.name}</h1>
          {welcome.trim() ? <WelcomeMessage message={welcome} /> : view.records.length > 0 && <p className="ek-welcome-note">{view.records.length} {view.records.length === 1 ? 'record' : 'records'} shared in this vault.</p>}
          {signature.trim() && <p className="ek-signature">{signature}</p>}
        </div>
      </header>
      <div className={`ek-home-layout${hasPersonalContent ? ' ek-with-personal' : ''}`}>
        {hasPersonalContent && <div className="ek-personal-content">
          {featured && <section className="ek-featured-letter">
            <p className="ek-eyebrow"><Mail size={17} aria-hidden="true" />Opening letter</p>
            <h2>{featured.title}</h2>
            {letterRecipient(featured) && <p className="ek-muted">For {letterRecipient(featured)}</p>}
            <p className="ek-prose ek-excerpt">{letterExcerpt(recordValue(featured, 'body'))}</p>
            <button className="primary" onClick={() => open(featured)}>Read the letter<ArrowRight size={17} aria-hidden="true" /></button>
          </section>}
          {moreLetters.length > 0 && <section className="ek-home-section">
            <h2>{featured ? 'More letters & messages' : 'Letters & messages'}</h2>
            <div className="ek-record-grid">{moreLetters.map(letter => <RecordLink key={letter.id} icon={Mail} title={letter.title}
              detail={letterRecipient(letter) ? `For ${letterRecipient(letter)}` : undefined} onClick={() => open(letter)} />)}</div>
          </section>}
          {instructions && (care.trim() || instructionLinks.length > 0) && <section className="ek-home-section">
            <h2>Where to begin</h2>
            {care.trim() && <p className="ek-prose">{care}</p>}
            <div className="ek-row">{instructionLinks.map(key => <button key={key} onClick={() => open(instructions, key)}>
              {key === 'incapacityInstructions' ? 'If I cannot help' : 'After my death'}
            </button>)}</div>
          </section>}
          {helpers.length > 0 && <section className="ek-home-section"><h2>People who can help</h2>
            <div className="ek-record-grid">{helpers.map(({ key, name, contact }) => <div className="ek-helper" key={key}>
              <h3>{name}</h3>{contact && <>{['phone', 'email'].map(key => {
                const field = contact.fields[key]
                return field?.value && <p key={key}>{field.sensitive ? <SensitiveValue key={`${accessKey}:${contact.id}:${key}:${field.value}`} value={field.value} /> : field.value}</p>
              })}<button onClick={() => open(contact)}>View contact</button></>}
            </div>)}</div>
          </section>}
        </div>}
        {sections.length > 0 ? <section className="ek-directory">
          <h2>Explore the vault</h2>
          <div className="ek-record-grid">{sections.map(({ name, count, icon }) => <RecordLink key={name} icon={icon} title={name}
            detail={`${count} ${count === 1 ? 'item' : 'items'}`} onClick={() => browse(name)} />)}</div>
        </section> : <div className="ek-empty"><FolderOpen size={26} aria-hidden="true" />
          <p>{view.storage === 'file' ? 'Choose the access-controlled file supplied by the owner to open its contents.' : 'No information is currently shared with you. Ask the owner to update your access.'}</p>
        </div>}
      </div>
    </>}
    {page.type === 'library' && <section className="ek-library">
      <header><p className="ek-eyebrow">{view.name}</p><h1 ref={heading} tabIndex={-1}>All information</h1></header>
      <div className="ek-library-filters">
        <label><span>Search by title</span><span className="ek-search"><Search size={17} aria-hidden="true" /><input type="search" placeholder="Search records" value={query} onChange={event => setQuery(event.target.value)} /></span></label>
        <label><span>Section</span><select value={section} onChange={event => setSection(event.target.value)}><option value="">All sections</option>{sections.map(({ name }) => <option key={name}>{name}</option>)}</select></label>
      </div>
      {results.length ? <div className="ek-record-grid">{results.map(record => <RecordLink key={record.id} icon={recordIcon(record)} title={record.title} detail={record.section} onClick={() => open(record)} />)}</div>
        : <p className="ek-empty" role="status">No information matches this search.</p>}
    </section>}
    {page.type === 'record' && current && <article className={isLetter(current) ? 'ek-letter-reader' : 'ek-record-detail'} key={current.id}>
      <button className="ek-reader-back" onClick={() => setPage({ type: page.from })}><ArrowLeft size={16} aria-hidden="true" />{page.from === 'library' ? 'Back to results' : 'Back to welcome'}</button>
      <p className="ek-eyebrow">{current.section}</p><h1 ref={heading} tabIndex={-1}>{page.field ? current.fields[page.field]?.label : current.title}</h1>
      {isLetter(current) ? <>
        {letterRecipient(current) && <p className="ek-letter-meta">For {letterRecipient(current)}</p>}
        {recordValue(current, 'date') && <p className="ek-muted">{recordValue(current, 'date')}</p>}
        <div className="ek-prose ek-letter-body">{recordValue(current, 'body') || 'This letter has no written message.'}</div>
      </> : <>{fields(current, page.field)}{page.field && <button onClick={() => open(current)}>View all instructions</button>}</>}
      {attachments(current)}
      {current.updatedBy && <p className="ek-muted">Updated by {current.updatedBy}{view.storage === 'file' ? ' (file copy; attribution is not independently verified)' : ''}{current.updatedAt ? ` · ${new Date(current.updatedAt).toLocaleString()}` : ''}</p>}
      {onEdit && view.role !== 'viewer' && <button className="ek-edit-record" disabled={busy} onClick={() => onEdit(current)}>Edit record</button>}
    </article>}
  </div>
}
