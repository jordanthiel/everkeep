import {
  addClick,
  attribution,
  type ClientEvent,
  deviceCategory,
  type Experience,
  type Exposure,
  hasCampaign,
  type PublicPage,
  publicPage,
  type Touch,
  validId,
} from '../../../supabase/functions/_shared/sharing/growth/model'
const key = 'everkeep.growth.', cookie = 'ek_growth', age = 86400000
const endpoint = (import.meta.env.VITE_SHARING_ENDPOINT || import.meta.env.VITE_SHARING_API_URL || '')
  .replace(/\/$/, '')
const stamp = () => Date.now()
function privacySignal() {
  return typeof navigator !== 'undefined' &&
    ((navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true ||
      navigator.doNotTrack === '1')
}
function get(k: string) {
  try {
    return localStorage.getItem(key + k)
  } catch {
    return null
  }
}
function put(k: string, v: string) {
  localStorage.setItem(key + k, v)
}
function remove(k: string) {
  localStorage.removeItem(key + k)
}
function stored<T>(k: string): T | undefined {
  try {
    return JSON.parse(get(k) || 'null') ?? undefined
  } catch {
    return
  }
}
export function growthVisitor() {
  const id = get('id')
  return !privacySignal() && validId(id) && Number(get('until')) > stamp() ? id : undefined
}
function currentLanding() {
  return publicPage(location.pathname.replace(/\/index\.html$/, '/')) ??
    publicPage(document.querySelector?.('[data-page]')?.getAttribute('data-page') ?? '/unknown')
}
export const acquisitionPage = (): PublicPage =>
  currentLanding() ?? publicPage(get('entry') || '/unknown') ?? stored<Touch>('first')?.page ?? '/'
function setCookie(id: string, seconds: number) {
  document.cookie = cookie + '=' + id + '; Path=/; SameSite=Lax; Max-Age=' + seconds +
    (location.protocol === 'https:' ? '; Secure' : '')
}
function names() {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(key)).map((k) => k.slice(key.length))
  } catch {
    return []
  }
}
function post(path: string, body: unknown) {
  return fetch(endpoint + '/api/growth/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    keepalive: true,
    signal: AbortSignal.timeout(5500),
  })
}
async function readTouch() {
  const url = new URL(location.href)
  return addClick({
    ...attribution(url, document.referrer, deviceCategory(navigator.userAgent)),
    page: acquisitionPage(),
  }, url)
}
export async function allowGrowth() {
  if (privacySignal() || !endpoint) return false
  let id = growthVisitor()
  try {
    if (get('erase') && !await declineGrowth()) return false
    put('probe', '1')
    remove('probe')
    if (!id) {
      const pending = get('pending')
      id = validId(pending) ? pending : crypto.randomUUID()
      put('pending', id)
      const first = await readTouch()
      if (!(await post('consent', { v: 1, consent: true, visitor: id, touch: first })).ok) return false
      // Another tab may withdraw while the consent request is in flight.
      if (get('pending') !== id || privacySignal()) {
        if (get('id') !== id) void post('forget', { visitor: id }).catch(() => {})
        return Boolean(growthVisitor())
      }
      remove('pending')
      put('id', id)
      put('first', JSON.stringify(first))
      put('last', JSON.stringify(first))
      put('until', String(stamp() + 90 * age))
    }
    setCookie(id, 90 * 86400)
    return true
  } catch {
    return false
  }
}
export async function declineGrowth() {
  const old = get('id') || get('pending') || get('erase')
  try {
    for (const k of names()) remove(k)
    if (validId(old)) put('erase', old)
    put('choice', 'no')
  } catch { /* Restricted storage. */ }
  setCookie('', 0)
  if (!validId(old)) return true
  try {
    if ((await post('forget', { visitor: old })).ok) {
      remove('erase')
      return true
    }
  } catch { /* Retry on the next visit. */ }
  return false
}
type Payload = {
  v: 1
  consent: true
  id: string
  visitor: string
  name: ClientEvent
  at: number
  page: PublicPage
  touch?: Touch
  context?: Touch
  exposure?: Exposure
  retries?: number
  dropped?: number
}
const active = new Set<string>()
async function send(e: Payload) {
  if (active.has(e.id) || growthVisitor() !== e.visitor) return
  active.add(e.id)
  try {
    const response = await post('events', e)
    if (response.ok || [400, 403, 410].includes(response.status)) {
      remove('event.' + e.id)
      return
    }
  } catch {
    /* Retry after a network failure or interrupted navigation. */
  } finally {
    active.delete(e.id)
  }
  if (growthVisitor() === e.visitor) {
    try {
      put('event.' + e.id, JSON.stringify({ ...e, retries: Math.min((e.retries || 0) + 1, 20) }))
    } catch { /* Best effort. */ }
  }
}
export function track(name: ClientEvent, extra: { id?: string; touch?: Touch; exposure?: Exposure } = {}) {
  const visitor = growthVisitor()
  if (!visitor || !endpoint) return
  try {
    const e: Payload = {
      v: 1,
      consent: true,
      id: crypto.randomUUID(),
      visitor,
      name,
      at: stamp(),
      page: acquisitionPage(),
      context: stored<Touch>('last'),
      ...extra,
    }
    const dropped = Number(get('lost')) || 0
    if (dropped) e.dropped = Math.min(200, dropped)
    put('event.' + e.id, JSON.stringify(e))
    if (dropped) remove('lost')
    void send(e)
  } catch { /* Tracking must never interrupt the vault or navigation. */ }
}
export function retryGrowth() {
  if (privacySignal() && !get('erase') && !get('id')) return
  if (privacySignal() || get('erase') || (get('id') && !growthVisitor())) {
    void declineGrowth()
    return
  }
  if (!growthVisitor()) return
  for (const k of names().filter((k) => k.startsWith('event.'))) {
    const e = stored<Payload>(k)
    if (!e || e.at < stamp() - age) {
      try {
        put('lost', String(Math.min(200, (Number(get('lost')) || 0) + 1)))
        remove(k)
      } catch { /* unavailable */ }
    } else void send(e)
  }
}
export async function landingView() {
  if (!growthVisitor()) return
  try {
    put('entry', currentLanding() ?? '/')
  } catch { /* Optional storage. */ }
  const touch = await readTouch()
  if (hasCampaign(touch)) {
    try {
      put('last', JSON.stringify(touch))
    } catch { /* unavailable */ }
  }
  track('landing_page_viewed', { touch })
}
export function bindConsent(root: ParentNode = document) {
  const message = (s: string) =>
    root.querySelectorAll('[data-consent-status]').forEach((n) => {
      n.textContent = s
    })
  const state = () => {
    const on = Boolean(growthVisitor())
    message(
      privacySignal()
        ? 'Your browser privacy preference is active.'
        : on
        ? 'Optional analytics are on.'
        : 'Optional analytics are off.',
    )
    root.querySelectorAll<HTMLElement>('[data-consent-prompt]').forEach((n) => {
      n.hidden = on || get('choice') === 'no' || privacySignal()
    })
  }
  state()
  root.querySelectorAll<HTMLButtonElement>('[data-consent]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (b.dataset.consent === 'yes') {
        if (await allowGrowth()) {
          location.reload()
          return
        }
        message(
          privacySignal()
            ? 'Your browser privacy preference is active.'
            : 'Analytics could not be enabled. You can keep using Everkeep.',
        )
      } else {
        const erased = await declineGrowth()
        state()
        if (!erased) message('Tracking is off. Deletion will retry on your next visit.')
        else if (currentLanding()) location.reload()
      }
    })
  )
}
export function observe(el: Element, fn: () => void) {
  if (!('IntersectionObserver' in window)) return () => {}
  const dispose = () => {
    o.disconnect()
    document.removeEventListener('visibilitychange', watch)
  }
  const o = new IntersectionObserver((entries) => {
    if (!document.hidden && entries.some((e) => e.isIntersecting && e.intersectionRatio > 0)) {
      dispose()
      fn()
    }
  }, { threshold: 0.02 })
  function watch() {
    o.disconnect()
    if (!document.hidden) o.observe(el)
  }
  document.addEventListener('visibilitychange', watch)
  watch()
  return dispose
}
export function seeSurface(el: Element, surface: string, exp: Experience) {
  const stops = exp.exposures.filter((x) => x.surface === surface).map((x) => {
    const target = x.element ? el.querySelector('[data-element="' + x.element + '"]') ?? el : el
    return observe(target, () => track('experiment_exposed', { exposure: x }))
  })
  return () => {
    for (const stop of stops) stop()
  }
}
export async function appExperience(): Promise<Experience> {
  if (!endpoint) return { patch: {}, exposures: [] }
  try {
    const res = await fetch(endpoint + '/api/growth/experience', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: acquisitionPage(), visitor: growthVisitor() }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(650),
    })
    if (res.ok) return await res.json()
  } catch { /* Show the standard flow when configuration is unavailable. */ }
  return { patch: {}, exposures: [] }
}
export function startGrowth() {
  retryGrowth()
  window.addEventListener('online', retryGrowth)
  window.addEventListener('pageshow', retryGrowth)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) retryGrowth()
  })
}
