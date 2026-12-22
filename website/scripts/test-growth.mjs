// Run against the actual Vite production output. No outbound services or billing credentials are used.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { access, copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
const repo = resolve(import.meta.dirname, '../..')
const output = resolve(repo, 'website/dist')
const tmp = await mkdtemp(join(tmpdir(), 'everkeep-growth-test-'))
const api = join(tmp, 'api')
const server = join(tmp, 'website/.server')
await mkdir(api)
await mkdir(server, { recursive: true })
await copyFile(join(repo, 'api/landing.js'), join(api, 'landing.js'))
await copyFile(join(repo, 'website/.server/landing.cjs'), join(server, 'landing.cjs'))
const { default: handle } = await import(pathToFileURL(join(api, 'landing.js')).href)
const original = globalThis.fetch
after(async () => {
  globalThis.fetch = original
  await rm(tmp, { recursive: true, force: true })
})
const entryFor = (path) =>
  process.env.VERCEL === '1'
    ? join(output, 'growth-fallback', (path === '/' ? 'home' : path.slice(1)) + '.html')
    : join(output, path, 'index.html')
const paths = ['/', '/family', '/estate-planning', '/legacy', '/household', '/emergency-binder']
test('all six fast static pages have complete markup, unique canonicals, valid CTAs and local image assets', async () => {
  const titles = new Set()
  for (const path of paths) {
    const html = await readFile(entryFor(path), 'utf8')
    assert.equal((html.match(/<h1\b/g) || []).length, 1)
    assert.ok(html.includes('rel="canonical" href="https://www.useeverkeep.com' + path + '"'))
    assert.match(html, /data-event="primary_cta_clicked" href="\/app\/"/)
    assert.match(html, /data-event="secondary_cta_clicked" href="#demo"/)
    assert.match(html, /data-checkout="yes" href="https:\/\/buy\.stripe\.com\//)
    for (const [, hash] of html.matchAll(/href="#([\w-]+)"/g)) {
      assert.ok(html.includes('id="' + hash + '"'), hash)
    }
    for (const [, src] of html.matchAll(/(?:src|srcSet)="(\/preview\/[^"]+)"/gi)) {
      await access(join(output, src))
    }
    titles.add(html.match(/<title>(.*?)<\/title>/)[1])
    assert.ok(!html.includes('cdn.segment.com') && !html.includes('fonts.googleapis.com'))
  }
  assert.equal(titles.size, paths.length)
  for (const path of paths) {
    const fallback = join(output, 'growth-fallback', (path === '/' ? 'home' : path.slice(1)) + '.html')
    await access(fallback)
    if (process.env.VERCEL === '1') await assert.rejects(access(join(output, path, 'index.html')))
  }
  for (const path of ['/vs/trustworthy', '/vs/local-legacy-vault', '/vs/nokbox', '/refunds']) {
    const html = await readFile(join(output, path, 'index.html'), 'utf8')
    assert.ok(html.includes('data-static-marketing="true"') && html.includes('id="analytics-settings"'))
    assert.ok(html.includes('data-event="primary_cta_clicked"'))
  }
  const purchased = await readFile(join(output, 'buy/success/index.html'), 'utf8')
  assert.ok(purchased.includes('Your purchase follows your email'))
  const admin = await readFile(join(output, 'admin/growth/index.html'), 'utf8')
  assert.ok(admin.includes('noindex') && !admin.includes('growth_visitors'))
})
test('the normal hosting handler assigns before first paint, respects privacy headers and safely falls back', async () => {
  let sent
  globalThis.fetch = async (_, options) => {
    sent = JSON.parse(options.body)
    return Response.json({ patch: sent.visitor ? { headline: 'A private first paint' } : {}, exposures: [] })
  }
  async function render(headers = {}) {
    const h = {}
    let body = '', code
    await handle({ url: '/api/landing?landingPath=/family', method: 'GET', headers }, {
      setHeader: (k, v) => {
        h[k] = v
      },
      set statusCode(v) {
        code = v
      },
      end: (v) => {
        body = v || ''
      },
    })
    return { body, h, code }
  }
  const cookie = 'ek_growth=abb1efde-1153-450b-840a-25eb7ce506de'
  const personal = await render({ cookie })
  assert.match(personal.body, /<h1[^>]*>A private first paint<\/h1>/)
  assert.equal(personal.h['Cache-Control'], 'private, no-store')
  assert.equal(personal.h['X-Everkeep-Renderer'], 'server')
  assert.ok(!personal.body.includes(cookie.split('=')[1]))
  const denied = await render({ cookie, 'sec-gpc': '1' })
  assert.ok(!sent.visitor)
  assert.ok(!denied.body.includes('A private first paint'))
  globalThis.fetch = async () => {
    throw Error('offline')
  }
  assert.match((await render({ cookie })).body, /<h1[^>]*>Give your family a place/)
})
test('a cold function without its renderer redirects to a working static page', async () => {
  const empty = join(tmp, 'incomplete/api')
  await mkdir(empty, { recursive: true })
  await copyFile(join(repo, 'api/landing.js'), join(empty, 'landing.js'))
  const { default: incomplete } = await import(pathToFileURL(join(empty, 'landing.js')).href)
  const headers = {}
  const res = { setHeader: (k,v) => { headers[k] = v }, end() {}, statusCode: 200 }
  await incomplete({ url: '/api/landing?landingPath=/family', method: 'GET', headers: {} }, res)
  assert.equal(res.statusCode, 307)
  assert.equal(headers.Location, '/growth-fallback/family.html')
  await access(join(output, headers.Location))
  const previousEnvironment = process.env.VERCEL_ENV
  try {
    process.env.VERCEL_ENV = 'production'
    globalThis.fetch = async (url) => {
      assert.equal(String(url), 'https://www.useeverkeep.com/growth-fallback/family.html')
      return new Response(await readFile(join(output, headers.Location)), { headers: { 'Content-Type': 'text/html' } })
    }
    let html
    const live = { setHeader() {}, end(body) { html = body }, statusCode: 200 }
    await incomplete({ url: '/family', method: 'GET', headers: {} }, live)
    assert.equal(live.statusCode, 200)
    assert.ok(html.includes('data-event="primary_cta_clicked"'))
  } finally {
    if (previousEnvironment === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = previousEnvironment
    globalThis.fetch = original
  }
})
test('measures the initial homepage transfer and checks the shared CSS breakpoints', async (t) => {
  const html = await readFile(entryFor('/'), 'utf8')
  const initial = new Set(
    Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g), (m) => m[1]),
  )
  const totals = { html: gzipSync(html).length, js: 0, css: 0 }
  for (const asset of initial) {
    const b = await readFile(join(output, asset))
    totals[asset.endsWith('.js') ? 'js' : 'css'] += gzipSync(b).length
    if (asset.endsWith('.css')) {
      assert.match(b.toString(), /750px/)
      assert.match(b.toString(), /520px/)
      assert.match(b.toString(), /prefers-reduced-motion/)
    }
  }
  t.diagnostic(JSON.stringify({ ...totals, total: totals.js + totals.css + totals.html, baseline: 93381 }))
  assert.ok(totals.js + totals.css + totals.html < 93381)
})
