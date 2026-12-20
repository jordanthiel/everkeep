import React from 'react'
import { createRoot } from 'react-dom/client'
import { FileVaultApp } from '../src/sharing/FileVaultApp'
import { client, transport } from './client'
async function start() {
  const [vaultHash, invitationQuery = ''] = location.hash.split('?')
  const match = vaultHash.match(/^#vault\/([a-f0-9-]{36})$/)
  const tokenHash = new URLSearchParams(invitationQuery).get('token_hash')
  // Remove the credential from browser history before any requests or rendering.
  if (tokenHash) history.replaceState(null, '', `${location.pathname}${location.search}${vaultHash}`)
  let linkError = ''
  if (tokenHash && match) {
    transport.setSession(null)
    try { await transport.verifyLink(tokenHash) } catch { linkError = 'This sign-in link has expired or was already used. Request an email code below to continue.' }
  }
  createRoot(document.getElementById('root')!).render(<React.StrictMode><nav aria-label="Everkeep website" style={{ padding: '16px 24px' }}><a href="/">← Everkeep home</a> · <a href="/app/">My vaults</a></nav><>{linkError && <p role="alert" style={{ padding: 24 }}>{linkError}</p>}<FileVaultApp client={client} initialVaultId={match?.[1]} /></></React.StrictMode>)
}
void start()
