'use client'

import { useEffect } from 'react'
import { CheckoutContent } from '@/components/checkout-content'

// The checkout page shown as a popup over the free report. Full screen on phones, scrolls inside.
export function CheckoutPopup({ open, onClose, submissionId, via, luckyElement }: { open: boolean; onClose: () => void; submissionId: string; via?: 'paypal' | 'card'; luckyElement?: string | null }) {
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      role="dialog"
      aria-modal="true"
      aria-label="Checkout"
    >
      <div className="h-[90vh] w-[94vw] max-w-md overflow-y-auto overscroll-contain rounded-2xl bg-white">
        <CheckoutContent submissionId={submissionId} embedded onClose={onClose} via={via} luckyElement={luckyElement} />
      </div>
    </div>
  )
}
