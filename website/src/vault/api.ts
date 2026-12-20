import { client, request, transport } from '../../../sharing/client'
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
  return transport.saveWebRecord(view.id, { baseRevision: view.revision, change }, file)
}
