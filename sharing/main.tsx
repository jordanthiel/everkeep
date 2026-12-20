import React from 'react'
import { createRoot } from 'react-dom/client'
import { FolderClosed } from 'lucide-react'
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
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <div className="ek-portal">
        <header className="ek-portal-header">
          <nav aria-label="Everkeep website">
            <a className="ek-wordmark" href="/" aria-label="Everkeep home">Everkeep</a>
            <a className="ek-my-vaults" href="/app/"><FolderClosed size={17} aria-hidden="true" />My vaults</a>
          </nav>
        </header>
        {linkError && <div className="ek-link-notice ek-sharing"><p className="ek-error" role="alert">{linkError}</p></div>}
        <FileVaultApp client={client} initialVaultId={match?.[1]} />
      </div>
    </React.StrictMode>
  )
}
void start()
