// Daily 13:00 KST (04:00 UTC): one email to the owner listing the reviews submitted since the last digest.
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { sendEmail } from '@/lib/email/send'
import { escapeHtml } from '@/lib/email/payment-confirmation'

export const maxDuration = 60

const MAX_LISTED = 50

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = createAdminClient()
  const { data: rows, error } = await admin
    .from('report_reviews')
    .select('submission_id, rating, review_text, reviewer_name, referral_code, created_at')
    .is('owner_notified_at', null)
    .order('created_at', { ascending: true })
    .limit(MAX_LISTED)
  if (error) {
    console.error('[v0] review digest query failed:', error.message)
    return NextResponse.json({ error: 'query failed' }, { status: 500 })
  }
  if (!rows || rows.length === 0) return NextResponse.json({ sent: false, reviews: 0 })

  const ids = rows.map((r) => r.submission_id as string)
  const { data: subs } = await admin.from('submissions').select('id, email').in('id', ids)
  const emailOf = (id: string) => String(subs?.find((s) => s.id === id)?.email ?? 'unknown')

  const avg = rows.reduce((sum, r) => sum + Number(r.rating), 0) / rows.length
  const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n)
  const list = rows
    .map((r) => {
      const text = (r.review_text as string | null) ?? ''
      return `<li style="margin-bottom:14px"><b>${stars(r.rating as number)}</b> ${escapeHtml(String(r.reviewer_name ?? 'Unknown'))} (${escapeHtml(emailOf(r.submission_id as string))})<br><span style="white-space:pre-wrap">${text ? escapeHtml(text) : '<i>(no written review)</i>'}</span><br><span style="color:#888;font-size:12px">Friend code: ${r.referral_code ?? 'none'} · ${r.submission_id}</span></li>`
    })
    .join('')
  const plain = rows
    .map((r) => `${stars(r.rating as number)} ${r.reviewer_name ?? 'Unknown'} (${emailOf(r.submission_id as string)})\n${(r.review_text as string | null) || '(no written review)'}\nFriend code: ${r.referral_code ?? 'none'} | ${r.submission_id}`)
    .join('\n\n')

  const result = await sendEmail({
    to: process.env.ADMIN_ALERT_EMAIL || 'hello@sajume.com',
    subject: `[Sajume] ${rows.length} new review${rows.length === 1 ? '' : 's'} (avg ${avg.toFixed(1)}★)`,
    html: `<p>${rows.length} new review${rows.length === 1 ? '' : 's'} since the last digest. Average ${avg.toFixed(1)} / 5.</p><ol style="padding-left:18px">${list}</ol><p>Stored in report_reviews. Nothing is public until you set is_public = true.</p>`,
    text: `${rows.length} new review(s) since the last digest. Average ${avg.toFixed(1)} / 5.\n\n${plain}\n\nStored in report_reviews. Nothing is public until you set is_public = true.`,
  })
  // Mark as sent only when the email really went out, so a failed run is retried tomorrow.
  if (result === 'sent') {
    await admin.from('report_reviews').update({ owner_notified_at: new Date().toISOString() }).in('submission_id', ids)
  }
  return NextResponse.json({ sent: result === 'sent', reviews: rows.length })
}
