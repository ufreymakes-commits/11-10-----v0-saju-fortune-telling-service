import type { SupabaseClient } from '@supabase/supabase-js'
import { ensureGumihoEntitlement } from '@/lib/payments/paypal-orders'

// Single-use creator coupons (table: public.creator_coupons, see supabase/creator-coupons.sql).
// One code = one free Standard order ($27.98: report + Ask the Gumiho 3 questions + 2027 Snapshot).
// The claim is one atomic UPDATE ... WHERE used_at IS NULL, so two people racing for the same code
// cannot both win. If anything fails after the claim, the claim is released so the code is not burned.

export type CreatorCouponResult =
  | { kind: 'not_found' }
  | { kind: 'error'; status: number; error: string }
  | { kind: 'ok'; redirectPath: string; submissionId: string; paymentId: string | null }

export function normalizeCreatorCode(code: string): string {
  return code.trim().toUpperCase()
}

export async function redeemCreatorCoupon(
  supabase: SupabaseClient,
  rawCode: string,
  submissionId: string,
  baseUrl: string,
): Promise<CreatorCouponResult> {
  const code = normalizeCreatorCode(rawCode)
  if (!code) return { kind: 'not_found' }

  const { data: coupon, error: lookupError } = await supabase
    .from('creator_coupons')
    .select('code, tier, expires_at, used_at')
    .eq('code', code)
    .maybeSingle()

  // Missing table, network trouble or an unknown code: behave as before (the caller tries friend codes next).
  if (lookupError) {
    console.error('[v0] creator coupon lookup failed:', lookupError.message)
    return { kind: 'not_found' }
  }
  if (!coupon) return { kind: 'not_found' }

  if (coupon.used_at) {
    return { kind: 'error', status: 400, error: 'This coupon code has already been used.' }
  }
  if (coupon.expires_at && new Date(coupon.expires_at as string).getTime() < Date.now()) {
    return { kind: 'error', status: 400, error: 'This coupon code has expired.' }
  }

  const { data: submission } = await supabase
    .from('submissions')
    .select('id, paid_report_url, utm_source, utm_medium, utm_campaign, utm_content')
    .eq('id', submissionId)
    .maybeSingle()
  if (!submission) {
    return { kind: 'error', status: 400, error: 'Invalid coupon code' }
  }

  // This person already has a paid report: do not burn the code, just send them to it.
  if (submission.paid_report_url) {
    try {
      return { kind: 'ok', redirectPath: new URL(submission.paid_report_url as string).pathname, submissionId, paymentId: null }
    } catch {
      return { kind: 'ok', redirectPath: submission.paid_report_url as string, submissionId, paymentId: null }
    }
  }
  const { data: alreadyPaid } = await supabase
    .from('payments')
    .select('id')
    .eq('submission_id', submissionId)
    .eq('status', 'completed')
    .limit(1)
    .maybeSingle()
  if (alreadyPaid) {
    return { kind: 'ok', redirectPath: `/coupon-success/${submissionId}`, submissionId, paymentId: null }
  }

  // Atomic claim: only one caller can flip used_at from NULL.
  const { data: claimed, error: claimError } = await supabase
    .from('creator_coupons')
    .update({ used_at: new Date().toISOString(), used_submission_id: submissionId })
    .eq('code', code)
    .is('used_at', null)
    .select('code')
  if (claimError) {
    console.error('[v0] creator coupon claim failed:', claimError.message)
    return { kind: 'error', status: 500, error: 'Failed to process coupon' }
  }
  if (!claimed || claimed.length === 0) {
    return { kind: 'error', status: 400, error: 'This coupon code has already been used.' }
  }

  const releaseClaim = async () => {
    const { error } = await supabase
      .from('creator_coupons')
      .update({ used_at: null, used_submission_id: null })
      .eq('code', code)
      .eq('used_submission_id', submissionId)
    if (error) console.error('[v0] creator coupon release FAILED code=' + code + ' msg=' + error.message)
  }

  const orderId = `COUPON-${code}-${submissionId}`
  const { data: payment, error: paymentError } = await supabase
    .from('payments')
    .insert({
      submission_id: submissionId,
      paypal_order_id: orderId,
      amount: 0,
      currency: 'USD',
      status: 'completed',
      completed_at: new Date().toISOString(),
      report_url: `${baseUrl}/report/${submissionId}/paid`,
      gumiho_addon: true,
      offer_tier: 'standard',
      utm_source: submission.utm_source ?? null,
      utm_medium: submission.utm_medium ?? null,
      utm_campaign: submission.utm_campaign ?? null,
      utm_content: submission.utm_content ?? null,
    })
    .select('id')
    .single()

  if (paymentError || !payment) {
    console.error('[v0] creator coupon payment insert failed:', paymentError?.message)
    await releaseClaim()
    return { kind: 'error', status: 500, error: 'Failed to process coupon' }
  }

  // Ask the Gumiho entitlement (3 questions + 2027 Snapshot). Idempotent; a missed call is also
  // repaired by the existing self-heal cron and page loads.
  const questionId = await ensureGumihoEntitlement(orderId, submissionId)
  if (!questionId) console.error(`[v0] creator coupon: gumiho entitlement not created yet order=${orderId} (will self-heal)`)

  console.log(`[v0] creator coupon redeemed code=${code} submission=${submissionId}`)
  return { kind: 'ok', redirectPath: `/coupon-success/${submissionId}`, submissionId, paymentId: payment.id as string }
}
