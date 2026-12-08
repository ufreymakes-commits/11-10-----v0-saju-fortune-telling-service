'use client'

import React, { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { DELUXE_ENABLED, OFFER_TIERS, discountedPriceUsd, referralApplies, type OfferTier } from '@/lib/payments/prices'
import { DEADLINE_MS } from '@/components/price-countdown'
import { shippingWindowLabel } from '@/lib/payments/shipping-window'
import styles from './checkout-content.module.css'
import { eventIdFor, ttTrack, ttIdentifySubmission } from '@/lib/analytics/tiktok'
import { PaymentRetryBanner } from '@/components/card-payment-help'
import { hadCheckoutAttempt, markCheckoutAttempt, trackCheckoutIssue } from '@/lib/payments/checkout-issue'

// Where the buyer came from (free page PayPal button vs card button) and which browser, for payment logs only.
function checkoutContext(viaOverride?: string): { via?: string; browser?: string } {
  try {
    const via = viaOverride || new URLSearchParams(window.location.search).get('via') || undefined
    const ua = navigator.userAgent || ''
    const browser = /musical_ly|TikTok|Bytedance|trill/i.test(ua) ? 'tiktok-inapp' : /Instagram/i.test(ua) ? 'instagram-inapp' : /FBAN|FBAV/i.test(ua) ? 'facebook-inapp' : /CriOS|Chrome/i.test(ua) ? 'chrome' : /Safari/i.test(ua) ? 'safari' : 'other'
    return { via: via && /^(paypal|card)$/.test(via) ? via : undefined, browser }
  } catch {
    return {}
  }
}

interface CheckoutContentProps {
  submissionId: string
  name?: string
  /** Shown inside the popup on the preview page: no page-level "Back" link, close handled by the popup. */
  embedded?: boolean
  onClose?: () => void
  /** Which button opened the popup (PayPal or card), for payment logs. */
  via?: 'paypal' | 'card'
  /** The buyer's lucky element (Wood, Fire, ...), shown next to the bracelet on the Ultimate card. */
  luckyElement?: string | null
}

const BRACELET_PHOTOS = Array.from({ length: 16 }, (_, i) => String(i + 1).padStart(2, '0'))
const pad2 = (n: number) => String(n).padStart(2, '0')

// Time left until the price increase (same deadline as the free report), shown as "26d 05 : 42 : 17".
function OfferTimer() {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  if (now === null || now >= DEADLINE_MS) return null
  const t = Math.max(0, Math.floor((DEADLINE_MS - now) / 1000))
  const d = Math.floor(t / 86400)
  return (
    <div className={styles.timer} role="timer" aria-label="Time left before the price increase">
      <span>⏱ Special offer ends in</span>
      <b>{d > 0 ? `${d}d ` : ''}{pad2(Math.floor((t % 86400) / 3600))} : {pad2(Math.floor((t % 3600) / 60))} : {pad2(t % 60)}</b>
    </div>
  )
}

function BraceletPhotos({ onClose }: { onClose: () => void }) {
  const [cur, setCur] = useState<number | null>(null)
  const n = BRACELET_PHOTOS.length
  return (
    <div className={`${styles.pop} ${styles.on} ${cur !== null ? styles.v : ''}`} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={styles.pbox}>
        <button type="button" className={styles.x} onClick={onClose} aria-label="Close">×</button>
        <h4>Personalized Saju Bracelet</h4>
        <div className={`${styles.gh} ${styles.cap}`} style={{ margin: '-4px 0 8px', textAlign: 'left' }}>Tap a photo to view</div>
        <div className={styles.gr}>
          {BRACELET_PHOTOS.map((id, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={id} src={`/images/checkout/brace-t${id}.jpg`} alt={`Photo ${i + 1}`} loading="lazy" onClick={() => setCur(i)} />
          ))}
        </div>
        {cur !== null && (
          <div className={styles.vw}>
            <div className={styles.st}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/images/checkout/brace-${BRACELET_PHOTOS[cur]}.jpg`} alt={`Photo ${cur + 1}`} />
              <button type="button" className={`${styles.ar} ${styles.l}`} onClick={() => setCur((cur + n - 1) % n)} aria-label="Previous">‹</button>
              <button type="button" className={`${styles.ar} ${styles.r}`} onClick={() => setCur((cur + 1) % n)} aria-label="Next">›</button>
            </div>
            <div className={styles.cnt}>{cur + 1} / {n}</div>
            <button type="button" className={styles.bk} onClick={() => setCur(null)}>← All photos</button>
          </div>
        )}
      </div>
    </div>
  )
}

export function CheckoutContent({ submissionId, embedded = false, onClose, via, luckyElement = null }: CheckoutContentProps) {
  useEffect(() => {
    void ttIdentifySubmission(submissionId)
  }, [submissionId])
  const router = useRouter()
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [paypalUrl, setPaypalUrl] = useState<string | null>(null)
  const [showCoupon, setShowCoupon] = useState(false)
  const [couponCode, setCouponCode] = useState('')
  const [couponLoading, setCouponLoading] = useState(false)
  const [couponError, setCouponError] = useState<string | null>(null)
  const [tier, setTier] = useState<OfferTier>('standard')
  const [photosOpen, setPhotosOpen] = useState(false)
  // Owner preview: add ?deluxe=1 to the page address to see the Ultimate card before it is switched on for everyone.
  const [deluxePreview, setDeluxePreview] = useState(false)
  useEffect(() => setDeluxePreview(new URLSearchParams(window.location.search).get('deluxe') === '1'), [])
  const [shipLabel, setShipLabel] = useState('')
  useEffect(() => setShipLabel(shippingWindowLabel()), [])
  // True when this buyer already tried to pay in this tab and is back here without a finished payment.
  const [showRetry, setShowRetry] = useState(false)
  // Friend code (30% off Essential / Package). The server re-checks it and computes the real charge.
  const [referral, setReferral] = useState<{ code: string; percent: number } | null>(null)
  const activeTier: OfferTier = tier
  const referralActive = Boolean(referral) && referralApplies(activeTier)
  const fullPrice = OFFER_TIERS[activeTier].price
  const payPrice = referralActive ? discountedPriceUsd(fullPrice, referral!.percent) : fullPrice
  const totalLabel = `$${payPrice}`

  const handleCouponSubmit = async () => {
    if (!couponCode.trim()) return
    setCouponLoading(true)
    setCouponError(null)
    try {
      const res = await fetch('/api/coupon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: couponCode.trim(), submissionId }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        setCouponError(data.error || 'Invalid coupon')
        setCouponLoading(false)
        return
      }
      if (data.referral) {
        setReferral({ code: data.referral.code, percent: data.referral.percent })
        setCouponCode('')
        setCouponLoading(false)
        return
      }
      router.push(data.redirectPath)
    } catch {
      setCouponError('Something went wrong')
      setCouponLoading(false)
    }
  }

  // Handle PayPal callback - called after user approves payment
  const handlePayPalCallback = async (token: string) => {
    try {
      const response = await fetch('/api/paypal/capture-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: token })
      })

      if (response.status === 202) {
        router.push(`/checkout/${submissionId}/success?token=${encodeURIComponent(token)}`)
        return
      }

      const data = await response.json()

      if (!response.ok || !data.success) {
        // Buyer came back to this page from PayPal without paying (cancel link, or PayPal declined the card).
        trackCheckoutIssue(response.status === 409 ? 'cancel_return' : 'capture_error', {
          submissionId,
          orderId: token,
          orderStatus: typeof data.orderStatus === 'string' ? data.orderStatus : data.state,
          error: data.error,
        })
        if (response.status === 409 || data.state === 'not_approved') {
          setShowRetry(true)
          setIsLoading(false)
          return
        }
        throw new Error(data.error || 'Payment capture failed')
      }

      // Redirect to paid report page
      router.push(`/report/${data.submissionId}/paid`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment verification failed')
      setShowRetry(true)
      setIsLoading(false)
    }
  }

  const handlePayPalCheckout = async () => {
    setIsLoading(true)
    setError(null)
    setPaypalUrl(null)
    
    try {
      const response = await fetch('/api/paypal/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ submissionId, tier: activeTier, ...(referralActive ? { referralCode: referral!.code } : {}), ...checkoutContext(via) })
      })
      
      const data = await response.json()
      
      console.log('[v0] PayPal create-order response:', data)
      
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Failed to create payment order')
      }
      
      if (data.alreadyPaid) {
        router.push(`/report/${submissionId}/paid`)
        return
      }

      if (!data.id) {
        throw new Error('No order ID received from PayPal')
      }
      
      // Store orderId in session for callback
      sessionStorage.setItem('paypal_order_id', data.id)
      markCheckoutAttempt(submissionId)
      
      // Redirect to PayPal
      if (data.approvalUrl) {
        console.log('[v0] Redirecting to PayPal:', data.approvalUrl)
        ttTrack(
          'InitiateCheckout',
          {
            contents: [{ content_id: `99-facts-${activeTier}`, content_type: 'product', content_name: `99 Facts Report (${activeTier})` }],
            value: Number(payPrice),
            currency: 'USD',
          },
          eventIdFor(submissionId, 'InitiateCheckout'),
        )
        window.location.href = data.approvalUrl
      } else {
        throw new Error('No approval URL received from PayPal')
      }
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Something went wrong'
      console.error('[v0] PayPal checkout error:', errorMsg, err)
      trackCheckoutIssue('create_error', { submissionId, error: errorMsg })
      setError(errorMsg)
      setIsLoading(false)
    }
  }

  // Check for PayPal callback on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const token = params.get('token')
    
    if (token) {
      handlePayPalCallback(token)
    } else if (hadCheckoutAttempt(submissionId)) {
      // Pressed back from PayPal (no token): they tried and did not finish.
      setShowRetry(true)
    }
  }, [])


  const tierCards = [
    { id: 'basic' as OfferTier, no: '01', name: 'Essential', img: 'card-essential' },
    { id: 'standard' as OfferTier, no: '02', name: 'Shook & Clear Package', img: 'card-package', tag: 'MOST POPULAR' },
    { id: 'deluxe' as OfferTier, no: '03', name: 'Ultimate Package', img: 'card-ultimate' },
  ].filter((c) => c.id !== 'deluxe' || DELUXE_ENABLED || deluxePreview)

  const cardBody = (id: OfferTier, img: string) => {
    if (id === 'basic') {
      return (
        <div className={styles.bd}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/images/checkout/${img}.jpg`} alt="" />
          <div className={styles.t}>
            <span className={styles.c}>99 Facts Report only</span>
            <p className={styles.note} style={{ fontSize: 11.5, color: '#3a3752', marginTop: 2, paddingLeft: 0 }}>
              Reports broadly include personality, career, relationship, wealth, lucky elements, health and 2026 patterns.
            </p>
          </div>
        </div>
      )
    }
    if (id === 'standard') {
      return (
        <div className={styles.bd}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/images/checkout/${img}.jpg`} alt="" />
          <div className={styles.t}>
            <span className={styles.c}>99 Facts Report</span>
            <span className={styles.c}>3 personal 1:1 Gumiho questions</span>
            <span className={styles.c}>2027 Snapshot</span>
            <p className={styles.note}>
              Get the uncomfortable truth, or clear answers to the questions you&apos;ve always had but never found anyone to ask. (e.g., &quot;Stable job – stay, or move?&quot;)
            </p>
          </div>
        </div>
      )
    }
    return (
      <div className={styles.bd}>
        <div className={styles.ph}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img style={{ cursor: 'pointer' }} src={`/images/checkout/${img}.jpg`} alt="Bracelet" onClick={(e) => { e.stopPropagation(); setPhotosOpen(true) }} />
          <a className={styles.see} href="#" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setPhotosOpen(true) }}>See photos</a>
        </div>
        <div className={styles.t}>
          <span className={styles.c}>Shook &amp; Clear Package, all included</span>
          <span className={styles.c}>
            Personalized Saju Bracelet{luckyElement && <b style={{ display: 'inline', fontSize: 'inherit', margin: 0, color: '#5b36c9' }}> ({luckyElement})</b>}
          </span>
          <span className={styles.c}>
            Free shipping 🚚{shipLabel && <> · Arrives <b style={{ display: 'inline', fontSize: 'inherit', margin: 0, color: '#5b36c9' }}>{shipLabel}</b></>}
          </span>
          <p className={styles.note}>
            Explore your self-discovery journey, and take home a meaningful keepsake. By filling up your missing elements, open up the lucky flow.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className={`${styles.shell} ${embedded ? styles.embedded : ''}`}>
      <div className={styles.phone}>
        <OfferTimer />
        <h1 className={styles.h1}>
          Many readers come back after<br /><span>their report to buy these add-ons!</span>
        </h1>
        <p className={styles.sub}>Get them now at our <b>lowest price</b>,<br />and skip paying more later.</p>
        <div className={styles.pill}>✅ Only on this page · <em>Up to 50% OFF</em></div>

        {showRetry && <PaymentRetryBanner submissionId={submissionId} />}

        {(
          <div role="radiogroup" aria-label="Choose your report">
            {tierCards.map((c) => {
              const t = OFFER_TIERS[c.id]
              const selected = tier === c.id
              return (
                <div
                  key={c.id}
                  role="radio"
                  aria-checked={selected}
                  tabIndex={0}
                  className={`${styles.card} ${selected ? styles.sel : ''} ${c.tag ? styles['has-tag'] : ''}`}
                  onClick={() => !isLoading && setTier(c.id)}
                  onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!isLoading) setTier(c.id) } }}
                >
                  <span className={styles.band} />
                  {c.tag && <span className={styles.tag}>{c.tag}</span>}
                  <div className={styles.hd}>
                    <span className={styles.ttl}>{c.no} {c.name}</span>
                    <span className={styles.pr}>
                      <s>${c.id === 'deluxe' ? '100' : t.strike}</s>
                      <b className={c.id === 'standard' ? styles.hl : undefined}>${t.price}</b>
                    </span>
                  </div>
                  {cardBody(c.id, c.img)}
                </div>
              )
            })}
          </div>
        )}

        <div className={styles.tot}>
          <span>Total</span>
          <b>{referralActive && <span className={styles.old}>${fullPrice}</span>}{totalLabel}</b>
        </div>
        {referral && (
          <div className={styles.refok}>
            <span>
              {referralActive
                ? <>🎁 Friend code <b>{referral.code}</b> applied: {referral.percent}% off</>
                : <>Friend code <b>{referral.code}</b> works on the Essential and Package offers.</>}
            </span>
            <button type="button" onClick={() => setReferral(null)}>Remove</button>
          </div>
        )}

        {error && <div className={styles.err}>{error}</div>}
        {paypalUrl && (
          <p style={{ textAlign: 'center', fontSize: 13, marginBottom: 10 }}>
            <a href={paypalUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#0070ba', fontWeight: 700 }}>Open PayPal in New Tab</a>
          </p>
        )}

        <button type="button" className={styles.pay} onClick={handlePayPalCheckout} disabled={isLoading}>
          <svg viewBox="0 0 24 24"><path d="M7.076 21.337H2.47a.641.641 0 0 1-.633-.74L4.944.901C5.026.382 5.474 0 5.998 0h7.46c2.57 0 4.578.543 5.69 1.81 1.01 1.15 1.304 2.42 1.012 4.287-.023.143-.047.288-.077.437-.983 5.05-4.349 6.797-8.647 6.797h-2.19c-.524 0-.968.382-1.05.9l-1.12 7.106zm14.146-14.42a3.35 3.35 0 0 0-.607-.541c-.013.076-.026.175-.041.254-.93 4.778-4.005 7.201-9.138 7.201h-2.19a.563.563 0 0 0-.556.479l-1.187 7.527h-.506l-.24 1.516a.56.56 0 0 0 .554.647h3.882c.46 0 .85-.334.922-.788.06-.26.76-4.852.816-5.09a.932.932 0 0 1 .923-.788h.58c3.76 0 6.705-1.528 7.565-5.946.36-1.847.174-3.388-.777-4.471z" /></svg>
          {isLoading ? 'Connecting to PayPal...' : 'Pay with PayPal'}
        </button>

        <div className={styles.line}><span className={styles.ic}>🛡️</span><div><b>100% Report Guarantee</b>If your report fails to generate, you get a 100% refund.</div></div>
        <div className={styles.line}><span className={styles.ic}>💳</span><div><b>No PayPal account needed. Pay with any card.</b>Choose &apos;Pay with a card&apos; in the PayPal window. If it fails several times, open this page in Safari or Chrome (outside the TikTok app) and try again.</div></div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={styles.cc} alt="Visa, Mastercard, American Express" src="/images/credit-cards.png" />

        <button type="button" className={styles.coupon} onClick={() => setShowCoupon((v) => !v)}>
          {showCoupon ? 'Hide coupon code' : 'Have a coupon code?'}
        </button>
        {showCoupon && (
          <div className={styles.cin}>
            <input
              type="text"
              value={couponCode}
              onChange={(e) => setCouponCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCouponSubmit()}
              placeholder="Enter coupon code"
            />
            <button type="button" onClick={handleCouponSubmit} disabled={couponLoading}>{couponLoading ? '...' : 'Apply'}</button>
          </div>
        )}
        {couponError && <p className={styles.cerr}>{couponError}</p>}

        <p className={styles.sec}>🔒 Secure payment powered by PayPal</p>
        {embedded ? (
          onClose && <button type="button" className={styles.back} onClick={onClose}>Back to preview</button>
        ) : (
          <Link href={`/preview/${submissionId}`} className={styles.back}>Back to preview</Link>
        )}
      </div>
      {photosOpen && <BraceletPhotos onClose={() => setPhotosOpen(false)} />}
    </div>
  )
}
