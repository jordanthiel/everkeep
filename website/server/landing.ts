import type { IncomingHttpHeaders } from 'node:http'
import { type Experience, type Page, validId } from '../../supabase/functions/_shared/sharing/growth/model'
import { renderLanding } from '../src/growth/document'

// The website build compiles the matching asset URLs, HTML shell and renderer together.
declare const LANDING_SHELL: string
declare const SHARING_ENDPOINT: string
declare const CHECKOUT_LINK: string

export async function pageHtml(page: Page, headers: IncomingHttpHeaders) {
  const cookie = headers.cookie?.match(/(?:^|;\s*)ek_growth=([^;]+)/)?.[1]
  const visitor = headers['sec-gpc'] !== '1' && headers.dnt !== '1' && validId(cookie) ? cookie : undefined
  let experience: Experience = { patch: {}, exposures: [] }
  if (SHARING_ENDPOINT) {
    try {
      const reply = await fetch(SHARING_ENDPOINT + '/api/growth/experience', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ page, visitor }),
        signal: AbortSignal.timeout(650),
      })
      if (reply.ok) experience = await reply.json()
    } catch { /* Keep the reviewed design when the configuration service is unavailable. */ }
  }
  return renderLanding(LANDING_SHELL, page, CHECKOUT_LINK, experience)
}
