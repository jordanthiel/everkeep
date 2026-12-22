export const pages = [
  '/',
  '/family',
  '/estate-planning',
  '/legacy',
  '/household',
  '/emergency-binder',
] as const
export type Page = typeof pages[number]
export const experimentEligibility: Record<Page, boolean> = {
  '/': true,
  '/family': true,
  '/estate-planning': true,
  '/legacy': true,
  '/household': true,
  '/emergency-binder': true,
}
export const publicPages = [
  ...pages,
  '/vs/trustworthy',
  '/vs/local-legacy-vault',
  '/vs/nokbox',
  '/refunds',
] as const
export type PublicPage = typeof publicPages[number]
export const publicPage = (path: string): PublicPage | undefined =>
  publicPages.find((p) => p === (path.replace(/\/$/, '') || '/'))
export const sections = [
  'reassurance',
  'problem',
  'steps',
  'benefits',
  'demo',
  'privacy',
  'proof',
  'founder',
  'pricing',
  'faq',
  'final',
] as const
export type Section = typeof sections[number]
export const surfaces = [
  'hero',
  'reassurance',
  'problem',
  'steps',
  'benefits',
  'demo',
  'privacy',
  'proof',
  'founder',
  'pricing',
  'faq',
  'final',
  'signup',
  'onboarding',
] as const
export type Surface = typeof surfaces[number]
export const metrics = ['registration', 'activation', 'purchase', 'revenue'] as const
export type Metric = typeof metrics[number]
export const clientEvents = [
  'landing_page_viewed',
  'primary_cta_clicked',
  'secondary_cta_clicked',
  'demo_started',
  'demo_completed',
  'pricing_viewed',
  'pricing_cta_clicked',
  'faq_expanded',
  'onboarding_started',
  'upgrade_viewed',
  'checkout_started',
  'experiment_exposed',
] as const
export type ClientEvent = typeof clientEvents[number]
export type EventName =
  | ClientEvent
  | 'signup_started'
  | 'signup_completed'
  | 'onboarding_completed'
  | 'first_record_created'
  | 'activation_completed'
  | 'checkout_completed'
  | 'purchase_completed'
  | 'purchase_refunded'
export type Touch = {
  page: PublicPage
  device: 'mobile' | 'tablet' | 'desktop'
  source?: string
  medium?: string
  campaign?: string
  content?: string
  term?: string
  referrer?: string
  click?: string
  network?: 'google' | 'meta' | 'microsoft'
}
export type Patch = {
  headline?: string
  support?: string
  primary?: string
  secondary?: string
  image?: 'vault' | 'library' | 'illustration'
  heroPricing?: boolean
  heroCta?: 'before-image' | 'after-image'
  sections?: Section[]
  demo?: 'tour' | 'video'
  signup?: string
  onboarding?: string
}
export type Variant = { id: string; name: string; weight: number; patch: Patch }
export interface Experiment {
  id: string
  version: number
  name: string
  description: string
  hypothesis: string
  surface: Surface
  group: string
  pages: Page[]
  source?: string
  campaign?: string
  device?: Touch['device']
  primary: Metric
  secondary: Metric[]
  guardrails: Metric[]
  baseline: number
  mde: number
  revenueSd?: number
  start: number
  end: number
  windows?: { start: number; end: number }[]
  endedEarly?: boolean
  status: 'draft' | 'running' | 'paused' | 'completed'
  variants: Variant[]
}
export type Promotion = { experiment: string; version: number; variant: string; pages: Page[]; patch: Patch }
export type Registry = {
  tests: Experiment[]
  promotions: Promotion[]
  activation: 'first_record_created' | 'onboarding_completed'
}
export type Exposure = {
  experiment: string
  version: number
  variant: string
  surface: Surface
  element?: keyof Patch
}
export type Experience = { patch: Patch; exposures: Exposure[] }
export const validId = (s: unknown): s is string =>
  typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s)
export function marketingPage(path: string): Page | undefined {
  return pages.find((p) => p === (path.replace(/\/$/, '') || '/'))
}
export const hasCampaign = (t: Touch) =>
  Boolean(t.source || t.campaign || t.medium || t.content || t.term || t.referrer || t.click)
