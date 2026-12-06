import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { createBraceletCoupon, deleteDiscount, isShopifyConfigured } from '@/lib/shopify/coupon'
import { sendEmail } from '@/lib/email/send'
import { CRM_SITE_URL } from '@/lib/email/config'
import { escapeHtml, greetingName } from '@/lib/email/payment-confirmation'

export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BRACELET_URL = 'https://sajume.com/products/personal-luck-bracelet'

type Admin = ReturnType<typeof createAdminClient>
const ADMIN_ALERT_EMAIL = process.env.ADMIN_ALERT_EMAIL || 'hello@sajume.com'
const PENDING_MSG = 'We are preparing your coupon. It will be emailed to you within 24 hours.'

// Writes a row without ever overwriting a coupon that was already issued (two requests can arrive together).
async function writeRow(admin: Admin, submissionId: string, fields: Record<string, unknown>): Promise<'ok' | 'issued_elsewhere'> {
  const row = { ...fields, updated_at: new Date().toISOString() }
  const ins = await admin.from('bracelet_coupons').insert({ submission_id: submissionId, ...row })
  if (!ins.error) return 'ok'
  const upd = await admin.from('bracelet_coupons').update(row).eq('submission_id', submissionId).neq('status', 'issued').select('submission_id')
  return upd.data && upd.data.length > 0 ? 'ok' : 'issued_elsewhere'
}


// Tells the owner once per buyer that a paid Ultimate buyer has no coupon yet. Never blocks or throws.
async function alertOwner(admin: Admin, submissionId: string, reason: string) {
  try {
    const { data: row } = await admin.from('bracelet_coupons').select('admin_notified_at').eq('submission_id', submissionId).maybeSingle()
    if (row?.admin_notified_at) return
    const { data: sub } = await admin.from('submissions').select('email').eq('id', submissionId).maybeSingle()
    const buyer = escapeHtml((sub?.email as string | undefined) ?? 'unknown')
    const why = escapeHtml(reason.slice(0, 300))
    const result = await sendEmail({
      to: ADMIN_ALERT_EMAIL,
      subject: '[Sajume] Bracelet purchase completed, but coupon creation failed',
      html: `<p>An Ultimate buyer paid, but the bracelet coupon could not be created.</p><ul><li>Buyer: ${buyer}</li><li>Submission: ${submissionId}</li><li>Reason: ${why}</li></ul><p>The buyer was told the coupon will be emailed within 24 hours. The coupon is retried automatically when they reopen the report; you can also create one by hand in Shopify.</p>`,
      text: `An Ultimate buyer paid, but the bracelet coupon could not be created.\nBuyer: ${sub?.email ?? 'unknown'}\nSubmission: ${submissionId}\nReason: ${reason.slice(0, 300)}\nThe buyer was told the coupon will be emailed within 24 hours.`,
    })
    if (result === 'sent') {
      await admin.from('bracelet_coupons').update({ admin_notified_at: new Date().toISOString() }).eq('submission_id', submissionId)
    }
  } catch {
    // alert is best effort
  }
}

