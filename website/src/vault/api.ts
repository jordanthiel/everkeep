import { client, request, transport } from '../../../sharing/client'
import { SharingRequestError } from '../../../src/shared/sharingTransport'
import type { SharedVaultView } from '../../../src/shared/sharing'
import type { WebChange } from '../../../supabase/functions/_shared/sharing/webVault'

export { client, request, transport }
export function explain(error: unknown) {
  if (error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')) {
    return 'We couldn’t reach Everkeep. Check your connection and try again.'
  }
  return error instanceof Error ? error.message.replace(/^\[\d+\] /, '') : 'Something went wrong. Try again.'
}

export async function save(view: SharedVaultView, change: WebChange, file?: File): Promise<SharedVaultView> {
  const path = `/vaults/${view.id}/web`
  const input = { baseRevision: view.revision, change }
  if (!file) return request(path, 'PUT', input)
  const body = new FormData()
  body.set('input', JSON.stringify(input))
  body.set('file', file)
  const response = await transport.fetch(path, { method: 'PUT', body, signal: AbortSignal.timeout(120000) })
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}))
    throw new SharingRequestError(problem.error || 'Could not save the file. Try a smaller file or check your connection.', response.status)
  }
  return response.json()
}
