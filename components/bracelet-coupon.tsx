'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

type Coupon = { status: 'issued'; code: string; expiresAt?: string; shopUrl: string } | { status: 'pending'; message: string }

// Ultimate buyers only. When the paid report opens, the coupon slides out of the "Memo" tab on the right edge like a
// genie out of a lamp. Closing it sucks it back into the tab, which stays one tap away.
const ELEMENTS = ['Wood', 'Fire', 'Earth', 'Metal', 'Water']

export function BraceletCoupon({ submissionId, element }: { submissionId: string; element?: string }) {
  const el = ELEMENTS.find((e) => e.toLowerCase() === String(element || '').trim().toLowerCase()) ?? null
  const seenKey = `bracelet-coupon-seen:${submissionId}`
  const [open, setOpen] = useState(false)
  const [coupon, setCoupon] = useState<Coupon | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [copied, setCopied] = useState(false)
  const tabRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const couponRef = useRef<Coupon | null>(null)
  const inflight = useRef<Promise<void> | null>(null)
  const closing = useRef(false)

  const load = useCallback((): Promise<void> => {
    if (couponRef.current) return Promise.resolve()
    if (inflight.current) return inflight.current
    setLoading(true)
    setFailed(false)
    inflight.current = (async () => {
      try {
        const res = await fetch('/api/bracelet/coupon', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ submissionId }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data?.error || 'failed')
        couponRef.current = data as Coupon
        setCoupon(data as Coupon)
      } catch {
        setFailed(true)
      } finally {
        setLoading(false)
        inflight.current = null
      }
    })()
    return inflight.current
  }, [submissionId])

  // Offset from the panel's centre to the Memo tab's centre: where the genie comes out of and goes back into.
  const genieKeyframes = () => {
    const tab = tabRef.current?.getBoundingClientRect()
    const panel = panelRef.current?.getBoundingClientRect()
    if (!tab || !panel) return null
    const dx = tab.left + tab.width / 2 - (panel.left + panel.width / 2)
    const dy = tab.top + tab.height / 2 - (panel.top + panel.height / 2)
    const at = (f: number, sx: number, sy: number, skew: number) =>
      `translate(${dx * f}px, ${dy * f}px) scale(${sx}, ${sy}) skewY(${skew}deg)`
    return { at }
  }

  const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  // A soft glow on the Memo tab while the genie leaves it or returns to it.
  const pulseTab = (duration: number) => {
    tabRef.current?.animate(
      [
        { boxShadow: '0 0 0 0 rgba(124,91,224,0)', transform: 'scale(1)' },
        { boxShadow: '0 0 26px 10px rgba(124,91,224,0.65)', transform: 'scale(1.12)', offset: 0.4 },
        { boxShadow: '0 0 0 0 rgba(124,91,224,0)', transform: 'scale(1)' },
      ],
      { duration, easing: 'ease-in-out' },
    )
  }

  // The coupon is fetched in the background first, so the popup opens once with everything in it.
  const show = useCallback(async () => {
    closing.current = false
    if (!couponRef.current) {
      await Promise.race([load(), new Promise((r) => setTimeout(r, 5000))])
    }
    setOpen(true)
  }, [load])

  // Smoke-like, slow "out of the lamp": a thin stream leaves the tab, widens, overshoots a little, settles.
  useLayoutEffect(() => {
    if (!open || reduceMotion()) return
    const k = genieKeyframes()
    const panel = panelRef.current
    if (!k || !panel) return
    pulseTab(1800)
    panel.animate(
      [
        { transform: k.at(1, 0.02, 0.05, -22), opacity: 0, filter: 'blur(8px)', borderRadius: '60px' },
        { transform: k.at(0.8, 0.08, 0.35, -18), opacity: 0.9, filter: 'blur(5px)', borderRadius: '50px', offset: 0.22 },
        { transform: k.at(0.45, 0.3, 0.75, -11), opacity: 1, filter: 'blur(3px)', borderRadius: '40px', offset: 0.5 },
        { transform: k.at(0.12, 0.75, 1.04, -4), opacity: 1, filter: 'blur(1px)', borderRadius: '28px', offset: 0.75 },
        { transform: k.at(0, 1.03, 0.98, 1), opacity: 1, filter: 'blur(0px)', borderRadius: '22px', offset: 0.9 },
        { transform: k.at(0, 1, 1, 0), opacity: 1, filter: 'blur(0px)', borderRadius: '24px' },
      ],
      { duration: 1800, easing: 'cubic-bezier(0.25, 0.7, 0.3, 1)' },
    )
    backdropRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 900, fill: 'both' })
  }, [open])

  // Back into the lamp (slower than it came out so the customer sees where it went), then unmount.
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
    pulseTab(1300)
    const anim = panel.animate(
      [
        { transform: k.at(0, 1, 1, 0), opacity: 1, filter: 'blur(0px)', borderRadius: '24px' },
        { transform: k.at(0.12, 0.75, 1.02, -4), opacity: 1, filter: 'blur(1px)', borderRadius: '30px', offset: 0.3 },
        { transform: k.at(0.5, 0.28, 0.7, -12), opacity: 1, filter: 'blur(3px)', borderRadius: '42px', offset: 0.62 },
        { transform: k.at(0.85, 0.08, 0.3, -18), opacity: 0.8, filter: 'blur(5px)', borderRadius: '50px', offset: 0.85 },
        { transform: k.at(1, 0.02, 0.05, -22), opacity: 0, filter: 'blur(8px)', borderRadius: '60px' },
      ],
      { duration: 1100, easing: 'cubic-bezier(0.55, 0.05, 0.7, 0.4)', fill: 'forwards' },
    )
    backdropRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1100, fill: 'forwards' })
    anim.onfinish = () => setOpen(false)
  }

  // The "Already paid" button on the bracelet card reopens this popup.
  useEffect(() => {
    const onOpen = () => void show()
    window.addEventListener('open-bracelet-coupon', onOpen)
    return () => window.removeEventListener('open-bracelet-coupon', onOpen)
  }, [show])

  // Fetch the coupon as soon as the report is ready (this also issues it), then show the popup the first time the
  // reader scrolls to the first section ("The Red Tail").
  useEffect(() => {
    void load()
    let seen = false
    try { seen = localStorage.getItem(seenKey) === '1' } catch { /* ignore */ }
    if (seen) return
    let observer: IntersectionObserver | null = null
    let tries = 0
    const attach = () => {
      const anchor = document.querySelector('[data-bracelet-anchor]')
      if (!anchor) {
        if (++tries < 40) timer = setTimeout(attach, 500)
        else timer = setTimeout(() => void show(), 1500) // no anchor on this page: fall back to a short delay
        return
      }
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting || e.boundingClientRect.top < 0)) {
            observer?.disconnect()
            void show()
          }
        },
        { rootMargin: '0px 0px -30% 0px', threshold: 0.05 },
      )
      observer.observe(anchor)
    }
    let timer: ReturnType<typeof setTimeout> = setTimeout(attach, 300)
    return () => {
      clearTimeout(timer)
      observer?.disconnect()
    }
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
        onClick={() => void show()}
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
            className="relative max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-3xl bg-white px-6 pb-5 pt-7 text-left text-[#1d1b2e] shadow-xl"
            style={{ transformOrigin: 'center center', willChange: 'transform, opacity' }}
          >
            <button type="button" onClick={close} aria-label="Close" className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-xl leading-none text-[#1d1b2e]">
              ×
            </button>
            <div className="text-center">
              <div className="text-4xl leading-none">🎁</div>
              <h3 id="bracelet-coupon-title" className="mt-2 text-xl font-extrabold leading-snug">Your Ultimate Package perks</h3>
              <p className="mt-1 text-[13px] text-[#4a4760]">Here&apos;s how to claim everything that&apos;s included.</p>
            </div>

            <div className="mt-4 border-t border-[#ececf2]" />

            <div className="mt-4 flex gap-3">
              <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-[#5b36c9] text-sm font-bold text-white">1</span>
              <div>
                <p className="text-[15px] font-extrabold leading-snug">1:1 Gumiho Questions + 2027 Snapshot</p>
                <p className="mt-1 text-[13px] leading-relaxed text-[#4a4760]">
                  Find them under the <b>1:1 Gumiho</b> button at the bottom of your report.
                </p>
              </div>
            </div>

            <div className="mt-4 border-t border-[#ececf2]" />

            <div className="mt-4 flex gap-3">
              <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-[#5b36c9] text-sm font-bold text-white">2</span>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-extrabold leading-snug">
                  Personalized Saju Bracelet{el && <span className="text-[#5b36c9]"> ({el})</span>}
                </p>

                {loading && !coupon && <p className="mt-2 text-[13px] text-[#6b6785]">Preparing your coupon...</p>}
                {failed && !coupon && (
                  <p className="mt-2 rounded-xl bg-[#fdecec] p-3 text-[13px] text-[#a11]">
                    We could not load your coupon just now.
                    <button type="button" onClick={() => void load()} className="ml-1 font-bold underline">Try again</button>
                  </p>
                )}
                {coupon?.status === 'pending' && (
                  <p className="mt-2 rounded-xl bg-[#f4efff] p-3 text-[13px] leading-relaxed text-[#2a2250]">{coupon.message}</p>
                )}
                {coupon?.status === 'issued' && (
                  <>
                    <p className="mt-1 text-[13px] leading-relaxed text-[#4a4760]">
                      Copy your coupon code, open your {el ? <b>{el}</b> : 'lucky element'} bracelet page on our shop (sajume.com), and enter the code at checkout. It&apos;s <b>free</b>, and shipping starts right after.
                    </p>
                    <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-dashed border-[#7c5be0] bg-[#f7f3ff] py-2 pl-3 pr-2">
                      <span className="select-all break-all font-mono text-[15px] font-extrabold tracking-wider text-[#3b22a0]">{coupon.code}</span>
                      <button type="button" onClick={copy} className="h-9 flex-none rounded-lg bg-[#5b36c9] px-4 text-[13px] font-bold text-white">
                        {copied ? 'Copied ✓' : 'Copy'}
                      </button>
                    </div>
                    <a
                      href={coupon.shopUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-3 block h-11 rounded-xl text-center text-[14px] font-bold leading-[44px] text-white"
                      style={{ background: 'linear-gradient(90deg, #5b36c9, #a01fb8)' }}
                    >
                      Open my {el ? `${el} ` : ''}bracelet →
                    </a>
                    <div className="mt-4 rounded-xl bg-[#f7f5fc] p-3">
                      <p className="text-[13px] font-extrabold">How to use your coupon</p>
                      <ol className="mt-2 space-y-2 text-[13px] leading-relaxed text-[#4a4760]">
                        <li><b className="text-[#5b36c9]">1.</b> Copy your coupon code, then open our shop at sajume.com with the button above.</li>
                        <li>
                          <b className="text-[#5b36c9]">2.</b> Click the bracelet you need. At checkout, tap <b>&quot;More payment options&quot;</b>.
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src="/images/coupon-more-options.png" alt="More payment options link on the bracelet page" className="mt-2 w-full rounded-lg border border-[#e3dff2] bg-white" loading="lazy" />
                        </li>
                        <li>
                          <b className="text-[#5b36c9]">3.</b> Near the bottom of the checkout page, paste your code into <b>&quot;Add discount&quot;</b>.
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src="/images/coupon-add-discount.png" alt="Add discount button on the checkout page" className="mt-2 w-full rounded-lg border border-[#e3dff2] bg-white" loading="lazy" />
                        </li>
                        <li><b className="text-[#5b36c9]">4.</b> When the total shows <b>$0.00</b>, place your order.</li>
                      </ol>
                    </div>
                    {exp && <p className="mt-2 text-[11px] text-[#8a86a0]">One use only, valid until {exp}. We also emailed you a copy.</p>}
                  </>
                )}
              </div>
            </div>

            <p className="mt-5 text-center text-[12px] text-[#8a86a0]">Closing this? Tap the Memo bubble anytime to see it again.</p>
          </div>
        </div>
      )}
    </>
  )
}