// Gives an Ultimate buyer their one single-use bracelet coupon. Safe to call again: the same buyer always gets the same code.
export async function POST(request: Request) {
  try {
    const { submissionId } = await request.json().catch(() => ({}))
    if (typeof submissionId !== 'string' || !UUID_RE.test(submissionId)) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
    const admin = createAdminClient()

    // Only a completed Ultimate (deluxe) payment gets a coupon.
    const { data: pay } = await admin
      .from('payments')
      .select('id, offer_tier, status')
      .eq('submission_id', submissionId)
      .eq('status', 'completed')
      .eq('offer_tier', 'deluxe')
      .limit(1)
      .maybeSingle()
    if (!pay) return NextResponse.json({ error: 'Not eligible' }, { status: 403 })

    const { data: existing } = await admin
      .from('bracelet_coupons')
      .select('code, status, expires_at, attempts')
      .eq('submission_id', submissionId)
      .maybeSingle()
    if (existing?.status === 'issued' && existing.code) {
      return NextResponse.json({ status: 'issued', code: existing.code, expiresAt: existing.expires_at, shopUrl: BRACELET_URL })
    }

    if (!isShopifyConfigured()) {
      await writeRow(admin, submissionId, { status: 'failed', last_error: 'shopify env not set' })
      await alertOwner(admin, submissionId, 'shopify env not set')
      return NextResponse.json({ status: 'pending', message: PENDING_MSG })
    }

    let created
    try {
      created = await createBraceletCoupon(submissionId.slice(0, 8))
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'unknown'
      console.error('[v0] bracelet coupon: create failed', msg)
      await writeRow(admin, submissionId, { status: 'failed', attempts: (existing?.attempts ?? 0) + 1, last_error: msg.slice(0, 300) })
      await alertOwner(admin, submissionId, msg)
      return NextResponse.json({ status: 'pending', message: PENDING_MSG })
    }

    // submission_id is the primary key and an issued row is never overwritten, so only one coupon per buyer survives.
    const saved = await writeRow(admin, submissionId, {
      code: created.code,
      shopify_discount_id: created.discountId,
      status: 'issued',
      expires_at: created.expiresAt,
      last_error: null,
    })
    if (saved === 'issued_elsewhere') {
      await deleteDiscount(created.discountId)
      const { data: winner } = await admin.from('bracelet_coupons').select('code, expires_at').eq('submission_id', submissionId).eq('status', 'issued').maybeSingle()
      if (winner?.code) return NextResponse.json({ status: 'issued', code: winner.code, expiresAt: winner.expires_at, shopUrl: BRACELET_URL })
      return NextResponse.json({ status: 'pending', message: PENDING_MSG })
    }

    // Copy by email too, so the code is not lost if the page is closed. Never blocks the response.
    try {
      const { data: sub } = await admin.from('submissions').select('email, name').eq('id', submissionId).maybeSingle()
      if (sub?.email) {
        const name = escapeHtml(greetingName(sub.name as string | null))
        const exp = new Date(created.expiresAt).toISOString().slice(0, 10)
        await sendEmail({
          to: sub.email as string,
          subject: 'Your free Sajume bracelet coupon',
          html: `<p>Hi ${name},</p><p>Your bracelet coupon code is:</p><p style="font-size:20px;letter-spacing:1px"><b>${created.code}</b></p><p>It covers the bracelet and shipping (100% off), works once, and is valid until ${exp}.</p><p><b>How to use it</b></p><ol><li>Copy the coupon code, then open our shop: <a href="${BRACELET_URL}">${BRACELET_URL}</a></li><li>Click the bracelet you need. At checkout, tap <b>&quot;More payment options&quot;</b>.<br><img src="${CRM_SITE_URL}/email/coupon-more-options.png" alt="More payment options link on the bracelet page" width="486" style="max-width:100%;height:auto;margin-top:8px;border:1px solid #e3dff2;border-radius:8px"></li><li>Near the bottom of the checkout page, paste your code into <b>&quot;Add discount&quot;</b>.<br><img src="${CRM_SITE_URL}/email/coupon-add-discount.png" alt="Add discount button on the checkout page" width="486" style="max-width:100%;height:auto;margin-top:8px;border:1px solid #e3dff2;border-radius:8px"></li><li>When the total shows <b>$0.00</b>, place your order.</li></ol><p>Need help? Reply to this email.</p>`,
          text: `Your bracelet coupon code: ${created.code}\n100% off the bracelet and shipping, one use, valid until ${exp}.\n\nHow to use it:\n1. Copy the code, then open our shop: ${BRACELET_URL}\n2. Click the bracelet you need. At checkout, tap "More payment options".\n3. Near the bottom of the checkout page, paste your code into "Add discount".\n4. When the total shows $0.00, place your order.\n\nNeed help? Reply to this email.`,
        })
      }
    } catch {
      // email is a backup only
    }

    return NextResponse.json({ status: 'issued', code: created.code, expiresAt: created.expiresAt, shopUrl: BRACELET_URL })
  } catch (e) {
    console.error('[v0] bracelet coupon error:', e instanceof Error ? e.message : 'unknown')
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 })
  }
}
