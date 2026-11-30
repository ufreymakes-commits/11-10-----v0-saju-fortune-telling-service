import { after } from 'next/server'
import { getPayPalConfig } from '@/lib/paypal'
import { createAdminClient } from '@/lib/supabase/server'
import { paidReportUrl } from '@/lib/payments/base-url'
import { startServerGeneration } from '@/lib/payments/start-generation'
import { sendPaymentConfirmationEmail } from '@/lib/email/payment-confirmation'
import { enqueuePostPurchase } from '@/lib/email/queue'

// Single source of truth per product (defined in prices.ts so client code can import it too):
// used for the PayPal order, the stored payment row and the capture check.
import {
  PRICE_USD,
  COMPAT_PRICE_USD,
  COMPAT_BUYER_PRICE_USD,
  GUMIHO_PRICE_USD,
  GUMIHO_ADDON_PRICE_USD,
} from '@/lib/payments/prices'

export { PRICE_USD, COMPAT_PRICE_USD, COMPAT_BUYER_PRICE_USD, GUMIHO_PRICE_USD, GUMIHO_ADDON_PRICE_USD }

const toCents = (usd: string) => Math.round(Number(usd) * 100)

// Expected total for a 99 Facts payment row: base price, plus the Gumiho add-on when the row has the flag.
export function expectedTotalCents(gumihoAddon: boolean | null | undefined): number {
  return toCents(PRICE_USD) + (gumihoAddon ? toCents(GUMIHO_ADDON_PRICE_USD) : 0)
}

export function expectedTotalUsd(gumihoAddon: boolean | null | undefined): string {
  return (expectedTotalCents(gumihoAddon) / 100).toFixed(2)
}

const REQUEST_TIMEOUT_MS = 20_000
const ORDER_NOT_APPROVED_FAIL_AFTER_MS = 3 * 60 * 60 * 1000

export type SettleSource = 'browser' | 'webhook' | 'cron'
export type SettleState = 'completed' | 'pending' | 'failed' | 'duplicate'
export interface SettleResult {
  state: SettleState
  changed: boolean
  submissionId: string | null
  /** PayPal order status when the order is not approved yet (e.g. CREATED, PAYER_ACTION_REQUIRED). */
  orderStatus?: string
  /** PayPal link the buyer must open to finish (e.g. card 3-D Secure) when orderStatus is PAYER_ACTION_REQUIRED. */
  payerActionUrl?: string
  /** Seconds since we created the order, i.e. roughly how long the buyer was away at PayPal. For analysis only. */
  orderAgeSeconds?: number
  /** PayPal payment_source kind on a not-approved order (e.g. "card", "paypal"), when PayPal reports one. For analysis only. */
  paymentSource?: string | null
}

// Why a payment row ended up failed, for analysis only. Written next to status='failed'; never changes the flow.
export interface FailureDetail {
  orderStatus?: string | null
  captureStatus?: string | null
  /** capture.status_details.reason, e.g. "BUYER_COMPLAINT", "DECLINED_BY_RISK_FRAUD_FILTERS" */
  statusReason?: string | null
  /** Card network/processor codes from capture.processor_response, when PayPal returns them. */
  processorResponse?: Record<string, string> | null
  /** "issue" values from a PayPal error body, e.g. ["INSTRUMENT_DECLINED"] */
  issues?: string[]
  debugId?: string | null
  paymentMethod?: string | null
  source?: SettleSource
}

type PayPalResponse = { status: number; body: any } | null // null = network error / timeout

// ---------------------------------------------------------------------------
// PayPal REST helpers
// ---------------------------------------------------------------------------

