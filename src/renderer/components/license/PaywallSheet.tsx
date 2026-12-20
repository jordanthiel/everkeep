import { useEffect, useRef, type RefObject } from 'react'
import { Button } from '@renderer/components/ui/Button'
import { ApiError } from '@renderer/lib/api'
import { FREE_ATTACHMENT_CAP, FREE_ENTRY_CAP, LIFETIME_PRICE_USD } from '@shared/constants'
import type { LicenseStatus } from '@shared/types/license'
import { AccountPurchasePanel } from './AccountPurchasePanel'

interface PaywallSheetProps {
  open: boolean
  returnFocus?: RefObject<HTMLButtonElement | null>
  onClose: () => void
  title?: string
  message?: string
  onActivated?: (status: LicenseStatus) => void
}

export function PaywallSheet({ open, onClose, returnFocus, title = 'Upgrade to Everkeep Lifetime', message = `Free Everkeep includes up to ${FREE_ENTRY_CAP} entries and ${FREE_ATTACHMENT_CAP} attachments.`, onActivated }: PaywallSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!open || !element) return
    const trigger = returnFocus?.current ?? document.activeElement
    element.showModal()
    element.querySelector('h2')?.focus()
    return () => {
      element.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [open, returnFocus])
  if (!open) return null
  return <dialog ref={dialog} aria-modal="true" aria-labelledby="paywall-title"
    onCancel={event => { event.preventDefault(); onClose() }}
    onKeyDown={event => {
      if (event.key !== 'Tab') return
      const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, a[href], select:enabled, textarea:enabled'))
        .filter(item => item.getClientRects().length)
      const first = controls[0], last = controls[controls.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement?.id === 'paywall-title')) { event.preventDefault(); last?.focus() }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }}
    className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-warm-200 bg-ivory-50 p-5 text-charcoal-900 shadow-soft backdrop:bg-charcoal-900/40">
      <h2 id="paywall-title" tabIndex={-1} className="outline-none font-medium text-charcoal-900">{title}</h2>
      <p className="mt-2 text-sm text-warm-500">{message}</p>
      <p className="mt-3 text-sm">Lifetime is a one-time ${LIFETIME_PRICE_USD} payment for unlimited entries and attachments and clean exports.</p>
      <AccountPurchasePanel onKeepEditing={onClose} onActivated={status => { onActivated?.(status); onClose() }} />
      <Button className="mt-4" variant="ghost" onClick={onClose}>Close</Button>
  </dialog>
}

export function isFreemiumLimitError(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'FREEMIUM_LIMIT'
}
