import { NextRequest, NextResponse, after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { sendPaymentConfirmationEmail } from '@/lib/email/payment-confirmation'
import { resolveReferral } from '@/lib/referral'
import { redeemCreatorCoupon } from '@/lib/payments/creator-coupon'

const VALID_COUPON = 'znvhsDlqslek123'

// Same canonical base URL logic as generate-paid-report, so payments.report_url matches submissions.paid_report_url
function getCanonicalBaseUrl(): string {
  return process.env.NEXT_PUBLIC_CANONICAL_URL ||
    process.env.NEXT_PUBLIC_BASE_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000')
}

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

export async function POST(req: NextRequest) {
  const { code, submissionId } = await req.json()

  if (!code || !submissionId) {
    return NextResponse.json({ success: false, error: 'Missing fields' }, { status: 400 })
  }

  if (code.trim() !== VALID_COUPON) {
    // Not the master code: it may be a single-use creator code (one free Standard order).
    const creator = await redeemCreatorCoupon(supabase, code, submissionId, getCanonicalBaseUrl())
    if (creator.kind === 'error') {
      return NextResponse.json({ success: false, error: creator.error }, { status: creator.status })
    }
    if (creator.kind === 'ok') {
      if (creator.paymentId) {
        const paymentId = creator.paymentId
        after(async () => {
          try {
            await sendPaymentConfirmationEmail(paymentId)
          } catch (e) {
            console.error('[v0] creator coupon confirmation email failed:', e)
          }
        })
      }
      return NextResponse.json({ success: true, redirectPath: creator.redirectPath, submissionId: creator.submissionId })
    }

    // Not a creator code either: it may be a friend code ($5 off). Nothing is charged here; the checkout sends it to create-order.
    const referral = await resolveReferral(supabase, code, submissionId)
    if (referral.ok) {
      return NextResponse.json({ success: true, referral: { code: referral.code, offCents: referral.offCents } })
    }
    const error = referral.reason === 'own' ? 'You cannot use your own friend code.' : 'Invalid coupon code'
    return NextResponse.json({ success: false, error }, { status: 400 })
  }

  // Check if paid report already exists (e.g. paid via PayPal)
  const { data: existing } = await supabase
    .from('submissions')
    .select('paid_report_url, utm_source, utm_medium, utm_campaign, utm_content')
    .eq('id', submissionId)
    .single()

  if (existing?.paid_report_url) {
    // Already has paid report — extract path and redirect
    try {
      const pathname = new URL(existing.paid_report_url).pathname
      return NextResponse.json({ success: true, redirectPath: pathname })
    } catch {
      return NextResponse.json({ success: true, redirectPath: existing.paid_report_url })
    }
  }

  // Same canonical base URL logic as generate-paid-report, so payments.report_url matches submissions.paid_report_url
  const baseUrl = process.env.NEXT_PUBLIC_CANONICAL_URL ||
    process.env.NEXT_PUBLIC_BASE_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000')

  // No paid report yet — create payment record for coupon (same structure as PayPal)
  const { data: payment, error: paymentError } = await supabase
    .from('payments')
    .insert({
      submission_id: submissionId,
      paypal_order_id: `COUPON-${code.trim()}-${submissionId}`,
      amount: 0,
      currency: 'USD',
      status: 'completed',
      completed_at: new Date().toISOString(),
      report_url: `${baseUrl}/report/${submissionId}/paid`,
      utm_source: existing?.utm_source ?? null,
      utm_medium: existing?.utm_medium ?? null,
      utm_campaign: existing?.utm_campaign ?? null,
      utm_content: existing?.utm_content ?? null,
    })
    .select('id')
    .single()

  if (paymentError || !payment) {
    console.error('[v0] Failed to create coupon payment record:', paymentError)
    return NextResponse.json({ success: false, error: 'Failed to process coupon' }, { status: 500 })
  }

  after(async () => {
    try {
      await sendPaymentConfirmationEmail(payment.id as string)
    } catch (e) {
      console.error('[v0] coupon confirmation email failed:', e)
    }
  })

  // Return submissionId to client
  // Client (coupon-success page) will call generate-paid-report directly, same as PayPal flow
  return NextResponse.json({
    success: true,
    redirectPath: `/coupon-success/${submissionId}`,
    submissionId,
  })
}
