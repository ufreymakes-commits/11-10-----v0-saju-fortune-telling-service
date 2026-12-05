'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

type Coupon = { status: 'issued'; code: string; expiresAt?: string; shopUrl: string } | { status: 'pending'; message: string }

// Ultimate buyers only. When the paid report opens, the coupon slides out of the "Memo" tab on the right edge like a
// genie out of a lamp. Closing it sucks it back into the tab, which stays one tap away.
export function BraceletCoupon({ submissionId }: { submissionId: string }) {
  const seenKey = `bracelet-coupon-seen:${submissionId}`
  const [open, setOpen] = useState(false)
  const [coupon, setCoupon] = useState<Coupon | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [copied, setCopied] = useState(false)
  const tabRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const requested = useRef(false)
  const closing = useRef(false)

  const load = useCallback(async () => {
    if (requested.current && coupon) return
    requested.current = true
    setLoading(true)
    setFailed(false)
    try {
      const res = await fetch('/api/bracelet/coupon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ submissionId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'failed')
      setCoupon(data as Coupon)
    } catch {
      requested.current = false
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [submissionId, coupon])

  const show = useCallback(() => {
    closing.current = false
    setOpen(true)
    void load()
  }, [load])

  // Offset from the panel's centre to the Memo tab's centre: where the genie comes out of and goes back into.
  const genieKeyframes = () => {
    const tab = tabRef.current?.getBoundingClientRect()
    const panel = panelRef.current?.getBoundingClientRect()
    if (!tab || !panel) return null
    const dx = tab.left + tab.width / 2 - (panel.left + panel.width / 2)
    const dy = tab.top + tab.height / 2 - (panel.top + panel.height / 2)
    const squeezed = `translate(${dx}px, ${dy}px) scale(0.03, 0.08) skewY(-14deg)`
    const mid = `translate(${dx * 0.35}px, ${dy * 0.35}px) scale(0.55, 0.85) skewY(-6deg)`
    return { squeezed, mid }
  }

  const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  // Play the "out of the lamp" animation as soon as the popup is on screen.
  useLayoutEffect(() => {
    if (!open || reduceMotion()) return
    const k = genieKeyframes()
    const panel = panelRef.current
    if (!k || !panel) return
    panel.animate(
      [
        { transform: k.squeezed, opacity: 0, borderRadius: '40px' },
        { transform: k.mid, opacity: 1, borderRadius: '28px', offset: 0.55 },
        { transform: 'translate(0,0) scale(1.03,0.98) skewY(0deg)', opacity: 1, offset: 0.85 },
        { transform: 'translate(0,0) scale(1,1) skewY(0deg)', opacity: 1, borderRadius: '16px' },
      ],
      { duration: 650, easing: 'cubic-bezier(0.22, 0.8, 0.3, 1)' },
    )
    backdropRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 350, fill: 'both' })
  }, [open])

  // Back into the lamp, then unmount.
  const close = () => {
    if (closing.current) return
    closing.current = true
    try { localStorage.setItem(seenKey, '1') } catch { /* private mode */ }
    const k = genieKeyframes()
    const panel = panelRef.current
    if (!k || !panel || reduceMotion()) {
      setOpen(false)
      return
    }
    const anim = panel.animate(
      [
        { transform: 'translate(0,0) scale(1,1) skewY(0deg)', opacity: 1, borderRadius: '16px' },
        { transform: k.mid, opacity: 1, borderRadius: '28px', offset: 0.45 },
        { transform: k.squeezed, opacity: 0, borderRadius: '40px' },
      ],
      { duration: 480, easing: 'cubic-bezier(0.6, 0, 0.8, 0.4)', fill: 'forwards' },
    )
    backdropRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 480, fill: 'forwards' })
    anim.onfinish = () => setOpen(false)
  }

  // Auto-open once, a moment after the paid report appears.
  useEffect(() => {
    let seen = false
    try { seen = localStorage.getItem(seenKey) === '1' } catch { /* ignore */ }
    if (seen) return
    const t = setTimeout(show, 1200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seenKey])

  const copy = async () => {
    if (coupon?.status !== 'issued') return
    try {
      await navigator.clipboard.writeText(coupon.code)
    } catch {
      // older in-app browsers: the code is selectable in the box
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const exp = coupon?.status === 'issued' && coupon.expiresAt ? new Date(coupon.expiresAt).toISOString().slice(0, 10) : null

  return (
    <>
      <button
        ref={tabRef}
        type="button"
        onClick={show}
        aria-label="Open your bracelet coupon memo"
        className="fixed right-0 top-[42%] z-[60] rounded-l-lg border border-r-0 border-[#d9ccff] bg-[#f4efff] px-1.5 py-3 text-[11px] font-bold tracking-wider text-[#4a2fa0] shadow-lg"
        style={{ writingMode: 'vertical-rl' }}
      >
        🎁 Memo
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bracelet-coupon-title"
          onClick={(e) => { if (e.target === e.currentTarget) close() }}
        >
          <div ref={backdropRef} aria-hidden className="absolute inset-0 bg-black/70" />
          <div
            ref={panelRef}
            className="relative max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-2xl bg-white p-6 text-left text-[#1d1b2e] shadow-xl"
            style={{ transformOrigin: 'center center', willChange: 'transform, opacity' }}
          >
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#5b36c9]">A gift from Sajume</p>
            <h3 id="bracelet-coupon-title" className="mt-1 text-lg font-extrabold leading-snug">Your Lucky Element Bracelet is on us 🎁</h3>
            <p className="mt-2 text-sm leading-relaxed text-[#3a3752]">
              Thank you for choosing the Ultimate Package. Here is your coupon for the bracelet, shipping included.
            </p>

            {loading && !coupon && <p className="mt-5 text-center text-sm text-[#6b6785]">Preparing your coupon...</p>}
            {failed && !coupon && (
              <div className="mt-5 rounded-xl bg-[#fdecec] p-3 text-center text-sm text-[#a11]">
                We could not load your coupon just now.
                <button type="button" onClick={() => void load()} className="ml-1 font-bold underline">Try again</button>
              </div>
            )}
            {coupon?.status === 'pending' && (
              <p className="mt-5 rounded-xl bg-[#f4efff] p-3 text-center text-sm text-[#2a2250]">{coupon.message}</p>
            )}
            {coupon?.status === 'issued' && (
              <>
                <div className="mt-5 rounded-xl border border-dashed border-[#7c5be0] bg-[#f7f3ff] p-4 text-center">
                  <p className="text-[11px] text-[#6b6785]">Your code (one use only)</p>
                  <p className="mt-1 select-all break-all text-xl font-extrabold tracking-wider text-[#4a2fa0]">{coupon.code}</p>
                  <button type="button" onClick={copy} className="mt-3 h-9 rounded-lg bg-[#5b36c9] px-5 text-sm font-semibold text-white">
                    {copied ? 'Copied ✓' : 'Copy code'}
                  </button>
                </div>
                <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-[#3a3752]">
                  <li>Copy your code.</li>
                  <li>Open the bracelet page and add it to your cart.</li>
                  <li>Paste the code at checkout. The bracelet and shipping become $0.</li>
                </ol>
                <a
                  href={coupon.shopUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-4 block h-11 rounded-lg text-center text-sm font-bold leading-[44px] text-white"
                  style={{ backgroundColor: '#95BF47' }}
                >
                  Go to the bracelet page
                </a>
                <p className="mt-3 text-center text-[11px] text-[#6b6785]">
                  Works once{exp ? `, valid until ${exp}` : ''}. We also emailed you a copy. Find it again anytime under the Memo tab.
                </p>
              </>
            )}

            <button type="button" onClick={close} className="mt-4 block w-full text-center text-sm text-[#6b6785] underline">Close</button>
          </div>
        </div>
      )}
    </>
  )
}
