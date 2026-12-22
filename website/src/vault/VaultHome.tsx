import { track } from '../growth/client'
import { FlowTitle } from '../growth/FlowTitle'
import { WelcomeLayout } from '@renderer/components/layout/WelcomeLayout'
import { EverkeepMark } from '@renderer/components/brand/EverkeepMark'
import { Input } from '@renderer/components/ui/Input'
import { Button } from '@renderer/components/ui/Button'
import { MemoryRouter } from 'react-router-dom'
import { CreateVaultPage } from '@renderer/pages/CreateVaultPage'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, ChevronRight, FolderClosed, Laptop, LogOut, Plus, Users } from 'lucide-react'
import type { SharedVaultSummary, SharingAccount } from '../../../src/shared/sharing'
import { client, explain, request, transport } from './api'
import { Vault } from './Vault'
import { forgetBrowser } from '../../../sharing/browserDevice'
import '../../../src/sharing/sharing.css'
import type { PlanView } from './planClient'
import '../../../src/renderer/styles/globals.css'
import './vault.css'
import './plan.css'

const PlanApp = lazy(() => import('./PlanApp').then(module => ({ default: module.PlanApp })))

function Brand() {
  return <a href="/app/" aria-label="Everkeep home"><EverkeepMark className="whitespace-nowrap" /></a>
}

function Frame({ children, account, signOut }: { children: ReactNode; account?: SharingAccount; signOut?: () => void }) {
  return <div className="web">
    <header className="mast"><div className="wrap row">
      <Brand />
      <nav>{account ? <>
        <a className="link" href="/share/"><Users />Shared with me</a>
        <button className="link" onClick={signOut} title={account.email}><LogOut />Sign out</button>
      </> : <a className="link" href="/#download"><Laptop />Get desktop app</a>}</nav>
    </div></header>
    {children}
  </div>
}

function SignIn({ onAccount, notice }: { onAccount: (account: SharingAccount) => void; notice: string }) {
  const [email, setEmail] = useState(''), [code, setCode] = useState(''), [challenge, setChallenge] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (!challenge) setChallenge((await client.requestCode(email.trim())).challengeId)
      else onAccount(await client.verifyCode(challenge, email.trim(), code.trim()))
    } catch (err) { setError(explain(err)) } finally { setBusy(false) }
  }
  return <WelcomeLayout>
    <form className="mx-auto mt-8 max-w-md space-y-4 rounded-2xl border border-warm-200 bg-ivory-50 p-5 shadow-soft sm:p-7" onSubmit={submit}>
      <h2 className="font-display text-2xl">{challenge ? 'Check your email' : <FlowTitle surface="signup" fallback="Open your web vault"/>}</h2>
      <p className="text-warm-500">{challenge ? <>Enter the six-digit code sent to <strong className="break-all">{email}</strong>.</> : 'Sign in or create an account with your email. Your records and files are encrypted and saved online.'}</p>
      {notice && !challenge && <p role="status">{notice}</p>}
      {!transport.url ? <p role="alert" className="text-red-800">Web vaults are unavailable on this site. Try again later or use the desktop app.</p> : <>
        {!challenge ? <label className="block font-medium">Email address<Input type="email" name="email" autoComplete="email" placeholder="you@example.com" maxLength={200} required value={email} onChange={e => setEmail(e.target.value)} disabled={busy} /></label>
          : <label className="block font-medium">Sign-in code<Input autoFocus inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6} placeholder="000000" value={code} onChange={e => setCode(e.target.value)} disabled={busy} /></label>}
        {error && <p className="text-red-800" role="alert">{error}</p>}
        <Button type="submit" className="w-full" size="lg" disabled={busy}>{busy ? 'Please wait…' : challenge ? 'Verify and continue' : 'Email me a code'} <ArrowRight className="h-4 w-4" /></Button>
        {challenge && <Button variant="ghost" type="button" disabled={busy} onClick={() => { setCode(''); setError(''); setChallenge('') }}>Change email or request another code</Button>}
      </>}
      <p className="text-sm text-warm-500">New vaults encrypt your records on your device. Internet access is required. <a className="underline" href="/#analytics-settings">Analytics settings</a>.</p>
    </form>
    <p className="mt-6 text-center text-sm text-warm-500">Prefer to keep your records on your computer? <a className="underline" href="/#download">Download Everkeep</a></p>
  </WelcomeLayout>
}

