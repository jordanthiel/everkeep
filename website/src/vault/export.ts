import JSZip from 'jszip'
import type { SharedVaultView } from '../../../src/shared/sharing'
import { transport } from './api'

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

// Keep filenames and user content out of executable markup. Numbers prevent path
// traversal and collisions, including case-insensitive duplicates on macOS.
export async function exportVault(view: SharedVaultView) {
  const zip = new JSZip()
  if ('ownerPlan' in view && view.ownerPlan) zip.file('owner-plan.json', JSON.stringify(view.ownerPlan, null, 2))
  const articles: string[] = []
  let count = 0
  for (const record of view.records) {
    const lines = Object.values(record.fields).filter(field => field.value).map(field =>
      `<dt>${escape(field.label)}</dt><dd>${escape(field.value)}</dd>`)
    for (const file of record.attachments) {
      const response = await transport.fetch(`/vaults/${view.id}/records/${record.id}/attachments/${file.id}`, { signal: AbortSignal.timeout(120000) })
      if (!response.ok) throw new Error('A file could not be retrieved. Refresh your vault and try again. No partial archive was saved.')
      const bytes = await response.arrayBuffer()
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('')
      if (hash !== file.checksum) throw new Error('An attachment could not be verified. No partial archive was saved.')
      const path = `attachments/${++count}-${file.name.replace(/[^A-Za-z0-9._-]/g, '_').slice(-110)}`
      zip.file(path, bytes)
      lines.push(`<dt>Attachment</dt><dd>${escape(file.name)} · <code>${path}</code></dd>`)
    }
    articles.push(`<article><small>${escape(record.section)}</small><h2>${escape(record.title)}</h2><dl>${lines.join('')}</dl></article>`)
  }
  zip.file('index.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>Everkeep · Offline copy</title>
    <style>body{max-width:44rem;margin:2rem auto;padding:0 1rem;font:16px/1.55 system-ui;color:#263c31;overflow-wrap:anywhere}h1,h2{font-family:Georgia,serif;margin:.3em 0}article{padding:1.4rem 0;border-top:1px solid #bbb}dt{font-weight:bold}dd{margin:0 0 1rem;white-space:pre-wrap}small{color:#545c55}</style></head>
    <body><small>EVERKEEP · PERSONAL COPY</small><h1>${escape(view.name)}</h1><p>Saved ${new Date().toISOString().slice(0, 10)}. This copy is unencrypted. Keep it somewhere private. Files are in the attachments folder when present.</p>${articles.join('')}</body></html>`)
  const blob = await zip.generateAsync({ type: 'blob' })
  if (!transport.session) return
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `Everkeep-${new Date().toISOString().slice(0,10)}.zip`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
