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
const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('VITE_'))), PROD: false }
const bundlePath = resolve('node_modules/.tmp/marketing-ssr.mjs')
await mkdir(resolve('node_modules/.tmp'), { recursive: true })
await build({ stdin: { contents: "export { default as App } from './src/App'; export { pricingFaqs } from './src/content/trust'; export { comparisons } from './src/content/comparisons'", resolveDir: process.cwd(), loader: 'tsx' }, outfile: bundlePath, bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic', define: { 'import.meta.env': JSON.stringify(env) } })
try {
  const { App, pricingFaqs, comparisons } = await import(pathToFileURL(bundlePath).href)
  const origin = 'https://www.useeverkeep.com'
  const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
  const schema = value => `<script type="application/ld+json">${JSON.stringify(value).replace(/</g, '\\u003c')}</script>`
  const faqSchema = faqs => ({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faqs.map(([question, answer]) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } })) })
  const product = { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Everkeep', applicationCategory: 'LifestyleApplication', operatingSystem: 'Web, macOS, Windows', url: origin, description: 'A family organizer with encrypted web storage and a local desktop option.', offers: { '@type': 'Offer', price: '79', priceCurrency: 'USD', url: `${origin}/#pricing` } }
  const organization = { '@context': 'https://schema.org', '@type': 'Organization', name: 'Everkeep', url: origin, logo: `${origin}/icon.png`, email: 'support@useeverkeep.com', sameAs: ['https://github.com/jordanthiel/everkeep'] }
  let index = await readFile('dist/index.html', 'utf8')
  index = index.replace('<div id="root"></div>', () => `<div id="root">${renderToString(createElement(App))}</div>`)
  index = index.replace('</head>', `${schema(organization)}${schema(product)}${schema(faqSchema(pricingFaqs.map(faq => [faq.question, faq.answer])))}\n</head>`)
  await writeFile('dist/index.html', index)
  const footer = `<footer><nav aria-label="Compare Everkeep">${comparisons.map(page => `<a href="/vs/${page.slug}">${escape(page.title)}</a>`).join('')}<a href="/refunds">Refund terms</a><a href="mailto:support@useeverkeep.com">Support</a></nav><p>Everkeep organizes information. It does not create legal documents or provide legal, tax, or financial advice.</p></footer>`
  const pageHtml = (path, title, description, body, structured = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} | Everkeep</title><meta name="description" content="${escape(description)}"><link rel="canonical" href="${origin}${path}"><meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(description)}"><meta property="og:type" content="website"><meta property="og:url" content="${origin}${path}"><meta property="og:image" content="${origin}/og-image.png"><meta property="og:image:alt" content="Everkeep: a private desktop emergency binder for your family"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${origin}/og-image.png"><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/marketing.css">${structured}</head><body><header><a href="/" class="brand">Everkeep</a><nav aria-label="Main"><a href="/#pricing">Pricing</a><a href="/#privacy">Privacy</a><a href="/#download">Download free</a></nav></header><main>${body}</main>${footer}</body></html>`
  for (const page of comparisons) {
    const faqs = page.faqs.map(([question, answer]) => `<h3>${escape(question)}</h3><p>${escape(answer)}</p>`).join('')
    const body = `<p class="eyebrow">Choosing an emergency binder</p><h1>${escape(page.title)}</h1><p class="intro">${escape(page.intro)}</p>${page.sections.map(([title, content]) => `<section><h2>${escape(title)}</h2><p>${escape(content)}</p></section>`).join('')}<p class="source">Competitor details checked October 2, 2026. <a href="${page.source}">${escape(page.sourceLabel)}</a>${page.extraSource ? ` · <a href="${page.extraSource}">Local Legacy Vault FAQ</a>` : ''}. Offers can change; check the source before buying. Everkeep is independent of these products.</p><section><h2>Common questions</h2>${faqs}</section><a class="button" href="/#download">Try Everkeep free</a>`
    await mkdir(`dist/vs/${page.slug}`, { recursive: true })
    await writeFile(`dist/vs/${page.slug}/index.html`, pageHtml(`/vs/${page.slug}`, page.title, page.description, body, schema(faqSchema(page.faqs))))
  }
  await mkdir('dist/refunds', { recursive: true })
  await writeFile('dist/refunds/index.html', pageHtml('/refunds', '30-day money-back guarantee', 'How to request a full refund for Everkeep Lifetime within 30 days of purchase.', '<h1>30-day money-back guarantee</h1><p class="intro">If your family would not use Everkeep, email us for a full refund within 30 days of your Lifetime purchase.</p><h2>Request a refund</h2><p>Email <a href="mailto:support@useeverkeep.com">support@useeverkeep.com</a> from your checkout email, or include your Stripe receipt so we can find the purchase. Do not send vault files or private household information.</p><p>We refund the full purchase price to the original payment method. Your bank or payment provider controls when the refund appears.</p><h2>Your information stays yours</h2><p>A refund removes paid Lifetime features. Your existing local vault stays readable and exportable on the free tier.</p><a class="button" href="/#pricing">Back to pricing</a>'))
  const paths = ['/', ...comparisons.map(page => `/vs/${page.slug}`), '/refunds']
  await writeFile('dist/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map(path => `<url><loc>${origin}${path}</loc></url>`).join('')}</urlset>\n`)
  await writeFile('dist/robots.txt', `User-agent: *\nAllow: /\nDisallow: /app/\nDisallow: /share/\nDisallow: /buy/success\nSitemap: ${origin}/sitemap.xml\n`)
  await writeFile('dist/llms.txt', `# Everkeep\n\nHousehold and estate organizer with encrypted web vaults and a local desktop option. Information checked October 2, 2026.\n\n- [Home](${origin}/): Web, macOS and Windows, free tier with 5 entries and 5 attachments; Lifetime $79 one time.\n- [Refund terms](${origin}/refunds): 30-day money-back guarantee.\n${comparisons.map(page => `- [${page.title}](${origin}/vs/${page.slug}): ${page.description}`).join('\n')}\n\nSaved HTML packets open offline without an app or account and exclude attachments. Hosted and access-controlled sharing require the online service. Everkeep does not create legal documents.\n`)
} finally {
  await rm(bundlePath, { force: true })
}