const tag = (s: string | null) => s && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(s) ? s.toLowerCase() : undefined
export function attribution(url: URL, from: string, device: Touch['device']): Touch {
  const t: Touch = { page: publicPage(url.pathname) ?? '/', device }
  for (const key of ['source', 'medium', 'campaign', 'content', 'term'] as const) {
    const value = tag(url.searchParams.get('utm_' + key))
    if (value) t[key] = value
  }
  try {
    const host = new URL(from).hostname.toLowerCase()
    if (
      host !== url.hostname && !host.endsWith('.useeverkeep.com') && host !== 'useeverkeep.com' &&
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) && host.length <= 100
    ) t.referrer = host
  } catch { /* Empty or invalid referrer. */ }
  return t
}
// Opaque identifiers are used only after opt-in. Store a digest for deduplication.
export async function addClick(t: Touch, url: URL): Promise<Touch> {
  for (const [key, network] of [['gclid', 'google'], ['fbclid', 'meta'], ['msclkid', 'microsoft']] as const) {
    const value = url.searchParams.get(key)
    if (!value || !/^[a-zA-Z0-9_-]{8,256}$/.test(value)) continue
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
    return {
      ...t,
      network,
      click: Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join(''),
    }
  }
  return t
}
export function deviceCategory(ua: string): Touch['device'] {
  return /ipad|tablet|android(?!.*mobile)/i.test(ua)
    ? 'tablet'
    : /mobi|iphone|ipod/i.test(ua)
    ? 'mobile'
    : 'desktop'
}
export function bucket(key: string) {
  let value = 2166136261
  for (let i = 0; i < key.length; i++) value = Math.imul(value ^ key.charCodeAt(i), 16777619)
  return (value >>> 0) / 4294967296
}
export function variantFor(test: Experiment, visitor: string) {
  let draw = bucket(visitor + '/' + test.id + '/' + test.version) * 100
  return test.variants.find((v) => (draw -= v.weight) < 0) ?? test.variants[test.variants.length - 1]
}
export function experience(
  registry: Registry,
  page: Page,
  visitor?: string,
  audience?: Touch,
  now = Date.now(),
): Experience {
  const patch: Patch = {}, exposures: Exposure[] = []
  for (const p of registry.promotions) if (p.pages.includes(page)) Object.assign(patch, p.patch)
  if (validId(visitor) && experimentEligibility[page]) {
    for (const test of registry.tests) {
      if (
        test.status !== 'running' || now < test.start || now >= test.end || !test.pages.includes(page) ||
        (test.source && test.source !== audience?.source) ||
        (test.campaign && test.campaign !== audience?.campaign) ||
        (test.device && test.device !== audience?.device)
      ) continue
      const v = variantFor(test, visitor)
      const keys = [...new Set(test.variants.flatMap((arm) => Object.keys(arm.patch)))] as (keyof Patch)[]
      const element = keys.length === 1 && keys[0] !== 'sections' ? keys[0] : undefined
      Object.assign(patch, v.patch)
      exposures.push({
        experiment: test.id,
        version: test.version,
        variant: v.id,
        surface: test.surface,
        ...(element && { element }),
      })
    }
  }
  return { patch, exposures }
}
export const initialHeadline = 'If something happened to you tomorrow, would your family know what to do?'
const option = (id: string, name: string, patch: Patch, weight = 50): Variant => ({ id, name, patch, weight })
function draft(
  id: string,
  name: string,
  hypothesis: string,
  surface: Surface,
  variants: Variant[],
  primary: Metric = 'registration',
): Experiment {
  return {
    id,
    name,
    hypothesis,
    description: hypothesis,
    version: 1,
    surface,
    group: 'acquisition',
    pages: ['/'],
    primary,
    secondary: primary === 'revenue' ? ['registration', 'purchase'] : ['activation', 'purchase'],
    guardrails: ['activation'],
    baseline: primary === 'revenue' ? 1.58 : 0.05,
    revenueSd: 12,
    mde: 0.25,
    start: 0,
    end: 0,
    status: 'draft',
    variants,
  }
}
export function initialRegistry(): Registry {
  return {
    activation: 'first_record_created',
    promotions: [],
    tests: [
      draft(
        'hero-value',
        'Hero value proposition',
        'Naming a family emergency will increase completed registrations.',
        'hero',
        [
          option('control', 'Family access', {
            headline: 'Keep what matters, where your family can find it.',
          }),
          option('a', 'Preparedness', { headline: initialHeadline }),
          option('b', 'One place', { headline: 'Everything your family needs. In one secure place.' }, 0),
        ],
      ),
      draft(
        'cta-wording',
        'Primary CTA wording',
        'Describing the free outcome will increase registrations.',
        'hero',
        [
          option('control', 'Web start', { primary: 'Start on the web' }),
          option('a', 'Free vault', { primary: 'Create my free vault' }),
        ],
      ),
      draft('hero-image', 'Hero imagery', 'A real product preview will make it easier to start.', 'hero', [
        option('control', 'Illustration', { image: 'illustration' }),
        option('a', 'Product screenshot', { image: 'vault' }),
      ]),
      draft(
        'pricing-position',
        'Pricing visibility',
        'Showing free and lifetime pricing near the hero will increase revenue per visitor.',
        'hero',
        [
          option('control', 'Pricing section', { heroPricing: false }),
          option('a', 'Early pricing', { heroPricing: true }),
        ],
        'revenue',
      ),
      draft(
        'positioning',
        'Family binder or estate companion',
        'Estate-planning traffic will respond to a companion to its existing plan.',
        'hero',
        [
          option('control', 'Family binder', {
            support:
              'Create a digital family emergency binder for the documents, accounts and instructions your family might need.',
          }),
          option('a', 'Estate companion', {
            support:
              'Give your estate plan a practical companion. Bring the people, documents and everyday instructions your family will need together.',
          }),
        ],
      ),
    ],
  }
}
