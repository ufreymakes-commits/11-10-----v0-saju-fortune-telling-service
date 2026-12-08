import { NextResponse } from 'next/server'
import { getPayPalConfig } from '@/lib/paypal'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { expectedTotalUsd, getPayPalAccessToken, settlePayment } from '@/lib/payments/paypal-orders'
import { enqueueCheckoutAbandonByOrder, runInBackground } from '@/lib/email/queue'
import { DELUXE_ENABLED, OFFER_TIERS, isOfferTier, referralApplies, type OfferTier } from '@/lib/payments/prices'
import { resolveReferral } from '@/lib/referral'

function getBaseUrl(request: Request): string {
  const host = request.headers.get('host')
  const protocol = request.headers.get('x-forwarded-proto') || 'https'
  if (host) return `${protocol}://${host}`
  let baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000'
  if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
    baseUrl = `https://${baseUrl}`
  }
  return baseUrl.replace(/\/$/, '')
}

export const maxDuration = 60

export async function POST(request: Request) {
  try {
    const { submissionId, includeGumiho, tier, via, browser, referralCode } = await request.json()
    const entryVia = typeof via === 'string' && /^(paypal|card)$/.test(via) ? via : 'direct'
    const entryBrowser = typeof browser === 'string' && /^[a-z-]{2,20}$/.test(browser) ? browser : 'unknown'

    if (!submissionId) {
      return NextResponse.json({ error: 'Missing submission ID' }, { status: 400 })
    }

    // Only a tier name (or the legacy boolean) comes from the client; the price is always computed on the server.
    let offerTier: OfferTier | null = null
    if (tier !== undefined && tier !== null) {
      if (!isOfferTier(tier)) return NextResponse.json({ error: 'Invalid offer' }, { status: 400 })
      if (tier === 'deluxe' && !DELUXE_ENABLED) return NextResponse.json({ error: 'This offer is not available yet' }, { status: 400 })
      offerTier = tier
    }
    // Legacy clients (page opened before the deploy) still send includeGumiho and get the old 19.99 / 27.98 prices.
    const gumihoAddon = offerTier ? OFFER_TIERS[offerTier].gumiho : includeGumiho === true
    const tierLabel = offerTier === 'deluxe' ? ' + Ask the Gumiho 1:1 + 2027 Snapshot + Lucky Bracelet' : gumihoAddon ? ' + Ask the Gumiho 1:1' : ''

    const { clientId, clientSecret, apiUrl } = getPayPalConfig()

    if (!clientId || !clientSecret) {
      console.error('[v0] payments: PayPal credentials not configured')
      return NextResponse.json({ error: 'Payment system not configured' }, { status: 500 })
    }

    const supabase = await createClient()
    const admin = createAdminClient()

    // Friend code (30% off Essential / Package). The percent is decided here from the code, never taken from the browser.
    let referral: { code: string; percent: number } | null = null
    if (typeof referralCode === 'string' && referralCode.trim()) {
      if (!offerTier || !referralApplies(offerTier)) {
        return NextResponse.json({ error: 'This friend code works on the Essential and Package offers.' }, { status: 400 })
      }
      const check = await resolveReferral(admin, referralCode, submissionId)
      if (!check.ok) {
        return NextResponse.json(
          { error: check.reason === 'own' ? 'You cannot use your own friend code.' : 'This friend code is not valid.' },
          { status: 400 },
        )
      }
      referral = { code: check.code, percent: check.percent }
    }
    const totalUsd = expectedTotalUsd(gumihoAddon, offerTier, referral?.percent)

    const { data: submission, error: fetchError } = await supabase
      .from('submissions')
      .select('id, name, utm_source, utm_medium, utm_campaign, utm_content')
      .eq('id', submissionId)
      .single()

    if (fetchError || !submission) {
      console.error('[v0] payments: submission not found', submissionId)
      return NextResponse.json({ error: 'Submission not found' }, { status: 404 })
    }

    // Already paid? Never create a second order.
    const { data: completed } = await admin
      .from('payments')
      .select('id')
      .eq('submission_id', submissionId)
      .eq('status', 'completed')
      .limit(1)

    if (completed && completed.length > 0) {
      return NextResponse.json({ success: true, alreadyPaid: true })
    }

    // A pending order may actually have been approved/captured already: settle it first.
    const { data: pendingRows } = await admin
      .from('payments')
      .select('paypal_order_id')
      .eq('submission_id', submissionId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(3)

    for (const pending of pendingRows ?? []) {
      const settled = await settlePayment(pending.paypal_order_id as string, 'browser')
      if (settled.state === 'completed' || settled.state === 'duplicate') {
        return NextResponse.json({ success: true, alreadyPaid: true })
      }
    }

    const accessToken = await getPayPalAccessToken()
    if (!accessToken) {
      return NextResponse.json({ error: 'Failed to authenticate with PayPal' }, { status: 500 })
    }

    const baseUrl = getBaseUrl(request)
    const orderPayload = {
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: submissionId,
          description: `Sajume 99 Facts Birth Chart Report${tierLabel} for ${submission.name}`,
          amount: {
            currency_code: 'USD',
            value: totalUsd,
          },
        },
      ],
      application_context: {
        brand_name: 'Sajume',
        landing_page: 'NO_PREFERENCE',
        user_action: 'PAY_NOW',
        return_url: `${baseUrl}/checkout/${submissionId}/success`,
        cancel_url: `${baseUrl}/checkout/${submissionId}`,
      },
    }

    const orderResponse = await fetch(`${apiUrl}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(orderPayload),
      signal: AbortSignal.timeout(20_000),
    })

    const orderData = await orderResponse.json()

    if (!orderResponse.ok || !orderData.id) {
      console.error('[v0] payments: PayPal order creation failed http', orderResponse.status)
      return NextResponse.json(
        { error: 'Failed to create payment order. Please try again.' },
        { status: 500 },
      )
    }

    const { error: insertError } = await admin.from('payments').insert({
      submission_id: submissionId,
      paypal_order_id: orderData.id,
      amount: Number(totalUsd),
      currency: 'USD',
      status: 'pending',
      gumiho_addon: gumihoAddon,
      offer_tier: offerTier,
      // Only written for friend-code orders, so a normal order never touches the new columns.
      ...(referral ? { referral_code: referral.code, discount_percent: referral.percent } : {}),
      utm_source: submission.utm_source,
      utm_medium: submission.utm_medium,
      utm_campaign: submission.utm_campaign,
      utm_content: submission.utm_content,
    })

    if (insertError) {
      console.error(`[v0] payments: INSERT FAILED order=${orderData.id} code=${insertError.code} msg=${insertError.message}`)
      return NextResponse.json(
        { error: 'We could not start your payment just now. You have not been charged. Please try again in a moment.' },
        { status: 500 },
      )
    }

    runInBackground('checkout abandon', () => enqueueCheckoutAbandonByOrder(orderData.id as string))

    const approvalUrl = orderData.links?.find((link: { rel: string }) => link.rel === 'approve')?.href
    if (!approvalUrl) {
      console.error('[v0] payments: no approval URL for order', orderData.id)
      return NextResponse.json({ error: 'Invalid response from PayPal' }, { status: 500 })
    }

    console.log('[v0] payments: order created', orderData.id, `via=${entryVia} browser=${entryBrowser}`)
    // Record only (never blocks the order). Ignored if the columns do not exist yet.
    try {
      await admin.from('payments').update({ checkout_via: entryVia, checkout_browser: entryBrowser }).eq('paypal_order_id', orderData.id)
    } catch {
      // logging only
    }
    return NextResponse.json({ id: orderData.id, approvalUrl, success: true })
  } catch (error) {
    console.error('[v0] payments: create order error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 })
  }
}