export async function getPayPalAccessToken(): Promise<string | null> {
  const { clientId, clientSecret, apiUrl } = getPayPalConfig()
  if (!clientId || !clientSecret) {
    console.error('[v0] payments: PayPal credentials missing')
    return null
  }
  try {
    const res = await fetch(`${apiUrl}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) {
      console.error('[v0] payments: PayPal auth failed http', res.status)
      return null
    }
    const data = await res.json()
    return (data.access_token as string) ?? null
  } catch (e) {
    console.error('[v0] payments: PayPal auth error:', e instanceof Error ? e.message : 'unknown')
    return null
  }
}

async function paypalRequest(
  path: string,
  token: string,
  init: { method?: 'GET' | 'POST'; body?: unknown; requestId?: string } = {},
): Promise<PayPalResponse> {
  const { apiUrl } = getPayPalConfig()
  try {
    const res = await fetch(`${apiUrl}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.requestId ? { 'PayPal-Request-Id': init.requestId } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const body = await res.json().catch(() => ({}))
    return { status: res.status, body }
  } catch (e) {
    console.error('[v0] payments: PayPal request error:', e instanceof Error ? e.message : 'unknown')
    return null
  }
}

export async function getOrder(orderId: string, token: string) {
  return paypalRequest(`/v2/checkout/orders/${encodeURIComponent(orderId)}`, token)
}

export async function captureOrder(orderId: string, token: string) {
  return paypalRequest(`/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, token, {
    method: 'POST',
    body: {},
    requestId: `capture-${orderId}`,
  })
}

export async function refundCapture(captureId: string): Promise<boolean> {
  const token = await getPayPalAccessToken()
  if (!token) return false
  const res = await paypalRequest(`/v2/payments/captures/${encodeURIComponent(captureId)}/refund`, token, {
    method: 'POST',
    body: {},
    requestId: `refund-${captureId}`,
  })
  return Boolean(res && res.status >= 200 && res.status < 300)
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function runAfter(task: () => Promise<unknown>) {
  const safe = () => task().catch((e) => console.error('[v0] payments: background task failed:', e instanceof Error ? e.message : 'unknown'))
  try {
    after(safe)
  } catch {
    void safe()
  }
}

// How the buyer paid, from PayPal's payment_source: "card:VISA", "paypal:VERIFIED" (PayPal account),
// "paypal:UNVERIFIED" (usually a guest paying by card inside the PayPal window), etc.
export function paymentMethodOf(body: any): string | null {
  const ps = body?.payment_source
  if (!ps || typeof ps !== 'object') return null
  const kind = Object.keys(ps)[0]
  if (!kind) return null
  const v = ps[kind] ?? {}
  const detail = kind === 'card' ? v.brand ?? v.type : kind === 'paypal' ? v.account_status : undefined
  return detail ? `${kind}:${String(detail)}` : kind
}

function extractCapture(order: any) {
  const captures: any[] = order?.purchase_units?.[0]?.payments?.captures ?? []
  return captures.find((c) => c?.status === 'COMPLETED') ?? captures[0] ?? null
}

function issuesOf(body: any): string[] {
  const details: Array<{ issue?: string }> = Array.isArray(body?.details) ? body.details : []
  return details.map((d) => d.issue ?? '').filter(Boolean)
}

// Card processor codes PayPal attaches to a capture (response_code, avs_code, cvv_code, ...). Strings only, trimmed.
function processorResponseOf(capture: any): Record<string, string> | null {
  const pr = capture?.processor_response
  if (!pr || typeof pr !== 'object') return null
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(pr)) {
    if (typeof v === 'string' && v.length <= 64) out[k] = v
  }
  return Object.keys(out).length > 0 ? out : null
}

function isMissingColumn(error: { code?: string; message?: string } | null) {
  if (!error) return false
  return error.code === 'PGRST204' || error.code === '42703' || /column .* (does not exist|of 'payments')/i.test(error.message ?? '')
}

function log(orderId: string, source: SettleSource, state: string, extra = '') {
  console.log(`[v0] payments: settle order=${orderId} source=${source} state=${state}${extra ? ' ' + extra : ''}`)
}

// ---------------------------------------------------------------------------
// Gumiho add-on entitlement: one completed gumiho_payments row (key BUNDLE-<order id>,
// protected by a unique index) plus one placeholder gumiho_questions row (empty questions
// until the buyer asks them). Safe to call any number of times; never throws.
// ---------------------------------------------------------------------------

export async function ensureGumihoEntitlement(orderId: string, submissionId: string): Promise<string | null> {
  try {
    const admin = createAdminClient()
    const bundleKey = `BUNDLE-${orderId}`
    const findPayment = () =>
      admin.from('gumiho_payments').select('id, gumiho_question_id').eq('paypal_order_id', bundleKey).limit(1).maybeSingle()

    const existing = await findPayment()
    if (existing.error) {
      console.error(`[v0] payments: GUMIHO ENTITLEMENT lookup failed order=${orderId} msg=${existing.error.message}`)
      return null
    }
    let gumihoPayment = existing.data

    if (!gumihoPayment) {
      const inserted = await admin
        .from('gumiho_payments')
        .insert({
          submission_id: submissionId,
          paypal_order_id: bundleKey,
          amount: Number(GUMIHO_ADDON_PRICE_USD),
          currency: 'USD',
          status: 'completed',
          completed_at: new Date().toISOString(),
        })
        .select('id, gumiho_question_id')
        .single()

      if (inserted.error && inserted.error.code !== '23505') {
        console.error(`[v0] payments: GUMIHO ENTITLEMENT payment insert FAILED order=${orderId} code=${inserted.error.code} msg=${inserted.error.message}`)
        return null
      }
      gumihoPayment = inserted.error ? (await findPayment()).data : inserted.data
    }

    if (!gumihoPayment) return null
    if (gumihoPayment.gumiho_question_id) return gumihoPayment.gumiho_question_id as string

    const question = await admin
      .from('gumiho_questions')
      .insert({ submission_id: submissionId, question_1: '', question_2: '', question_3: '' })
      .select('id')
      .single()
    if (question.error || !question.data) {
      console.error(`[v0] payments: GUMIHO ENTITLEMENT question insert FAILED order=${orderId} msg=${question.error?.message}`)
      return null
    }

    const linked = await admin
      .from('gumiho_payments')
      .update({ gumiho_question_id: question.data.id })
      .eq('id', gumihoPayment.id)
      .is('gumiho_question_id', null)
      .select('gumiho_question_id')

    if (linked.error || !linked.data || linked.data.length === 0) {
      // Lost a race with another path (or the link failed): drop our spare placeholder.
      await admin.from('gumiho_questions').delete().eq('id', question.data.id)
      if (linked.error) {
        console.error(`[v0] payments: GUMIHO ENTITLEMENT link FAILED order=${orderId} msg=${linked.error.message}`)
        return null
      }
      return ((await findPayment()).data?.gumiho_question_id as string | null | undefined) ?? null
    }

    console.log(`[v0] payments: gumiho entitlement created order=${orderId} question=${question.data.id}`)
    return question.data.id as string
  } catch (e) {
    console.error(`[v0] payments: GUMIHO ENTITLEMENT error order=${orderId}:`, e instanceof Error ? e.message : 'unknown')
    return null
  }
}

// ---------------------------------------------------------------------------
// settlePayment: idempotent, safe to call many times from browser/webhook/cron
// ---------------------------------------------------------------------------

export async function settlePayment(orderId: string, source: SettleSource): Promise<SettleResult> {
  const admin = createAdminClient()

  const { data: row, error: rowError } = await admin
    .from('payments')
    .select('id, submission_id, status, created_at, gumiho_addon')
    .eq('paypal_order_id', orderId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (rowError) {
    console.error('[v0] payments: lookup failed', orderId, rowError.message)
    return { state: 'pending', changed: false, submissionId: null }
  }
  if (!row) {
    log(orderId, source, 'unknown-order')
    return { state: 'failed', changed: false, submissionId: null }
  }

  const submissionId = row.submission_id as string
  const result = (state: SettleState, changed = false): SettleResult => ({ state, changed, submissionId })

  if (row.status === 'completed') {
    // Re-running settle repairs a missing Gumiho entitlement (idempotent).
    if (row.gumiho_addon) await ensureGumihoEntitlement(orderId, submissionId)
    return result('completed')
  }
  if (row.status === 'duplicate_paid') return result('duplicate')
  if (row.status === 'refunded') return result('failed')

  const ageMs = Date.now() - new Date(row.created_at).getTime()

  const markFailed = async (reason: string, detail: FailureDetail = {}) => {
    await admin.from('payments').update({ status: 'failed' }).eq('id', row.id).in('status', ['pending', 'failed'])
    log(orderId, source, 'failed', `reason=${reason}`)
    // Record only: a separate write that can never touch a completed row or change the status.
    try {
      const why = await admin
        .from('payments')
        .update({ failure_reason: reason, failure_detail: { ...detail, source } })
        .eq('id', row.id)
        .eq('status', 'failed')
      if (why.error && !isMissingColumn(why.error)) {
        console.error(`[v0] payments: failure_reason update failed order=${orderId} msg=${why.error.message}`)
      }
    } catch {
      // logging only
    }
    return result('failed')
  }

  const token = await getPayPalAccessToken()
  if (!token) return result('pending')

  let order = await getOrder(orderId, token)
  if (!order || order.status >= 500) return result('pending')
  if (order.status >= 400) {
    log(orderId, source, 'pending', `getOrder http=${order.status}`)
    return result('pending')
  }

  if (order.body?.status === 'VOIDED') return markFailed('order-voided', { orderStatus: 'VOIDED', paymentMethod: paymentMethodOf(order.body) })

  let capture = extractCapture(order.body)
  let sourceBody: any = order.body // the body we read payment_source from (capture response when we capture)

  if (!capture) {
    if (order.body?.status === 'APPROVED') {
      const cap = await captureOrder(orderId, token)
      if (!cap || cap.status >= 500) return result('pending')

      if (cap.status >= 200 && cap.status < 300) {
        capture = extractCapture(cap.body)
        sourceBody = cap.body
      } else {
        const issues = issuesOf(cap.body)
        if (issues.includes('ORDER_ALREADY_CAPTURED') || issues.includes('ORDER_ALREADY_COMPLETED')) {
          const again = await getOrder(orderId, token)
          if (!again || again.status >= 400) return result('pending')
          capture = extractCapture(again.body)
          sourceBody = again.body
        } else if (issues.includes('INSTRUMENT_DECLINED')) {
          return markFailed('instrument-declined', {
            orderStatus: 'APPROVED',
            issues,
            debugId: typeof cap.body?.debug_id === 'string' ? cap.body.debug_id : null,
            paymentMethod: paymentMethodOf(order.body),
          })
        } else if (issues.includes('ORDER_NOT_APPROVED') && ageMs > ORDER_NOT_APPROVED_FAIL_AFTER_MS) {
          return markFailed('order-not-approved-expired', { orderStatus: 'APPROVED', issues, paymentMethod: paymentMethodOf(order.body) })
        } else {
          log(orderId, source, 'pending', `capture http=${cap.status} issues=${issues.join(',') || 'none'}`)
          return result('pending')
        }
      }
    } else if (ageMs > ORDER_NOT_APPROVED_FAIL_AFTER_MS) {
      return markFailed(`order-${String(order.body?.status ?? 'unknown').toLowerCase()}-expired`, {
        orderStatus: order.body?.status ?? null,
        paymentMethod: paymentMethodOf(order.body),
      })
    } else {
      // Not approved yet: the buyer has not finished at PayPal (or needs a card verification step).
      const orderStatus = String(order.body?.status ?? 'UNKNOWN')
      const links: Array<{ rel?: string; href?: string }> = Array.isArray(order.body?.links) ? order.body.links : []
      const payerActionUrl = links.find((l) => l.rel === 'payer-action')?.href
      const paymentSource = paymentMethodOf(order.body)
      if (source === 'browser') log(orderId, source, 'pending', `order-status=${orderStatus}${payerActionUrl ? ' payer-action' : ''} method=${paymentSource ?? 'none'}`)
      return {
        state: 'pending',
        changed: false,
        submissionId,
        orderStatus,
        payerActionUrl,
        orderAgeSeconds: Number.isFinite(ageMs) && ageMs >= 0 ? Math.round(ageMs / 1000) : undefined,
        paymentSource,
      }
    }
  }

  if (!capture) return result('pending')

  if (capture.status === 'DECLINED' || capture.status === 'FAILED') {
    return markFailed(`capture-${capture.status.toLowerCase()}`, {
      orderStatus: sourceBody?.status ?? order.body?.status ?? null,
      captureStatus: capture.status,
      statusReason: typeof capture.status_details?.reason === 'string' ? capture.status_details.reason : null,
      processorResponse: processorResponseOf(capture),
      paymentMethod: paymentMethodOf(sourceBody) ?? paymentMethodOf(order.body),
    })
  }
  if (capture.status !== 'COMPLETED') {
    log(orderId, source, 'pending', `capture-status=${capture.status}`)
    return result('pending')
  }

  const expectedCents = expectedTotalCents(row.gumiho_addon as boolean | null)
  const amountOk =
    Math.round(Number(capture.amount?.value) * 100) === expectedCents && capture.amount?.currency_code === 'USD'
  if (!amountOk) {
    console.error(
      `[v0] payments: AMOUNT MISMATCH order=${orderId} expected=${(expectedCents / 100).toFixed(2)} amount=${capture.amount?.value} currency=${capture.amount?.currency_code}`,
    )
    return result('pending')
  }

  const captureId = (capture.id as string | undefined) ?? null

  // Duplicate protection: another completed payment already exists for this submission.
  const { data: others } = await admin
    .from('payments')
    .select('id')
    .eq('submission_id', submissionId)
    .eq('status', 'completed')
    .neq('id', row.id)
    .limit(1)

  if (others && others.length > 0) {
    console.error(`[v0] payments: DUPLICATE PAYMENT ${orderId}`)
    let nextStatus: 'duplicate_paid' | 'refunded' = 'duplicate_paid'
    if (process.env.PAYPAL_AUTO_REFUND_DUPLICATES === 'true' && captureId) {
      if (await refundCapture(captureId)) nextStatus = 'refunded'
    }
    const dupUpdate = await admin
      .from('payments')
      .update({ status: nextStatus, paypal_capture_id: captureId })
      .eq('id', row.id)
      .neq('status', 'completed')
    if (isMissingColumn(dupUpdate.error)) {
      await admin.from('payments').update({ status: nextStatus }).eq('id', row.id).neq('status', 'completed')
    }
    return result('duplicate')
  }

  const payerCountry =
    order.body?.payer?.address?.country_code ?? capture?.payer?.address?.country_code ?? null
  const baseFields = {
    status: 'completed',
    completed_at: new Date().toISOString(),
    payer_country: payerCountry,
    report_url: paidReportUrl(submissionId),
  }

  let update = await admin
    .from('payments')
    .update({ ...baseFields, paypal_capture_id: captureId })
    .eq('id', row.id)
    .neq('status', 'completed')
    .select('id')

  if (isMissingColumn(update.error)) {
    console.error('[v0] payments: paypal_capture_id column missing; run scripts/020_payments_hardening.sql')
    update = await admin.from('payments').update(baseFields).eq('id', row.id).neq('status', 'completed').select('id')
  }

  if (update.error) {
    console.error(`[v0] payments: completing update FAILED order=${orderId} code=${update.error.code} msg=${update.error.message}`)
    return result('pending')
  }

  if (!update.data || update.data.length === 0) {
    // Someone else (webhook / browser) completed it between our read and write.
    if (row.gumiho_addon) await ensureGumihoEntitlement(orderId, submissionId)
    return result('completed')
  }

  const paymentMethod = paymentMethodOf(sourceBody) ?? paymentMethodOf(order.body)
  log(orderId, source, 'completed', `changed=true method=${paymentMethod ?? 'unknown'}`)
  // Record only; never affects the payment. Ignored if the column does not exist yet.
  if (paymentMethod) {
    const pm = await admin.from('payments').update({ payment_method: paymentMethod }).eq('id', row.id)
    if (pm.error && !isMissingColumn(pm.error)) console.error(`[v0] payments: payment_method update failed order=${orderId} msg=${pm.error.message}`)
  }

  // A failure here never undoes the paid report; the next settle / report page view repairs it.
  if (row.gumiho_addon) await ensureGumihoEntitlement(orderId, submissionId)

  runAfter(() => sendPaymentConfirmationEmail(row.id as string))
  runAfter(() => enqueuePostPurchase(row.id as string))
  if (source === 'webhook') {
    runAfter(() => startServerGeneration(submissionId, 'webhook'))
  }

  return result('completed', true)
}

// ---------------------------------------------------------------------------
// captureAndVerifyOrder: capture (if needed) and verify amount/currency/reference
// for the Compatibility and Gumiho flows. Never returns 'paid' unless PayPal
// reports a COMPLETED capture of exactly the expected USD amount for the
// expected reference_id.
// ---------------------------------------------------------------------------

export type VerifiedCapture =
  | {
      state: 'paid'
      captureId: string | null
      payerCountry: string | null
      payerEmail: string | null
      customId: string | null
    }
  | { state: 'pending' }
  | { state: 'failed'; reason: string }
  | { state: 'mismatch'; reason: string }

export async function captureAndVerifyOrder(
  orderId: string,
  expected: { amountUsd: string; referenceId: string },
): Promise<VerifiedCapture> {
  const token = await getPayPalAccessToken()
  if (!token) return { state: 'pending' }

  const order = await getOrder(orderId, token)
  if (!order || order.status >= 400) {
    console.error(`[v0] payments: verify getOrder unavailable order=${orderId} http=${order?.status ?? 'network'}`)
    return { state: 'pending' }
  }
  if (order.body?.status === 'VOIDED') return { state: 'failed', reason: 'order-voided' }

  const referenceId = order.body?.purchase_units?.[0]?.reference_id ?? null
  let capture = extractCapture(order.body)
  let payer = order.body?.payer

  if (!capture) {
    if (order.body?.status !== 'APPROVED') return { state: 'pending' }

    const cap = await captureOrder(orderId, token)
    if (!cap || cap.status >= 500) return { state: 'pending' }

    if (cap.status >= 200 && cap.status < 300) {
      capture = extractCapture(cap.body)
      payer = cap.body?.payer ?? payer
    } else {
      const issues = issuesOf(cap.body)
      if (issues.includes('ORDER_ALREADY_CAPTURED') || issues.includes('ORDER_ALREADY_COMPLETED')) {
        const again = await getOrder(orderId, token)
        if (!again || again.status >= 400) return { state: 'pending' }
        capture = extractCapture(again.body)
        payer = again.body?.payer ?? payer
      } else if (issues.includes('INSTRUMENT_DECLINED')) {
        return { state: 'failed', reason: 'instrument-declined' }
      } else {
        console.error(`[v0] payments: verify capture http=${cap.status} order=${orderId} issues=${issues.join(',') || 'none'}`)
        return { state: 'pending' }
      }
    }
  }

  if (!capture) return { state: 'pending' }
  if (capture.status === 'DECLINED' || capture.status === 'FAILED') {
    return { state: 'failed', reason: `capture-${String(capture.status).toLowerCase()}` }
  }
  if (capture.status !== 'COMPLETED') return { state: 'pending' }

  const capturedCents = Math.round(Number(capture.amount?.value) * 100)
  const expectedCents = Math.round(Number(expected.amountUsd) * 100)
  const currency = capture.amount?.currency_code
  if (!Number.isFinite(capturedCents) || capturedCents !== expectedCents || currency !== 'USD') {
    const reason = `amount expected=${expected.amountUsd} USD captured=${capture.amount?.value} ${currency}`
    console.error(`[v0] payments: AMOUNT MISMATCH order=${orderId} ${reason}`)
    return { state: 'mismatch', reason }
  }
  if (referenceId !== expected.referenceId) {
    const reason = `reference expected=${expected.referenceId} order=${referenceId}`
    console.error(`[v0] payments: REFERENCE MISMATCH order=${orderId} ${reason}`)
    return { state: 'mismatch', reason }
  }

  return {
    state: 'paid',
    captureId: (capture.id as string | undefined) ?? null,
    payerCountry: payer?.address?.country_code ?? capture?.payer?.address?.country_code ?? null,
    payerEmail: (payer?.email_address ?? capture?.payer?.email_address ?? null) as string | null,
    customId: (order.body?.purchase_units?.[0]?.custom_id as string | undefined) ?? null,
  }
}
