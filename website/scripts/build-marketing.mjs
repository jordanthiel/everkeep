// Emit readable HTML for crawlers and comparison pages, without a runtime server.
import { build } from 'esbuild'
import { loadEnv } from 'vite'
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'
import { writeFile, readFile, mkdir, rm } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const modeIndex = process.argv.indexOf('--mode')
const mode = modeIndex >= 0 ? process.argv[modeIndex + 1] : 'production'
const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('VITE_'))), PROD: false, MODE: mode }
const bundlePath = resolve('node_modules/.tmp/marketing-ssr.mjs')
await mkdir(resolve('node_modules/.tmp'), { recursive: true })
await build({ stdin: { contents: "export { ConsentPrompt, ConsentSettings } from './src/growth/Consent'; export { renderLanding } from './src/growth/document'; export { pages } from '../supabase/functions/_shared/sharing/growth/model'; export { default as App } from './src/App'; export { comparisons } from './src/content/comparisons'", resolveDir: process.cwd(), loader: 'tsx' }, outfile: bundlePath, bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic', define: { 'import.meta.env': JSON.stringify(env) } })
try {
  const { App, ConsentPrompt, ConsentSettings, renderLanding, pages, comparisons } = await import(pathToFileURL(bundlePath).href)
  const origin = 'https://www.useeverkeep.com'
  const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
  const schema = value => `<script type="application/ld+json">${JSON.stringify(value).replace(/</g, '\\u003c')}</script>`
  const faqSchema = faqs => ({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faqs.map(([question, answer]) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } })) })
  const api=env.VITE_SHARING_ENDPOINT || env.VITE_SHARING_API_URL || ''
  const pay=env.VITE_STRIPE_PAYMENT_LINK || 'https://buy.stripe.com/test_everkeep_lifetime'
  const commit = process.env.VERCEL_GIT_COMMIT_SHA || ''
  const revision = /^[0-9a-f]{40}$/.test(commit) ? '<meta name="everkeep-release" content="' + commit + '"/>' : ''
  const template=(await readFile('dist/index.html','utf8')).replace('</head>', revision + '<meta name="growth-api" content="'+escape(api)+'"/><meta name="everkeep-checkout" content="'+escape(pay)+'"/></head>')
  await writeFile('dist/landing-shell.html',template)
  await mkdir('.server', { recursive: true })
  await build({
    entryPoints: ['server/landing.ts'],
    outfile: '.server/landing.cjs',
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    jsx: 'automatic',
    minify: true,
    define: {
      LANDING_SHELL: JSON.stringify(template),
      SHARING_ENDPOINT: JSON.stringify(api),
      CHECKOUT_LINK: JSON.stringify(pay),
      'process.env.NODE_ENV': '"production"',
    },
  })
  await mkdir('dist/growth-fallback',{recursive:true})
  for(const path of pages){
    const html=renderLanding(template,path,pay)
    const slug=path==='/'?'home':path.slice(1)
    await writeFile('dist/growth-fallback/'+slug+'.html',html)
    // On Vercel the public route must reach the assignment handler before any
    // static index is resolved. Other static hosts can serve all six controls.
    if(process.env.VERCEL!=='1'){
      const dir='dist'+(path==='/'?'':path)
      await mkdir(dir,{recursive:true})
      await writeFile(dir+'/index.html',html)
    }
  }
  if(process.env.VERCEL==='1')await rm('dist/index.html')
  await mkdir('dist/buy/success',{recursive:true})
  await writeFile('dist/buy/success/index.html',template.replace('<!--landing-head-->','<title>Purchase confirmation | Everkeep</title><meta name="robots" content="noindex">').replace('<div id="root"></div>',()=>'<div id="root">'+renderToString(createElement(App,{path:'/buy/success'}))+'</div>'))
  const entryScript=template.match(/<script type="module"[^>]*><\/script>/)?.[0] || ''
  const footer = `<footer><nav aria-label="Compare Everkeep">${comparisons.map(page => `<a href="/vs/${page.slug}">${escape(page.title)}</a>`).join('')}<a href="/refunds">Refund terms</a><a href="mailto:support@useeverkeep.com">Support</a><a href="#analytics-settings">Analytics settings</a></nav><p>Everkeep organizes information. It does not create legal documents or provide legal, tax, or financial advice.</p>${renderToString(createElement(ConsentSettings))}</footer>`
  const pageHtml = (path, title, description, body, structured = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} | Everkeep</title><meta name="description" content="${escape(description)}"><link rel="canonical" href="${origin}${path}"><meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(description)}"><meta property="og:type" content="website"><meta property="og:url" content="${origin}${path}"><meta property="og:image" content="${origin}/og-image.png"><meta property="og:image:alt" content="Everkeep: a private desktop emergency binder for your family"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${origin}/og-image.png"><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/marketing.css">${structured}</head><body data-static-marketing="true" data-page="${path}"><header><a href="/" class="brand">Everkeep</a><nav aria-label="Main"><a href="/#pricing">Pricing</a><a href="/#privacy">Privacy</a><a href="/app/" data-event="primary_cta_clicked">Create my free vault</a></nav></header><main>${body}${renderToString(createElement(ConsentPrompt))}</main>${footer}${entryScript}</body></html>`
  for (const page of comparisons) {
    const faqs = page.faqs.map(([question, answer]) => `<h3>${escape(question)}</h3><p>${escape(answer)}</p>`).join('')
    const body = `<p class="eyebrow">Choosing an emergency binder</p><h1>${escape(page.title)}</h1><p class="intro">${escape(page.intro)}</p>${page.sections.map(([title, content]) => `<section><h2>${escape(title)}</h2><p>${escape(content)}</p></section>`).join('')}<p class="source">Competitor details checked October 2, 2026. <a href="${page.source}">${escape(page.sourceLabel)}</a>${page.extraSource ? ` · <a href="${page.extraSource}">Local Legacy Vault FAQ</a>` : ''}. Offers can change; check the source before buying. Everkeep is independent of these products.</p><section><h2>Common questions</h2>${faqs}</section><a class="button" data-event="primary_cta_clicked" href="/app/">Create my free vault</a>`
    await mkdir(`dist/vs/${page.slug}`, { recursive: true })
    await writeFile(`dist/vs/${page.slug}/index.html`, pageHtml(`/vs/${page.slug}`, page.title, page.description, body, schema(faqSchema(page.faqs))))
  }
  await mkdir('dist/refunds', { recursive: true })
  await writeFile('dist/refunds/index.html', pageHtml('/refunds', '30-day money-back guarantee', 'How to request a full refund for Everkeep Lifetime within 30 days of purchase.', '<h1>30-day money-back guarantee</h1><p class="intro">If your family would not use Everkeep, email us for a full refund within 30 days of your Lifetime purchase.</p><h2>Request a refund</h2><p>Email <a href="mailto:support@useeverkeep.com">support@useeverkeep.com</a> from your checkout email, or include your Stripe receipt so we can find the purchase. Do not send vault files or private household information.</p><p>We refund the full purchase price to the original payment method. Your bank or payment provider controls when the refund appears.</p><h2>Your information stays yours</h2><p>A refund removes paid Lifetime features. Your existing local vault stays readable and exportable on the free tier.</p><a class="button" href="/#pricing">Back to pricing</a>'))
  const paths = [...pages, ...comparisons.map(page => `/vs/${page.slug}`), '/refunds']
  await writeFile('dist/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map(path => `<url><loc>${origin}${path}</loc></url>`).join('')}</urlset>\n`)
  await writeFile('dist/robots.txt', `User-agent: *\nAllow: /\nDisallow: /app/\nDisallow: /share/\nDisallow: /admin/\nDisallow: /growth-fallback/\nDisallow: /landing-shell.html\nDisallow: /buy/success\nSitemap: ${origin}/sitemap.xml\n`)
  await writeFile('dist/llms.txt', `# Everkeep\n\nHousehold and estate organizer with encrypted web vaults and a local desktop option. Information checked October 2, 2026.\n\n- [Home](${origin}/): Web, macOS and Windows, free tier with 5 entries and 5 attachments; Lifetime $79 one time.\n- [Refund terms](${origin}/refunds): 30-day money-back guarantee.\n${comparisons.map(page => `- [${page.title}](${origin}/vs/${page.slug}): ${page.description}`).join('\n')}\n\nSaved HTML packets open offline without an app or account and exclude attachments. Hosted and access-controlled sharing require the online service. Everkeep does not create legal documents.\n`)
} finally {
  await rm(bundlePath, { force: true })
}
