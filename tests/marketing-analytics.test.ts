import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addClick,
  attribution,
  hasCampaign,
  validId,
} from '../supabase/functions/_shared/sharing/growth/model'

const clientModule = '../website/src/growth/client'
const checkoutModule = '../website/src/lib/checkoutTracking'
const base = 'https://www.useeverkeep.com'
let requests: { path: string; body: Record<string, unknown> }[]
beforeEach(() => {
  vi.resetModules()
  const data: Record<string, string> = {}
  Object.defineProperties(data, {
    getItem: { value: (k: string) => data[k] ?? null },
    setItem: {
      value: (k: string, v: string) => {
        data[k] = v
      },
    },
    removeItem: {
      value: (k: string) => {
        delete data[k]
      },
    },
  })
  vi.stubGlobal('localStorage', data)
  vi.stubGlobal(
    'location',
    new URL(base + '/family?utm_source=newsletter&utm_campaign=launch&session_id=secret#private'),
  )
  vi.stubGlobal('window', { localStorage: data, location, addEventListener: vi.fn() })
  vi.stubGlobal('navigator', { userAgent: 'iPhone Mobile', doNotTrack: '0' })
  vi.stubGlobal('document', { referrer: 'https://example.org/private?key=secret', cookie: '' })
  vi.stubEnv('VITE_SHARING_ENDPOINT', base + '/functions/v1/sharing')
  vi.stubEnv('VITE_META_PIXEL_ID', '')
  requests = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, options: RequestInit) => {
      requests.push({ path: new URL(input).pathname, body: JSON.parse(String(options.body)) })
      return Response.json({ ok: true })
    }),
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
describe('first-party acquisition', () => {
  it('sends nothing before consent, keeps a first touch through direct returns and erases consent', async () => {
    const c = await import(clientModule)
    c.track('primary_cta_clicked')
    await c.landingView()
    expect(requests).toHaveLength(0)
    expect(await c.allowGrowth()).toBe(true)
    await c.landingView()
    const visitor = c.growthVisitor()
    expect(validId(visitor)).toBe(true)
    expect(requests[0].body.touch).toEqual({
      page: '/family',
      source: 'newsletter',
      campaign: 'launch',
      referrer: 'example.org',
      device: 'mobile',
    })
    vi.stubGlobal('location', new URL(base + '/'))
    vi.stubGlobal('document', { referrer: '', cookie: '' })
    await c.landingView()
    expect(JSON.parse(localStorage.getItem('everkeep.growth.last')!)).toMatchObject({ source: 'newsletter' })
    expect(c.growthVisitor()).toBe(visitor)
    expect(JSON.stringify(requests)).not.toMatch(/session_id|#private|secret|iPhone/)
    expect(await c.declineGrowth()).toBe(true)
    expect(c.growthVisitor()).toBeUndefined()
    const n = requests.length
    c.track('upgrade_viewed')
    expect(requests).toHaveLength(n)
    expect(requests[n - 1].path).toMatch(/forget$/)
  })
  it('honors GPC and rejects private values in acquisition fields', async () => {
    vi.stubGlobal('navigator', { globalPrivacyControl: true })
    const c = await import(clientModule)
    expect(await c.allowGrowth()).toBe(false)
    expect(requests).toEqual([])
    const u = new URL(
      base + '/family?utm_source=alice%40example.com&utm_term=private%20recovery%20words&gclid=a1b2c3d4e5f6',
    )
    const t = attribution(u, base + '/share/#private', 'mobile')
    expect(hasCampaign(t)).toBe(false)
    const clicked = await addClick(t, u)
    expect(clicked.click).toMatch(/^[0-9a-f]{64}$/)
    expect(clicked.network).toBe('google')
    expect(JSON.stringify(clicked)).not.toMatch(/alice|private|a1b2c3d4e5f6/)
  })
  it('correlates the checkout even across a navigation, with no email or checkout URL in analytics', async () => {
    const c = await import(clientModule)
    await c.allowGrowth()
    const checkout = await import(checkoutModule)
    const a = { href: 'https://buy.stripe.com/test_example?locked_prefilled_email=sample%40example.org' }
    checkout.followCheckoutLink(
      { button: 0, type: 'click', currentTarget: a, defaultPrevented: false },
      a.href,
    )
    const sent = requests.find((r) => r.body.name === 'checkout_started')!
    expect(new URL(a.href).searchParams.get('client_reference_id')).toBe('ek_' + sent.body.id)
    expect(JSON.stringify(requests)).not.toMatch(
      /example\.org.*locked|locked_prefilled_email|sample@|buy\.stripe/,
    )
    c.track('primary_cta_clicked')
    expect(requests.every((r) => r.path.startsWith('/functions/v1/sharing/api/growth/'))).toBe(true)
  })
  it('retries an interrupted delivery with the same event id and treats a blocked checkout as unopened', async () => {
    const c = await import(clientModule)
    await c.allowGrowth()
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
    c.track('primary_cta_clicked')
    await new Promise((r) => setTimeout(r, 0))
    const pending = Object.keys(localStorage).find((k) => k.includes('.event.'))!
    expect(JSON.parse(localStorage[pending]).retries).toBe(1)
    c.retryGrowth()
    await new Promise((r) => setTimeout(r, 0))
    expect(Object.keys(localStorage)).not.toContain(pending)
    expect(requests.at(-1)?.body.id).toBe(pending.split('.event.')[1])
    window.open = () => null
    const checkout = await import(checkoutModule)
    expect(checkout.openVaultCheckout('https://buy.stripe.com/test_demo')).toBe(false)
    expect(requests.some((r) => r.body.name === 'checkout_started')).toBe(false)
  })
})

describe('experiment exposure', () => {
  it('waits for the affected element to enter a visible viewport', async () => {
    const c = await import(clientModule)
    await c.allowGrowth()
    let notify: (entries: { isIntersecting: boolean; intersectionRatio: number }[]) => void = () => {}
    const seen = vi.fn(), stop = vi.fn(), title = {}
    class Observer {
      constructor(f: typeof notify) {
        notify = f
      }
      observe = seen
      disconnect = stop
    }
    vi.stubGlobal('IntersectionObserver', Observer)
    Object.assign(window, { IntersectionObserver: Observer })
    Object.assign(document, { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const exposure = {
      experiment: 'hero-value',
      version: 1,
      variant: 'control',
      surface: 'hero',
      element: 'headline',
    }
    c.seeSurface({ querySelector: () => title }, 'hero', { patch: {}, exposures: [exposure] })
    expect(seen).toHaveBeenCalledWith(title)
    expect(requests.some((r) => r.body.name === 'experiment_exposed')).toBe(false)
    notify([{ isIntersecting: false, intersectionRatio: 0 }])
    Object.assign(document, { hidden: true })
    notify([{ isIntersecting: true, intersectionRatio: 0.8 }])
    expect(requests.some((r) => r.body.name === 'experiment_exposed')).toBe(false)
    Object.assign(document, { hidden: false })
    notify([{ isIntersecting: true, intersectionRatio: 0.8 }])
    expect(requests.at(-1)?.body.exposure).toEqual(exposure)
    expect(stop).toHaveBeenCalled()
  })
})

it('keeps withdrawal in force when an earlier opt-in response arrives late', async () => {
  const c = await import(clientModule)
  let release: () => void = () => {}
  const pending = new Promise<void>((r) => {
    release = r
  })
  vi.mocked(fetch).mockImplementationOnce(async () => {
    await pending
    return Response.json({ ok: true })
  })
  const granting = c.allowGrowth()
  await new Promise((r) => setTimeout(r, 0))
  expect(await c.declineGrowth()).toBe(true)
  release()
  expect(await granting).toBe(false)
  expect(c.growthVisitor()).toBeUndefined()
  expect(document.cookie).not.toContain('Max-Age=7776000')
})