function VaultIndex({ account, signOut, onOpen, onCreate }: { account: SharingAccount; signOut: () => void; onOpen: (id: string) => void; onCreate: () => void }) {
  const [list, setList] = useState<SharedVaultSummary[] | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    setError('')
    try { setList(await client.list()) } catch (err) { setError(explain(err)) }
  }, [])
  useEffect(() => { void load() }, [load])
  const mine = list?.filter(item => item.role === 'owner' && item.storage === 'hosted') ?? []
  const others = list?.filter(item => item.role !== 'owner') ?? []
  const localCount = list?.filter(item => item.role === 'owner' && item.storage === 'file').length ?? 0
  return <WelcomeLayout>
    <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
      {list && <Button size="lg" onClick={onCreate}><Plus className="h-4 w-4" />Create web vault</Button>}
      <Button size="lg" variant="secondary" onClick={() => location.assign('/share/')}><Users className="h-4 w-4" />Shared with me{others.length ? ' (' + others.length + ')' : ''}</Button>
    </div>
    {list && mine.length === 0 && <p className="mx-auto mt-5 max-w-md text-center text-sm text-warm-500">Web vaults are encrypted and saved online. Free includes five entries and five attachments. Web storage is limited to 100 MB per vault.</p>}
    {!list && (error ? <p className="mt-5 text-red-800" role="alert">{error} <button className="underline" onClick={load}>Try again</button></p> : <p className="mt-5 text-center" role="status">Finding your vaults…</p>)}
    {!!mine.length && <div className="mt-10">
      <h2 className="mb-3 text-center text-xs font-semibold uppercase tracking-[0.14em] text-warm-500">My vaults</h2>
      {mine.some(v => v.encrypted && v.name.startsWith('Encrypted vault · ')) && <div className="mb-3 text-center">
        <Button variant="secondary" onClick={async () => { try { await transport.keyring.unlock(); await load() } catch (err) { setError(explain(err)) } }}>Unlock vault names</Button>
      </div>}
      <ul className="divide-y divide-warm-200 overflow-hidden rounded-xl border border-warm-200 bg-ivory-50 shadow-soft">
        {mine.sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)).map(item => <li key={item.id}>
          <button className="flex w-full items-center gap-3 p-4 text-left hover:bg-warm-100" onClick={() => onOpen(item.id)}>
            <FolderClosed className="h-5 w-5 shrink-0 text-warm-500" />
            <span className="min-w-0 flex-1"><strong className="block truncate font-medium">{item.name}</strong>
              <span className="block text-sm text-warm-500">{item.encrypted ? 'End-to-end encrypted' : 'Server encrypted'} · Updated {new Date(item.updatedAt).toLocaleDateString()}</span></span>
            <ChevronRight className="h-4 w-4 text-warm-500" />
          </button>
          {!item.encrypted && <button className="mb-4 ml-12 text-sm underline" onClick={async () => {
            if (!window.confirm('Upgrade to end-to-end encryption? Update all your devices first. Previous versions will stop opening this vault and you will need to approve each recipient again.')) return
            try { await transport.upgrade(item.id); await load() } catch (err) { setError(explain(err)) }
          }}>Enable end-to-end encryption</button>}
        </li>)}
      </ul>
    </div>}
    {!!others.length && <div className="mt-6 space-y-2">{others.map(item => <a className="flex items-center gap-3 rounded-xl border border-warm-200 bg-ivory-50 p-4" key={item.id} href={'/share/#vault/' + item.id}>
      <Users className="h-5 w-5 shrink-0 text-warm-500" /><span className="min-w-0 flex-1 truncate">{item.name}<small className="block text-warm-500">{item.storage === 'file' ? 'Access-controlled file' : item.status === 'pending' ? 'Review invitation' : item.role === 'viewer' ? 'View only' : 'Can edit'}</small></span><ChevronRight className="h-4 w-4" />
    </a>)}</div>}
    {localCount > 0 && <p className="mt-4 text-center text-sm text-warm-500">Your desktop vaults stay on your computer. Creating a web vault won’t upload their contents.</p>}
    <div className="mt-6 text-center text-sm text-warm-500">
      <p className="break-all">{account.email}</p>
      {list && error && <p role="alert" className="mt-2 text-red-800">{error}</p>}
      <Button variant="ghost" onClick={() => void transport.keyring.show().catch(err => setError(explain(err)))}>Recovery key</Button>
      <Button variant="ghost" onClick={async () => {
        if (!window.confirm('Forget this browser and sign out? You will need your recovery key to unlock encrypted vaults here again.')) return
        try { await forgetBrowser(account); signOut() } catch (err) { setError(explain(err)) }
      }}>Forget this device</Button>
      <Button variant="ghost" onClick={signOut}>Sign out</Button>
      <p className="mt-4">Prefer to keep your records on your computer? <a className="underline" href="/#download">Choose desktop</a></p>
    </div>
  </WelcomeLayout>
}

