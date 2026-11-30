'use client'

import React, { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Image from 'next/image'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { ReportGuarantee } from '@/components/report-guarantee'
import { Spinner } from '@/components/ui/spinner'
import { CheckIcon, ShieldCheckIcon } from 'lucide-react'
import { PRICE_USD } from '@/lib/payments/prices'
import { eventIdFor, ttTrack, ttIdentifySubmission } from '@/lib/analytics/tiktok'
import { NoPayPalAccountNote, PaymentRetryBanner } from '@/components/card-payment-help'
import {
  firstTimeForAttempt,
  hadCheckoutAttempt,
  markCheckoutAttempt,
  secondsSinceCheckoutAttempt,
  trackCheckoutIssue,
} from '@/lib/payments/checkout-issue'

// Where the buyer came from (free page PayPal button vs card button) and which browser, for payment logs only.
function checkoutContext(): { via?: string; browser?: string } {
  try {
    const via = new URLSearchParams(window.location.search).get('via') || undefined
    const ua = navigator.userAgent || ''
    const browser = /musical_ly|TikTok|Bytedance|trill/i.test(ua) ? 'tiktok-inapp' : /Instagram/i.test(ua) ? 'instagram-inapp' : /FBAN|FBAV/i.test(ua) ? 'facebook-inapp' : /CriOS|Chrome/i.test(ua) ? 'chrome' : /Safari/i.test(ua) ? 'safari' : 'other'
    return { via: via && /^(paypal|card)$/.test(via) ? via : undefined, browser }
  } catch {
    return {}
  }
}

interface CheckoutContentProps {
  submissionId: string
  name: string
}

export function CheckoutContent({ submissionId, name }: CheckoutContentProps) {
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
  const [includeGumiho, setIncludeGumiho] = useState(false)
  // True when this buyer already tried to pay in this tab and is back here without a finished payment.
  const [showRetry, setShowRetry] = useState(false)
  const couponMode = couponCode.trim().length > 0
  const gumihoSelected = includeGumiho && !couponMode
  const totalLabel = gumihoSelected ? '$27.98' : '$19.99'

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
      router.push(data.redirectPath)
    } catch {
      setCouponError('Something went wrong')
      setCouponLoading(false)
    }
  }

  // Handle PayPal callback - called after user approves payment
  const handlePayPalCallback = async (token: string) => {
    // This attempt came back through PayPal's own link, so a later visit here is not a Back-button return.
    firstTimeForAttempt(submissionId, 'back')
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
          secondsAway: secondsSinceCheckoutAttempt(submissionId),
          orderAgeSeconds: typeof data.orderAgeSeconds === 'number' ? data.orderAgeSeconds : null,
          paymentSource: typeof data.paymentSource === 'string' ? data.paymentSource : null,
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
        body: JSON.stringify({ submissionId, includeGumiho: gumihoSelected, ...checkoutContext() })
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
            contents: [{ content_id: '99-facts', content_type: 'product', content_name: '99 Facts Report' }],
            value: Number(PRICE_USD),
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
      logBackReturn(false)
    }

    // Back from PayPal when the browser restores this page from its cache: the effect above does not run again.
    // Record only; nothing about the page changes here.
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted && hadCheckoutAttempt(submissionId)) logBackReturn(true)
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [])

  // One record per pay attempt of "came back with the Back button", with how long they were away.
  function logBackReturn(restoredFromCache: boolean) {
    if (!firstTimeForAttempt(submissionId, 'back')) return
    let orderId: string | null = null
    try {
      orderId = sessionStorage.getItem('paypal_order_id')
    } catch {}
    trackCheckoutIssue('back_return', {
      submissionId,
      orderId,
      secondsAway: secondsSinceCheckoutAttempt(submissionId),
      restoredFromCache,
    })
  }

  return (
    <div className="px-4 py-8 max-w-lg mx-auto">
      {/* Header */}
      <div className="text-center mb-8">
        <Link href="/" className="inline-block mb-6">
          <div className="border border-primary/50 rounded-full px-6 py-2 text-primary text-sm tracking-wider">
            Sajume
          </div>
        </Link>
        
        <div className="relative w-24 h-24 mx-auto mb-4 animate-float">
          <Image
            src="/images/mascot-main.png"
            alt="Sajume mascot"
            fill
            className="object-contain"
          />
        </div>
        
        <h1 className="text-2xl md:text-3xl font-bold text-gradient mb-2">
          Unlock Your Full Report within 2 mins!
        </h1>
        <p className="text-foreground/70">
          {name}, your complete 99 facts await
        </p>
      </div>

      {showRetry && <PaymentRetryBanner submissionId={submissionId} />}

      {/* Order Summary */}
      <div className="bg-card border border-border rounded-xl p-5 mb-6 shadow-lg shadow-primary/5">
        <h2 className="text-sm uppercase tracking-wider text-muted-foreground mb-4">Order Summary</h2>
        
        <div className="flex items-start gap-4 mb-4">
          <div className="relative w-16 h-16 rounded-lg overflow-hidden flex-shrink-0">
            <Image
              src="/media/thumb-99facts.webp"
              alt="99 Facts"
              fill
              className="object-cover"
            />
          </div>
          <div className="flex-1">
            <h3 className="font-semibold">99 Facts Birth Chart Report</h3>
            <p className="text-sm text-muted-foreground">Personalized Saju analysis</p>
          </div>
          <div className="text-right">
            <p className="text-muted-foreground line-through text-sm">$39.99</p>
            <p className="text-lg font-bold text-primary">$19.99</p>
          </div>
        </div>
        
        {gumihoSelected && (
          <div className="flex justify-between items-center text-sm mb-4">
            <span className="text-foreground/80">1:1 Gumiho Questions + My 2027 Snapshot</span>
            <span className="font-semibold text-primary">$7.99</span>
          </div>
        )}

        <div className="border-t border-border/30 pt-4 flex justify-between items-center">
          <span className="font-medium">Total</span>
          <span className="text-xl font-bold text-primary">{totalLabel} USD</span>
        </div>
      </div>

      {/* What's Included */}
      <div className="bg-muted border border-border rounded-xl p-5 mb-6">
        <h2 className="text-sm uppercase tracking-wider text-muted-foreground mb-3">What&apos;s Included</h2>
        <ul className="space-y-2">
          {[
            '99 personalized facts about your destiny',
            'Deep personality analysis',
            'Career and wealth insights',
            'Love and relationship guidance',
            'Future predictions',
            'Instant digital delivery'
          ].map((item, index) => (
            <li key={index} className="flex items-center gap-2 text-sm">
              <CheckIcon className="w-4 h-4 text-secondary flex-shrink-0" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Error Message */}
      {error && (
        <div className="bg-destructive/10 border border-destructive/30 rounded-lg p-4 mb-4 text-center">
          <p className="text-destructive text-sm">{error}</p>
        </div>
      )}

      {/* PayPal Manual Link (shown if redirect is blocked) */}
      {paypalUrl && (
        <div className="bg-primary/10 border border-primary/30 rounded-lg p-4 mb-4 text-center">
          <p className="text-sm text-foreground mb-2">If the redirect didn&apos;t work, click the button below:</p>
          <a 
            href={paypalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block bg-[#0070ba] hover:bg-[#003087] text-white px-6 py-2 rounded-lg font-semibold text-sm"
          >
            Open PayPal in New Tab
          </a>
        </div>
      )}

      {/* Gumiho 1:1 add-on */}
      {!couponMode && (
      <label
        htmlFor="gumiho-addon"
        className="block bg-card border border-border rounded-xl p-4 mb-4 cursor-pointer transition-colors has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:checked]:ring-1 has-[:checked]:ring-primary/40 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
      >
        <span className="flex items-start gap-3">
          <span className="-ml-2.5 -mt-2.5 flex h-11 w-11 flex-shrink-0 items-center justify-center">
            <input
              id="gumiho-addon"
              type="checkbox"
              checked={includeGumiho}
              onChange={e => setIncludeGumiho(e.target.checked)}
              disabled={isLoading}
              className="h-5 w-5 accent-primary"
            />
          </span>
          <span className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-3 gap-y-2">
            <span className="block min-w-40 flex-1">
              <span className="block text-base font-semibold leading-6 text-foreground">1:1 Gumiho Questions + My 2027 Snapshot</span>
              <span className="block text-sm leading-snug text-muted-foreground">
                3 personal questions &middot; plus your 2027 fortune summary
              </span>
              <span className="mt-1.5 inline-block rounded-full bg-gradient-to-r from-violet-700 via-fuchsia-700 to-pink-700 px-2.5 py-0.5 text-[11px] font-semibold leading-4 text-white">
                Checkout-only price
              </span>
            </span>
            <span className="flex-shrink-0 whitespace-nowrap text-right">
              <span className="offer-price block text-2xl font-extrabold leading-7">$7.99</span>
              <span className="block text-sm leading-snug text-muted-foreground line-through">$9.99</span>
            </span>
          </span>
        </span>
        <span className="mt-2 block text-sm leading-relaxed text-muted-foreground">
          Later: <span className="line-through">$9.99</span>
          {' \u2014 '}only in this checkout: $7.99
        </span>
        <span className="mt-1 block text-sm leading-relaxed text-muted-foreground">
          You&apos;ll get your report first, then ask your 3 questions whenever you&apos;re ready.
        </span>
        <span className="mt-1.5 block text-xs leading-relaxed text-muted-foreground">
          <span className="font-semibold text-foreground/80">Example questions</span>
          <span className="block">✅ Stable job: should I stay or quit?</span>
          <span className="block">✅ Melbourne or London: where will I do better?</span>
        </span>
        <span className="mt-1.5 block text-sm font-semibold leading-relaxed text-primary">
          You won&apos;t regret it 😎
        </span>
      </label>
      )}

      {/* PayPal Button */}
      <Button
        onClick={handlePayPalCheckout}
        disabled={isLoading}
        className="w-full bg-[#0070ba] hover:bg-[#003087] text-white h-14 text-lg font-semibold rounded-lg flex items-center justify-center gap-3"
      >
        {isLoading ? (
          <>
            <Spinner className="w-5 h-5" />
            Connecting to PayPal...
          </>
        ) : (
          <>
            <svg viewBox="0 0 24 24" className="w-6 h-6 fill-current">
              <path d="M7.076 21.337H2.47a.641.641 0 0 1-.633-.74L4.944.901C5.026.382 5.474 0 5.998 0h7.46c2.57 0 4.578.543 5.69 1.81 1.01 1.15 1.304 2.42 1.012 4.287-.023.143-.047.288-.077.437-.983 5.05-4.349 6.797-8.647 6.797h-2.19c-.524 0-.968.382-1.05.9l-1.12 7.106zm14.146-14.42a3.35 3.35 0 0 0-.607-.541c-.013.076-.026.175-.041.254-.93 4.778-4.005 7.201-9.138 7.201h-2.19a.563.563 0 0 0-.556.479l-1.187 7.527h-.506l-.24 1.516a.56.56 0 0 0 .554.647h3.882c.46 0 .85-.334.922-.788.06-.26.76-4.852.816-5.09a.932.932 0 0 1 .923-.788h.58c3.76 0 6.705-1.528 7.565-5.946.36-1.847.174-3.388-.777-4.471z"/>
            </svg>
            Pay with PayPal
          </>
        )}
      </Button>

      <ReportGuarantee tone="light" className="mt-3" />

      {/* Credit card notice (same box style as the guarantee) */}
      <NoPayPalAccountNote className="mt-2" />
      <div className="flex justify-center mt-2">
        <Image
          src="/images/credit-cards.png"
          alt="Visa, Mastercard, American Express"
          width={120}
          height={20}
          className="opacity-60"
        />
      </div>

      {/* Coupon code toggle */}
      <div className="mt-4">
        <button
          onClick={() => setShowCoupon(v => !v)}
          className="w-full text-center text-[11px] text-muted-foreground/50 hover:text-muted-foreground/80 transition-colors"
        >
          {showCoupon ? 'Hide coupon code' : 'Have a coupon code?'}
        </button>
        {showCoupon && (
          <div className="mt-2 flex gap-2">
            <input
              type="text"
              value={couponCode}
              onChange={e => {
                setCouponCode(e.target.value)
                if (e.target.value.trim()) setIncludeGumiho(false)
              }}
              onKeyDown={e => e.key === 'Enter' && handleCouponSubmit()}
              placeholder="Enter coupon code"
              className="flex-1 bg-muted border border-border rounded-lg px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:ring-1 focus:ring-primary/40"
            />
            <button
              onClick={handleCouponSubmit}
              disabled={couponLoading}
              className="px-4 py-2 bg-primary/20 border border-primary/30 text-foreground text-xs font-medium rounded-lg hover:bg-primary/30 transition-colors disabled:opacity-50"
            >
              {couponLoading ? '...' : 'Apply'}
            </button>
          </div>
        )}
        {couponError && (
          <p className="mt-1.5 text-center text-[11px] text-red-400">{couponError}</p>
        )}
      </div>

      {/* Security Badge */}
      <div className="flex items-center justify-center gap-2 mt-3 text-xs text-muted-foreground">
        <ShieldCheckIcon className="w-4 h-4" />
        <span>Secure payment powered by PayPal</span>
      </div>

      {/* Back Link */}
      <div className="text-center mt-6">
        <Link 
          href={`/preview/${submissionId}`}
          className="text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          Back to preview
        </Link>
      </div>

    </div>
  )
}
