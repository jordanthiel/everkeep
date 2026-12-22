import { growthVisitor, track } from '../growth/client'
import type { MouseEvent } from 'react'

function checkoutDestination(href: string) {
  const destination = href
  if (!growthVisitor()) return destination
  try {
    const url = new URL(destination)
    if (url.origin !== 'https://buy.stripe.com') return destination
    const original = url.searchParams.get('client_reference_id')
    if (original && !/^ek_[0-9a-f-]{36}$/.test(original)) return destination
    const reference = original ? original.slice(3) : crypto.randomUUID()
    url.searchParams.set('client_reference_id', 'ek_' + reference)
    track('checkout_started', { id: reference })
    return url.href
  } catch { return destination }
}

export function followCheckoutLink(event: Pick<MouseEvent<HTMLAnchorElement>, 'defaultPrevented'|'button'|'type'|'currentTarget'>, href: string) {
  if (event.defaultPrevented || event.button !== (event.type === 'auxclick' ? 1 : 0)) return
  event.currentTarget.href = checkoutDestination(href)
}

export function openVaultCheckout(href: string): boolean {
  if (new URL(href).origin !== 'https://buy.stripe.com') throw new Error('Checkout is unavailable.')
  // With noopener, window.open returns null even on success. Detach the empty
  // tab before navigating under the vault document's no-referrer policy.
  const tab = window.open('about:blank', '_blank')
  if (!tab) return false
  tab.opener = null
  tab.location.replace(checkoutDestination(href))
  return true
}
