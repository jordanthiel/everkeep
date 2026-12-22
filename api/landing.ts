import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { type Experience, marketingPage, validId } from '../supabase/functions/_shared/sharing/growth/model'
import { renderLanding } from '../website/src/growth/document'
let shell: Promise<string> | undefined
export default async function landing(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || '/', 'https://www.useeverkeep.com')
  const page = marketingPage(url.searchParams.get('landingPath') || url.pathname)
  if (!page || !['GET', 'HEAD'].includes(req.method || '')) {
    res.statusCode = 404
    res.end()
    return
  }
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Vary', 'Cookie, Sec-GPC, DNT')
  try {
    const template =
      await (shell ??= readFile(resolve('website/dist/landing-shell.html'), 'utf8').catch((e) => {
        shell = undefined
        throw e
      }))
    const endpoint = template.match(/name="growth-api" content="([^"]+)"/)?.[1]
    const checkout = template.match(/name="everkeep-checkout" content="([^"]+)"/)?.[1]
    if (!checkout) throw new Error('Missing build configuration')
    const cookie = req.headers.cookie?.match(/(?:^|;\s*)ek_growth=([^;]+)/)?.[1]
    const visitor = req.headers['sec-gpc'] !== '1' && req.headers.dnt !== '1' && validId(cookie)
      ? cookie
      : undefined
    let exp: Experience = { patch: {}, exposures: [] }
    if (endpoint) {
      try {
        const r = await fetch(endpoint + '/api/growth/experience', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ page, visitor }),
          signal: AbortSignal.timeout(650),
        })
        if (r.ok) exp = await r.json()
      } catch { /* Serve the reviewed control if the configuration service is slow. */ }
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(req.method === 'HEAD' ? undefined : renderLanding(template, page, checkout, exp))
  } catch {
    res.statusCode = 307
    res.setHeader('Location', '/growth-fallback/' + (page === '/' ? 'home' : page.slice(1)) + '.html')
    res.end()
  }
}
