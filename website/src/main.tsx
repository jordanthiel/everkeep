import './index.css'
import './growth/landing.css'
import {
  appExperience,
  bindConsent,
  landingView,
  observe,
  seeSurface,
  startGrowth,
  track,
} from './growth/client'
import { type Experience, publicPage } from '../../supabase/functions/_shared/sharing/growth/model'
import { followCheckoutLink } from './lib/checkoutTracking'
import { downloadsFromRelease, releaseApiUrl } from './config/downloads'
async function boot() {
  startGrowth()
  const p = publicPage(location.pathname.replace(/\/index\.html$/, '/')) ??
      publicPage(document.querySelector<HTMLElement>('[data-page]')?.dataset.page ?? '/missing'),
    success = /^\/buy\/success\/?$/.test(location.pathname)
  if (!p && !success) return
  let exp: Experience = { patch: {}, exposures: [] }
  const seed = document.getElementById('growth-experience')
  if (seed) exp = JSON.parse(seed.textContent || '{}')
  if (!document.querySelector('#root > *,[data-static-marketing]')) {
    const [{ createRoot }, { flushSync }, { default: App }] = await Promise.all([
      import('react-dom/client'),
      import('react-dom'),
      import('./App'),
    ])
    if (!success) exp = await appExperience()
    const root = createRoot(document.getElementById('root')!)
    flushSync(() => root.render(<App path={location.pathname} exp={exp} />))
  }
  if (success) return
  bindConsent()
  void landingView()
  document.querySelectorAll<HTMLElement>('[data-surface]').forEach((el) =>
    seeSurface(el, el.dataset.surface!, exp)
  )
  const pricing = document.getElementById('pricing')
  if (pricing) observe(pricing, () => track('pricing_viewed'))
  const click = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== (e.type === 'auxclick' ? 1 : 0)) return
    if ((e.target as Element).closest('a[href="#analytics-settings"]')) {
      const details = document.querySelector<HTMLDetailsElement>('#analytics-settings')
      if (details) details.open = true
    }
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[data-event]')
    if (!a) return
    const name = a.dataset.event
    if (
      name === 'primary_cta_clicked' || name === 'secondary_cta_clicked' || name === 'pricing_cta_clicked'
    ) track(name)
    if (a.dataset.checkout) {
      followCheckoutLink({
        defaultPrevented: e.defaultPrevented,
        button: e.button,
        type: e.type,
        currentTarget: a,
      }, a.dataset.original || (a.dataset.original = a.href))
    }
  }
  document.addEventListener('click', click)
  document.addEventListener('auxclick', click)
  document.querySelectorAll('.questions details').forEach((el) =>
    el.addEventListener('toggle', () => {
      if ((el as HTMLDetailsElement).open) track('faq_expanded')
    })
  )
  let started = false, complete = false
  const begin = () => {
    if (!started) {
      started = true
      track('demo_started')
    }
  }
  const end = () => {
    if (!complete) {
      complete = true
      track('demo_completed')
    }
  }
  const seen = new Set(['0'])
  document.querySelectorAll<HTMLButtonElement>('[data-tour-step]').forEach((b) =>
    b.addEventListener('click', () => {
      begin()
      const step = b.dataset.tourStep!
      seen.add(step)
      document.querySelectorAll<HTMLElement>('[data-tour-panel]').forEach((el) => {
        el.hidden = el.dataset.tourPanel !== step
      })
      document.querySelectorAll<HTMLButtonElement>('[data-tour-step]').forEach((el) =>
        el.setAttribute('aria-pressed', String(el === b))
      )
      if (seen.size === 3) end()
    })
  )
  const video = document.querySelector('video')
  video?.addEventListener('play', begin)
  video?.addEventListener('ended', end)
  const section = document.getElementById('download')
  if (section) {
    observe(section, async () => {
      try {
        const r = await fetch(releaseApiUrl, { referrerPolicy: 'no-referrer', credentials: 'omit' })
        if (!r.ok) return
        const urls = downloadsFromRelease(await r.json())
        section.querySelectorAll<HTMLAnchorElement>('a[data-download]').forEach((a) => {
          const k = a.dataset.download
          if (k === 'mac' || k === 'macIntel' || k === 'win') a.href = urls[k]
        })
      } catch { /* Release page links remain usable. */ }
    })
  }
  if (location.hash === '#analytics-settings') {
    const el = document.querySelector<HTMLDetailsElement>('#analytics-settings')
    if (el) el.open = true
  }
}
void boot()