export function VaultHome() {
  const [account, setAccount] = useState<SharingAccount | null>(null)
  const [checking, setChecking] = useState(Boolean(transport.session)), [notice, setNotice] = useState('')
  const [creating, setCreating] = useState(false)
  const requestId = useRef(crypto.randomUUID())
  const [view, setView] = useState<PlanView | null>(null)
  const [id, setId] = useState(new URLSearchParams(location.search).get('vault')?.match(/^[a-f0-9-]{36}$/)?.[0] || location.hash.match(/^#vault\/([a-f0-9-]{36})$/)?.[1] || '')
  const [error, setError] = useState(''), [attempt, setAttempt] = useState(0)
  const open = useCallback((next: string) => {
    history.replaceState(null, '', next ? location.pathname + '?vault=' + next + '#/' : location.pathname)
    setCreating(false)
    setId(next)
    setView(null)
    setError('')
    window.scrollTo(0,0)
  }, [])
  useEffect(() => {
    let active = true
    const end = () => { setAccount(null); open(''); setChecking(false); setNotice('Sign in again to open your vaults.') }
    window.addEventListener('everkeep-session-ended', end)
    if (transport.session) void request<SharingAccount>('/account').then(user => { if (active) setAccount(user) }).catch(err => {
      if (active && transport.session) setNotice(explain(err))
    }).finally(() => { if (active) setChecking(false) })
    return () => { active = false; window.removeEventListener('everkeep-session-ended', end) }
  }, [open])
  useEffect(() => {
    if (!account || !id) return
    let active = true
    setError('')
    void request<PlanView>('/vaults/' + id + '/plan').then(next => {
      if (!active) return
      if (next.origin !== 'web' || next.role !== 'owner') { location.replace('/share/#vault/' + id); return }
      if (location.hash.startsWith('#vault/')) history.replaceState(null, '', location.pathname + '?vault=' + id + '#/')
      setView(next)
    }).catch(err => { if (active) setError(explain(err)) })
    return () => { active = false }
  }, [account, id, attempt])
  const back = useCallback(() => open(''), [open])
  const signOut = useCallback(async () => {
    setAccount(null)
    setChecking(true)
    open('')
    try { await client.logout(); setNotice('You’re signed out.') }
    catch { setNotice('Signed out on this device. We couldn’t confirm sign-out with the server.') }
    finally { setChecking(false) }
  }, [open])
  if (checking) return <Frame><main className="wrap home" role="status">Checking your session…</main></Frame>
  if (!account) return <SignIn onAccount={setAccount} notice={notice}/>
  if (creating) return <MemoryRouter><CreateVaultPage cloud={{ heading:<FlowTitle surface="onboarding" fallback="About you"/>, account, back, create: async input => {
    const initial = await (await import('./planDatabase')).initialPlan(input, requestId.current)
    const result = await request<{id: string}>('/web-vaults', 'POST', { name: input.name, requestId: requestId.current, initial })
    open(result.id)
  } }} /></MemoryRouter>
  if (view?.ownerPlan) return <Suspense fallback={<p className="p-8">Opening your vault…</p>}><PlanApp key={id} view={view} account={account} back={back} signOut={signOut} /></Suspense>
  if (!id) return <VaultIndex account={account} signOut={signOut} onOpen={open} onCreate={() => { track('onboarding_started'); requestId.current = crypto.randomUUID(); setCreating(true) }} />
  return <Frame account={account} signOut={signOut}>
    {view ?
      <Vault key={id} initial={view} account={account} back={() => open('')}/> :
      <main className="wrap home"><button className="link" onClick={() => open('')}><ArrowLeft/>My vaults</button>
        {error ? <div className="problem" role="alert">{error} <button className="link" onClick={() => setAttempt(value => value + 1)}>Try again</button></div> : <p role="status">Opening your vault…</p>}</main>}
  </Frame>
}
