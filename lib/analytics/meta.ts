// Client-only Meta (Facebook/Instagram) pixel helpers. Every function is safe to call when
// window.fbq does not exist (ad blockers, server rendering): none of them throw or block the UI.
// It mirrors the TikTok events one to one, so Meta gets the same checkout and purchase signals.

type FbqFn = (command: string, event: string, params?: Record<string, unknown>, options?: Record<string, unknown>) => void

// TikTok event name -> Meta standard event name.
const META_EVENT: Record<string, string> = {
  CompleteRegistration: 'CompleteRegistration',
  ViewContent: 'ViewContent',
  InitiateCheckout: 'InitiateCheckout',
  CompletePayment: 'Purchase',
}

function getFbq(): FbqFn | null {
  if (typeof window === 'undefined') return null
  const fbq = (window as unknown as { fbq?: FbqFn }).fbq
  return typeof fbq === 'function' ? fbq : null
}

// Same TikTok content list -> Meta's { id, quantity } list.
function toMetaParams(params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const contents = Array.isArray(params.contents) ? (params.contents as Array<Record<string, unknown>>) : []
  if (contents.length) {
    out.content_type = 'product'
    out.content_ids = contents.map((c) => String(c.content_id ?? ''))
    out.content_name = String(contents[0].content_name ?? '')
    out.contents = contents.map((c) => ({ id: String(c.content_id ?? ''), quantity: 1 }))
  }
  if (typeof params.value === 'number' && Number.isFinite(params.value)) out.value = params.value
  if (typeof params.currency === 'string') out.currency = params.currency
  return out
}

// Pass the same event id TikTok gets: a later server-side Conversions API call can reuse it for de-duplication.
export function metaTrack(tiktokEvent: string, params: Record<string, unknown>, eventId: string): void {
  try {
    const fbq = getFbq()
    const name = META_EVENT[tiktokEvent]
    if (!fbq || !name) return
    fbq('track', name, toMetaParams(params), { eventID: eventId })
  } catch {
    // tracking must never break the page
  }
}

export function metaPage(): void {
  try {
    const fbq = getFbq()
    if (!fbq) return
    fbq('track', 'PageView')
  } catch {
    // tracking must never break the page
  }
}
