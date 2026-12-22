'use strict'

const pages = new Set(['/', '/family', '/estate-planning', '/legacy', '/household', '/emergency-binder'])

module.exports = async function landing(request, response) {
  const url = new URL(request.url || '/', 'https://www.useeverkeep.com')
  const page = url.searchParams.get('landingPath') || url.pathname
  if (!pages.has(page) || (request.method !== 'GET' && request.method !== 'HEAD')) {
    response.statusCode = 404
    return response.end()
  }

  response.setHeader('Cache-Control', 'private, no-store')
  response.setHeader('Vary', 'Cookie, Sec-GPC, DNT')
  try {
    // Load inside the handler so a missing build artifact still serves the control.
    const { pageHtml } = require('../website/.server/landing.cjs')
    const html = request.method === 'HEAD' ? undefined : await pageHtml(page, request.headers)
    response.setHeader('X-Everkeep-Renderer', 'server')
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(html)
  } catch (error) {
    console.error('Landing renderer unavailable', error.code || error.name)
    const slug = page === '/' ? 'home' : page.slice(1)
    const path = '/growth-fallback/' + slug + '.html'
    response.setHeader('X-Everkeep-Renderer', 'static-fallback')
    // Preserve the public URL in production. The static asset does not route through this function.
    if (process.env.VERCEL_ENV === 'production') {
      try {
        const control = await fetch('https://www.useeverkeep.com' + path, {
          redirect: 'error', signal: AbortSignal.timeout(2500),
        })
        if (control.ok && control.headers.get('content-type')?.includes('text/html')) {
          const html = await control.text()
          response.setHeader('Content-Type', 'text/html; charset=utf-8')
          return response.end(request.method === 'HEAD' ? undefined : html)
        }
      } catch { /* The CDN can still serve the static page directly. */ }
    }
    response.setHeader('Location', path)
    response.statusCode = 307
    response.end()
  }
}
