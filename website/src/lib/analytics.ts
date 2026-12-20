import { AnalyticsBrowser } from '@segment/analytics-next'

type MarketingEvent = 'website_viewed' | 'download_clicked' | 'checkout_started' | 'checkout_return_viewed' | 'demo_started' | 'demo_completed'
type Properties = { download_platform?: 'mac' | 'windows'; architecture?: 'arm64' | 'x64'; placement?: 'hero' | 'footer'; price_usd?: number }
// Only campaign tags are retained; arbitrary query parameters never leave the site.
const campaign = { name: '', source: '', medium: '' }
try {
  const params = new URLSearchParams(window.location.search)
  campaign.name = params.get('utm_campaign')?.slice(0, 100) ?? ''
  campaign.source = params.get('utm_source')?.slice(0, 100) ?? ''
  campaign.medium = params.get('utm_medium')?.slice(0, 100) ?? ''
} catch { /* No attribution when browser context is unavailable. */ }
let analytics: AnalyticsBrowser | undefined
const writeKey = import.meta.env.VITE_SEGMENT_WRITE_KEY?.trim()
// Development only sends events when explicitly enabled with a test source key.
if (writeKey && (import.meta.env.PROD || import.meta.env.VITE_ANALYTICS_IN_DEV === 'true')) {
  try {
    analytics = AnalyticsBrowser.load({ writeKey }, { integrations: { 'Segment.io': { deliveryStrategy: { strategy: 'standard', config: { keepalive: true } } } } })
    void analytics.catch(() => { /* Tracking must not block the website. */ })
  } catch { /* Tracking is best effort. */ }
}

export function trackMarketing(event: MarketingEvent, properties: Properties = {}): void {
  if (!analytics) return
  try {
    const path = window.location.pathname.endsWith('/buy/success') ? '/buy/success' : '/'
    const url = `${window.location.origin}${path}`
    let referrer = ''
    try { referrer = document.referrer ? new URL(document.referrer).origin : '' } catch { /* Invalid referrer. */ }
    void analytics.track(event, { ...properties, platform: 'web' }, {
      // Strip query strings, fragments and Stripe session IDs from automatic page context.
      context: { page: { path, url, title: 'Everkeep', search: '', referrer }, campaign }
    }).catch(() => {})
  } catch { /* Never interrupt navigation or downloads. */ }
}

export function trackWebsiteVisit(): void {
  trackMarketing(window.location.pathname.endsWith('/buy/success') ? 'checkout_return_viewed' : 'website_viewed')
}
