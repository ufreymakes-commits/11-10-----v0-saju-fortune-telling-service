import { createAdminClient } from '@/lib/supabase/server'
import { sendEmail } from '@/lib/email/send'
import { CRM_SITE_URL } from '@/lib/email/config'
import { escapeHtml, greetingName } from '@/lib/email/payment-confirmation'

// Free Gumiho questions earned by sharing a friend code. Nothing is stored as a balance:
//   earned  = completed payments that used the reviewer's code (a refunded friend order stops counting)
//   used    = bonus questions the reviewer has already asked (gumiho_payments rows 'BONUS-<question id>')
// so the balance can never drift out of sync with the real orders.
export const BONUS_PREFIX = 'BONUS-'

type Admin = ReturnType<typeof createAdminClient>
export type BonusCredits = { code: string | null; earned: number; used: number; balance: number }

export async function getBonusCredits(admin: Admin, submissionId: string): Promise<BonusCredits> {
  const { data: review } = await admin
    .from('report_reviews')
    .select('referral_code')
    .eq('submission_id', submissionId)
    .maybeSingle()
  const code = (review?.referral_code as string | null | undefined) ?? null

  let earned = 0
  if (code) {
    const { count } = await admin
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('referral_code', code)
      .eq('status', 'completed')
    earned = count ?? 0
  }
  const { count: usedCount } = await admin
    .from('gumiho_payments')
    .select('id', { count: 'exact', head: true })
    .eq('submission_id', submissionId)
    .eq('status', 'completed')
    .like('paypal_order_id', `${BONUS_PREFIX}%`)
  const used = usedCount ?? 0
  return { code, earned, used, balance: Math.max(earned - used, 0) }
}

// Called once when a friend's order is completed. Tells the code owner they earned a question. Best effort:
// it never throws and never affects the friend's payment.
export async function notifyReferrerOfPurchase(paymentId: string): Promise<void> {
  try {
    const admin = createAdminClient()
    const { data: payment } = await admin.from('payments').select('referral_code').eq('id', paymentId).maybeSingle()
    const code = payment?.referral_code as string | null | undefined
    if (!code) return

    const { data: review } = await admin
      .from('report_reviews')
      .select('submission_id')
      .eq('referral_code', code)
      .maybeSingle()
    if (!review) return
    const ownerId = review.submission_id as string

    const [{ data: owner }, credits] = await Promise.all([
      admin.from('submissions').select('name, email').eq('id', ownerId).maybeSingle(),
      getBonusCredits(admin, ownerId),
    ])
    if (!owner?.email) return

    const name = escapeHtml(greetingName(String(owner.name ?? '')))
    const url = `${CRM_SITE_URL}/ask-gumiho/${ownerId}/bonus`
    const n = credits.balance
    await sendEmail({
      to: String(owner.email),
      subject: 'A friend just used your code! You earned a free Gumiho question',
      html: `<p>Hi ${name},</p><p>Great news: a friend just completed an order with your friend code. You earned <b>1 free Gumiho 1:1 question</b>! 🦊</p><p>You now have <b>${n}</b> free question${n === 1 ? '' : 's'} waiting.</p><p><a href="${url}" style="display:inline-block;background:#5b36c9;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:bold">Use my free question</a></p><p>Every friend who completes an order with your code earns you another one.</p><p>Need help? Reply to this email.</p>`,
      text: `Great news: a friend just completed an order with your friend code. You earned 1 free Gumiho 1:1 question!\n\nYou now have ${n} free question${n === 1 ? '' : 's'} waiting.\nUse it here: ${url}\n\nEvery friend who completes an order with your code earns you another one.\n\nNeed help? Reply to this email.`,
    })
  } catch (e) {
    console.error('[v0] referral notify failed:', e instanceof Error ? e.message : 'unknown')
  }
}
