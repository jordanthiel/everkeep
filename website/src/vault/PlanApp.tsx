import { observe, track } from '../growth/client'
import { useEffect, useState, useRef } from 'react'
import { createHashRouter, createRoutesFromElements, Navigate, Route, RouterProvider, Link } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AccountPurchasePanel } from '@renderer/components/license/AccountPurchasePanel'
import { AppShell } from '@renderer/components/layout/AppShell'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/Input'
import { planRoutes } from '@renderer/PlanRoutes'
import { VaultSharingPage } from '@renderer/pages/VaultSharingPage'
import { SharedVaultsPage } from '@renderer/pages/SharedVaultsPage'
import { useVaultStore } from '@renderer/state/vaultStore'
import { useJourneyStore } from '@renderer/state/journeyStore'
import { VaultRepository } from '../../../src/main/repositories/VaultRepository'
import type { SharingAccount } from '@shared/sharing'
import { request, explain } from './api'
import { WebPlan, type PlanView } from './planClient'

interface Actions { back: () => void; signOut: () => Promise<void> }

function Storage({ plan, back, signOut, backup = false }: Actions & { plan: WebPlan; backup?: boolean }) {
  const [name, setName] = useState(plan.view.name)
  const upgrade=useRef<HTMLDivElement>(null)
  useEffect(()=>{if(upgrade.current && !backup)return observe(upgrade.current,()=>track('upgrade_viewed'))},[backup])
  const [confirm, setConfirm] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const run = async (job: () => Promise<void>) => {
    setBusy(true); setError(''); setMessage('')
    try { await plan.flush(); await job() } catch (err) { setError(explain(err)) } finally { setBusy(false) }
  }
  return <section className="max-w-2xl space-y-6">
    <h1 className="font-display text-3xl">{backup ? 'Back up my vault' : 'Settings'}</h1>
    {!backup && <>
      <div className="space-y-3 rounded-xl border border-warm-200 bg-ivory-50 p-5">
        <h2 className="font-display text-xl">My account</h2>
        <p className="break-words">{plan.account.email}</p>
        <p className="text-warm-500">Sign in with this email on another device. For an end-to-end encrypted vault, you’ll also need your recovery key.</p>
        <a className="underline" href="/#analytics-settings">Analytics settings</a>
        <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={back}>My vaults</Button><Button disabled={busy} variant="secondary" onClick={() => void signOut()}>Sign out</Button></div>
      </div>
      <div ref={upgrade} className="rounded-xl border border-warm-200 bg-ivory-50 p-5">
        <h2 className="font-display text-xl">Everkeep Lifetime</h2>
        <AccountPurchasePanel signedIn />
      </div>
      <form className="space-y-3" onSubmit={e => { e.preventDefault(); void run(async () => {
        await plan.write(db => new VaultRepository(db).updateMetadata({ name: name.trim() }))
        useVaultStore.getState().setSession(plan.session)
        setName(plan.view.name); setMessage('Vault renamed.')
      }) }}>
        <label className="block font-medium">Vault name<Input required value={name} maxLength={100} onChange={e => setName(e.target.value)} /></label>
        <Button type="submit" disabled={busy || !name.trim() || name.trim() === plan.view.name} variant="secondary">Rename vault</Button>
      </form>
    </>}
    <div className="space-y-3 rounded-xl border border-warm-200 bg-ivory-50 p-5">
      <h2 className="font-display text-xl">Download a personal copy</h2>
      <p>This unencrypted ZIP includes your records, private fields, archived information, walkthrough choices and attached files. Store it somewhere private. It’s for reference and cannot be restored as an Everkeep vault.</p>
      <Button disabled={busy} onClick={() => void run(async () => { await (await import('./export')).exportVault(plan.view); setMessage('Download started.') })}>Download ZIP</Button>
      <p><Link to="/export" className="underline">Choose what to include in a family packet</Link></p>
    </div>
    {!backup && <div className="space-y-3">
      <button className="text-red-800 underline" onClick={() => setDeleting(!deleting)}>{deleting ? 'Cancel deletion' : 'Delete web vault'}</button>
      {deleting && <><p>This permanently deletes the cloud vault and its attachments for everyone. Copies already downloaded will remain.</p>
        <label className="block">Type “{plan.view.name}” to confirm<Input value={confirm} onChange={e => setConfirm(e.target.value)} /></label>
        <Button disabled={busy || confirm !== plan.view.name} onClick={() => void run(async () => {
          await request('/vaults/' + plan.view.id + '/delete-web-vault', 'POST', { name: confirm, baseRevision: plan.view.revision })
          back()
        })}>Permanently delete vault</Button></>}
    </div>}
    {busy && <p role="status">Working…</p>}{error && <p className="text-red-800" role="alert">{error}</p>}{message && <p role="status">{message}</p>}
  </section>
}

