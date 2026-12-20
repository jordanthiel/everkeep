import { useCallback, useEffect, useRef, useState } from 'react'
import { RecipientVault } from './RecipientVault'
import { invitationText, visibleRecords, type ShareScope, type SharedMembership, type SharedSnapshot, type SharingClient, type ShareInvitation } from '../shared/sharing'
import { message } from './SharingAccount'
export function SharingControls({ client, id, snapshot, owner, url, allowPassword = false, storage = 'hosted' }: { client: SharingClient; id: string; snapshot: SharedSnapshot; owner: string; url: string; allowPassword?: boolean; storage?: 'file' | 'hosted' }) {
  const [email, setEmail] = useState(''), [all, setAll] = useState(false), [selected, setSelected] = useState<string[]>([]), [canEdit, setCanEdit] = useState(false)
  const [instructions, setInstructions] = useState(''), [includePassword, setIncludePassword] = useState(false), [password, setPassword] = useState(''), [preview, setPreview] = useState<ShareInvitation | null>(null)
  const [members, setMembers] = useState<SharedMembership[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), [success, setSuccess] = useState('')
  const [recipientPreview, setRecipientPreview] = useState<{ email: string; scope: ShareScope } | null>(null)
  useEffect(() => { setRecipientPreview(null) }, [email, all, selected])
  const request = useRef({ sequence: 0 })
  const refresh = useCallback(async () => {
    const sequence = ++request.current.sequence
    const next = await client.members(id)
    if (sequence === request.current.sequence) setMembers(next)
  }, [client, id])
  useEffect(() => {
    const pending = request.current
    const update = () => { void refresh().catch(() => {}) }
    void refresh().catch(error => setError(message(error)))
    const timer = window.setInterval(update, 15000)
    window.addEventListener('focus', update)
    return () => {
      pending.sequence++
      window.clearInterval(timer)
      window.removeEventListener('focus', update)
    }
  }, [refresh])
  const people = snapshot.records.filter(record => record.kind === 'people' && record.fields.email?.value)
  const [contactId, setContactId] = useState('')
  const contact = people.find(person => person.id === contactId && person.fields.email.value === email)
  const available = new Set(snapshot.records.map(record => record.id))
  const selectedIds = selected.filter(recordId => available.has(recordId))
  const scope: ShareScope = all ? { type: 'all' } : { type: 'selected', recordIds: selectedIds }
  const address = email.trim().toLowerCase()
  const reviewed = preview ? visibleRecords(snapshot, preview.scope) : []
  const missing = preview?.scope.type === 'selected' && reviewed.length !== preview.scope.recordIds.length
  async function changeMember(member: SharedMembership, action: 'revoke' | 'edit' | 'approve') {
    if (action === 'revoke' && !window.confirm(`Remove ${member.email}'s future access? Information already viewed or downloaded cannot be taken back.`)) return
    setBusy(true); setError('')
    try { if (action === 'revoke') await client.revoke(id, member.email); else await client.grant(id, { email: member.email, scope: member.scope, canEdit: action === 'approve' ? member.canEdit : !member.canEdit }); await refresh() } catch (error) { setError(message(error)) } finally { setBusy(false) }
  }
  return <>
    {recipientPreview && <section className="ek-recipient-preview" aria-label="Recipient preview"><div className="ek-preview-label"><div className="ek-row ek-between"><h2>Preview for {recipientPreview.email || 'this recipient'}</h2><button onClick={() => setRecipientPreview(null)}>Close recipient preview</button></div><p>{snapshot.origin === 'web' ? 'This is what the recipient can see with the selected access.' : 'This shows saved local content with the selected access. Recipients see the last synchronized version or the file they receive.'}</p></div><RecipientVault key={JSON.stringify(recipientPreview)} view={{ ...snapshot, records: visibleRecords(snapshot, recipientPreview.scope), id, role: 'viewer', scope: recipientPreview.scope, revision: 1, updatedAt: '', storage }} /></section>}

    <section id="invite-recipient" tabIndex={-1} className="ek-card"><h2>Who would you like to share with?</h2>
      {error && <p className="ek-error" role="alert">{error}</p>}{success && <p className="ek-success" role="status">{success}</p>}
      {preview ? <><h3>Review the invitation to {preview.email}</h3>
        <p><strong>{preview.canEdit ? 'Can edit' : 'View only'} · {reviewed.length} {reviewed.length === 1 ? 'record' : 'records'} · {reviewed.reduce((count, record) => count + record.attachments.length, 0)} attachments</strong></p>
        <p>{preview.scope.type === 'all' ? 'Entire vault, including all future records.' : 'Only the selected records. New records stay private.'} This includes any sensitive values, private notes, access instructions and attachments in those records.</p>
        {missing && <p role="alert" className="ek-error">A selected record is no longer available. Go back and review the selection.</p>}
        <pre>{invitationText(snapshot.name, owner, `${url}/#vault/${id}`, preview, storage)}</pre>{snapshot.origin !== 'web' && <p className="ek-muted">{preview.password ? 'This email includes the local file password. Anyone who can read the email will have it.' : 'No local vault password is included.'}</p>}<div className="ek-row"><button className="primary" disabled={busy || missing} onClick={async () => { setBusy(true); setError(''); try {
          const existing = members.find(m => m.email === preview.email && m.encryption === 'ready' && m.status === 'active')
          if (existing) await client.grant(id, { email:preview.email,scope:preview.scope,canEdit:preview.canEdit })
          await client.invite(id, preview)
          setSuccess(`Invitation emailed to ${preview.email}. After they accept, check People with access to see if their safety code needs approval.`); setPreview(null); setPassword(''); setIncludePassword(false); setEmail(''); setContactId(''); setCanEdit(false); setAll(false); setSelected([]); setInstructions(''); await refresh() } catch (error) { setError(message(error)) } finally { setBusy(false) } }}>{busy ? 'Sending…' : 'Send invitation'}</button><button disabled={busy} onClick={() => setPreview(null)}>Back to settings</button></div></> : <form onSubmit={event => { event.preventDefault(); setError(''); setSuccess(''); if (!all && !selectedIds.length) return; setRecipientPreview(null); setPreview({ email: address, scope, canEdit, instructions, ...(includePassword ? { password } : {}), requestId: crypto.randomUUID() }) }}>
        {people.length > 0 && <label><span>Choose a contact (optional)</span><select value={contact?.id ?? ''} onChange={event => {
          const next = people.find(person => person.id === event.target.value)
          setContactId(next?.id ?? '')
          setEmail(next?.fields.email.value ?? '')
        }}><option value="">Enter an email below</option>{people.map(person => <option key={person.id} value={person.id}>{person.title} — {person.fields.email.value}</option>)}</select></label>}
        <label><span>Recipient email</span><input type="email" required value={email} onChange={event => { setContactId(''); setEmail(event.target.value) }} /></label>
        <fieldset><legend>What can they see?</legend><label><input type="radio" name="scope" checked={all} onChange={() => setAll(true)} />Entire vault · view only by default</label><label><input type="radio" name="scope" checked={!all} onChange={() => setAll(false)} />Only information I choose</label></fieldset>
        {all ? <p className="ek-muted">Includes all current and future records, private notes, sensitive values, access instructions, and their attached files.</p> : <><p>{selectedIds.length} of {snapshot.records.length} records selected. New records will remain private until you select them.</p><div className="ek-records">{snapshot.records.map(record => <label key={record.id}><input type="checkbox" checked={selected.includes(record.id)} onChange={event => setSelected(value => event.target.checked ? [...value, record.id] : value.filter(id => id !== record.id))} />{record.title} <small>· {record.section}{record.attachments.length ? ` · ${record.attachments.length} files` : ''}</small></label>)}</div><p className="ek-muted">{snapshot.origin !== 'web' && 'The welcome is included only when you select “Starting information and access instructions”. That includes the entire record and its access instructions. '}Each selected record includes its fields and attachments, including any sensitive values in that record.</p></>}
        <label><input type="checkbox" checked={canEdit} onChange={event => setCanEdit(event.target.checked)} />Allow this person to edit shared information</label><p className="ek-muted">{canEdit ? 'A collaborator can update editable fields in these records. Only you manage invitations and access. Relationships and adding or removing records are managed in the original vault.' : 'They can read the shared information and download its attachments. They cannot edit your vault.'}</p>
        <label><span>Instructions for the recipient (optional)</span><textarea rows={3} maxLength={4000} value={instructions} onChange={event => setInstructions(event.target.value)} placeholder="Add anything they should know about finding or using the vault." /></label>
        {allowPassword && <><label><input type="checkbox" checked={includePassword} onChange={event => { setIncludePassword(event.target.checked); if (!event.target.checked) setPassword('') }} />Include the local vault file password in this email</label>{includePassword && <label><span>Local vault password</span><input type="password" autoComplete="off" required value={password} onChange={event => setPassword(event.target.value)} /><small>The online link uses verified email access. This password is only for a separately saved vault file and is not stored with the invitation.</small></label>}</>}
        <div className="ek-row"><button type="button" disabled={!all && !selectedIds.length} onClick={() => setRecipientPreview({ email: address, scope })}>Preview recipient experience</button><button className="primary" disabled={busy || (!all && selectedIds.length === 0)}>Review email and share</button></div>
      </form>}
    </section>
    <section className="ek-card"><h2>People with access</h2><p className="ek-muted">Owner: {owner}. Opening a shared vault does not transfer ownership.</p>{members.filter(member => member.status !== 'revoked').length === 0 && <p>No recipients yet.</p>}{members.filter(member => member.status !== 'revoked').map(member => <div className="ek-card" key={member.email}><div className="ek-row ek-between"><strong>{member.email}</strong><span className="ek-badge">{member.status === 'pending' ? 'Invitation pending' : 'Active'}</span></div><p>{member.scope.type === 'all' ? 'Entire vault' : `${member.scope.recordIds.length} selected records`} · {member.canEdit ? 'Can edit' : 'View only'} · Email {member.emailStatus}</p>
      {member.encryption === 'waiting' && <p>Waiting for this person to accept and set up encryption. Return here to verify their safety code.</p>}
      {member.encryption === 'approve' && <p><button className="primary" disabled={busy} onClick={() => void changeMember(member,'approve')}>Verify and approve access</button></p>}
      {member.encryption === 'ready' && <p>End-to-end encrypted · Access approved</p>}
      <div className="ek-row"><button onClick={() => setRecipientPreview({ email: member.email, scope: member.scope })}>Preview their experience</button><button disabled={busy || member.encryption === 'waiting' || member.encryption === 'approve'} onClick={() => void changeMember(member, 'edit')}>{member.canEdit ? 'Make view only' : 'Allow editing'}</button><button disabled={busy} onClick={() => { setContactId(''); setEmail(member.email); setAll(member.scope.type === 'all'); setSelected(member.scope.type === 'selected' ? member.scope.recordIds : []); setCanEdit(member.canEdit); setPreview(null); document.getElementById('invite-recipient')?.scrollIntoView({ block: 'start' }) }}>{member.encryption === 'ready' ? 'Change contents / resend' : member.encryption ? 'Resend invitation' : 'Change contents / resend'}</button><button disabled={busy} onClick={() => void changeMember(member, 'revoke')}>Remove access</button></div></div>)}</section>
  </>
}
