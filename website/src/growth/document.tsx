import { renderToString } from 'react-dom/server'
import { LandingPage } from './LandingPage'
import { landingFor } from '../content/landings'
import type { Experience, Page } from '../../../supabase/functions/_shared/sharing/growth/model'
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const data = (x: unknown) => JSON.stringify(x).replace(/</g, '\\u003c')
export function renderLanding(
  template: string,
  page: Page,
  checkoutUrl: string,
  exp: Experience = { patch: {}, exposures: [] },
) {
  const p = landingFor(page, exp.patch), origin = 'https://www.useeverkeep.com', url = origin + page
  const head = '<title>' + esc(p.title) + '</title><link rel="canonical" href="' + url +
    '"/><meta name="description" content="' + esc(p.description) +
    '"/><meta property="og:type" content="website"/><meta property="og:url" content="' + url +
    '"/><meta property="og:title" content="' + esc(p.socialTitle) +
    '"/><meta property="og:description" content="' + esc(p.description) +
    '"/><meta property="og:image" content="' + origin + p.socialImage +
    '"/><meta name="twitter:card" content="summary_large_image"/><meta name="twitter:title" content="' +
    esc(p.socialTitle) + '"/><meta name="twitter:description" content="' + esc(p.description) + '"/>'
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [{
      '@type': 'SoftwareApplication',
      name: 'Everkeep',
      operatingSystem: 'Web, macOS, Windows',
      applicationCategory: 'LifestyleApplication',
      offers: { '@type': 'Offer', price: 79, priceCurrency: 'USD' },
    }, {
      '@type': 'FAQPage',
      mainEntity: p.faqs.map(([name, text]) => ({
        '@type': 'Question',
        name,
        acceptedAnswer: { '@type': 'Answer', text },
      })),
    }],
  }
  return template.replace(
    '<!--landing-head-->',
    () => head + '<script type="application/ld+json">' + data(schema) + '</script>',
  ).replace(
    '<div id="root"></div>',
    () =>
      '<div id="root">' + renderToString(<LandingPage p={p} checkoutUrl={checkoutUrl} />) +
      '</div><script id="growth-experience" type="application/json">' + data(exp) + '</script>',
  )
}