function mount(plan: WebPlan, actions: Actions, notify: (message: string) => void) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })
  const id = plan.metadata.id
  const leave = async (action: () => void | Promise<void>) => {
    await plan.flush()
    if (unsaved && !window.confirm('Your latest walkthrough choices haven’t saved. Leave anyway?')) return
    await action()
  }
  const navigation = { back: () => void leave(actions.back), signOut: () => leave(actions.signOut) }
  window.everkeep = plan.api(navigation.signOut)
  useVaultStore.getState().setSession(plan.session)
  useJourneyStore.setState({ vaults: { [id]: plan.view.ownerPlan!.progress } })
  let unsaved = false, active = true, pending = 0
  const save = async () => {
    const token = ++pending
    unsaved = true
    try {
      await plan.saveProgress()
      if (active && pending === token) { unsaved = false; notify('') }
    } catch (err) { if (active && pending === token) notify(explain(err)) }
  }
  const unsubscribe = useJourneyStore.subscribe((state, previous) => {
    if (state.vaults[id] !== previous.vaults[id]) void save()
  })
  const warn = (e: BeforeUnloadEvent) => {
    if (unsaved || plan.editing || useVaultStore.getState().saveStatus === 'saving') { e.preventDefault(); e.returnValue = '' }
  }
  window.addEventListener('beforeunload', warn)
  const router = createHashRouter(createRoutesFromElements(<>
    <Route element={<AppShell />}>
      {planRoutes()}
      <Route path="/finish" element={<VaultSharingPage web={plan.account} />} />
      <Route path="/review" element={<VaultSharingPage web={plan.account} />} />
      <Route path="/backup" element={<Storage key="backup" backup plan={plan} {...navigation} />} />
      <Route path="/settings" element={<Storage key="settings" plan={plan} {...navigation} />} />
    </Route>
    <Route path="/shared" element={<SharedVaultsPage web />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </>))
  return { cache, router, save, dispose() {
    active = false
    window.removeEventListener('beforeunload', warn)
    unsubscribe(); router.dispose(); cache.clear(); plan.close()
    useJourneyStore.setState({ vaults: {} }); useVaultStore.getState().setSession(null)
    Reflect.deleteProperty(window, 'everkeep')
  } }
}

export function PlanApp({ view, account, back, signOut }: Actions & { view: PlanView; account: SharingAccount }) {
  const [conflict, setConflict] = useState(false)
  const [loaded, setLoaded] = useState<ReturnType<typeof mount>>()
  const [error, setError] = useState(''), [syncError, setSyncError] = useState('')
  useEffect(() => {
    let active = true, app: ReturnType<typeof mount> | undefined
    void WebPlan.open(view, account).then(async plan => {
      if (!active) return plan.close()
      await plan.license().catch(() => {})
      if (!active) return plan.close()
      plan.onConflict = () => { if (active) setConflict(true) }
      app = mount(plan, { back, signOut }, setSyncError)
      setLoaded(app)
    }).catch(err => { if (active) setError(explain(err)) })
    return () => { active = false; app?.dispose() }
  }, [view, account, back, signOut])
  if (!loaded) return <main className="mx-auto max-w-lg p-8">{error ? <><p role="alert">{error}</p><Button onClick={back}>My vaults</Button></> : <p role="status">Opening your vault…</p>}</main>
  return <QueryClientProvider client={loaded.cache}>
    <div className="plan-app flex h-full flex-col">
      {conflict && <div role="alert" className="bg-amber-50 p-3 text-center text-amber-950">
        This vault changed elsewhere. Copy any unsaved text before reopening.{' '}
        <button className="underline" onClick={() => location.reload()}>Open latest version</button>
      </div>}
      {!conflict && syncError && <div role="alert" className="bg-red-50 p-3 text-center text-red-900">Walkthrough changes haven’t saved. {syncError} <button className="underline" onClick={loaded.save}>Retry</button></div>}
      <RouterProvider router={loaded.router} />
    </div>
  </QueryClientProvider>
}
