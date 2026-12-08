import { NextRequest, NextResponse, after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { REFERRAL_PERCENT } from '@/lib/payments/prices'
import { generateReferralCode } from '@/lib/referral'
import { sendEmail } from '@/lib/email/send'
import { escapeHtml, greetingName } from '@/lib/email/payment-confirmation'

// In-report review popup. One review per paid report. 4-5 stars also unlock a personal friend code
// (friends who enter it at checkout get 30% off, see lib/referral.ts).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_TEXT = 1500

async function hasPaid(admin: ReturnType<typeof createAdminClient>, submissionId: string) {
  const { data } = await admin
    .from('payments')
    .select('id')
    .eq('submission_id', submissionId)
    .eq('status', 'completed')
    .limit(1)
  return Boolean(data && data.length > 0)
}

// Has this report already been reviewed? (lets the popup stay away on another device)
export async function GET(req: NextRequest) {
  const submissionId = req.nextUrl.searchParams.get('submissionId') ?? ''
  if (!UUID.test(submissionId)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const admin = createAdminClient()
  const { data } = await admin
    .from('report_reviews')
    .select('rating, referral_code')
    .eq('submission_id', submissionId)
    .maybeSingle()
  if (!data) return NextResponse.json({ reviewed: false })
  return NextResponse.json({
    reviewed: true,
    rating: data.rating,
    code: data.referral_code ?? null,
    percent: data.referral_code ? REFERRAL_PERCENT : null,
  })
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}))
    const submissionId = typeof body.submissionId === 'string' ? body.submissionId : ''
    const rating = Number(body.rating)
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, MAX_TEXT) : ''

    if (!UUID.test(submissionId) || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      return NextResponse.json({ error: 'Please choose a star rating.' }, { status: 400 })
    }

    const admin = createAdminClient()
    if (!(await hasPaid(admin, submissionId))) {
      return NextResponse.json({ error: 'Reviews are for completed reports.' }, { status: 403 })
    }

    // Already reviewed: return what they have (never a second code).
    const { data: existing } = await admin
      .from('report_reviews')
      .select('rating, referral_code')
      .eq('submission_id', submissionId)
      .maybeSingle()
    if (existing) {
      return NextResponse.json({
        success: true,
        rating: existing.rating,
        code: existing.referral_code ?? null,
        percent: existing.referral_code ? REFERRAL_PERCENT : null,
      })
    }

    const { data: submission } = await admin.from('submissions').select('name, email').eq('id', submissionId).maybeSingle()
    const reviewerName = String(submission?.name ?? '').trim().slice(0, 80) || null

    // 4-5 stars get a random personal code. Retry on the (very unlikely) clash with an existing code.
    const wantsCode = rating >= 4
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = wantsCode ? generateReferralCode() : null
      const { error } = await admin.from('report_reviews').insert({
        submission_id: submissionId,
        rating,
        review_text: text || null,
        reviewer_name: reviewerName,
        referral_code: code,
      })
      if (!error) {
        // Backup copy of the code by email, so it is not lost if they close the popup. Best effort.
        if (code && submission?.email) {
          const to = String(submission.email)
          const name = escapeHtml(greetingName(String(submission.name ?? '')))
          after(async () => {
            try {
              await sendEmail({
                to,
                subject: 'Your Sajume friend code: 30% off for your friends',
                html: `<p>Hi ${name},</p><p>Thank you for your review! Here is your personal friend code:</p><p style="font-size:20px;letter-spacing:1px"><b>${code}</b></p><p>When a friend enters it at checkout, they instantly get ${REFERRAL_PERCENT}% off the Essential or Package report. Share it anywhere you like.</p><p>Need help? Reply to this email.</p>`,
                text: `Thank you for your review! Your personal friend code: ${code}\n\nWhen a friend enters it at checkout, they instantly get ${REFERRAL_PERCENT}% off the Essential or Package report. Share it anywhere you like.\n\nNeed help? Reply to this email.`,
              })
            } catch {
              // email is a backup only
            }
          })
        }
        return NextResponse.json({ success: true, rating, code, percent: code ? REFERRAL_PERCENT : null })
      }
      if (error.code === '23505') {
        // unique violation: either the code clashed (retry) or a double submit won the race (return theirs)
        const { data: raced } = await admin
          .from('report_reviews')
          .select('rating, referral_code')
          .eq('submission_id', submissionId)
          .maybeSingle()
        if (raced) {
          return NextResponse.json({
            success: true,
            rating: raced.rating,
            code: raced.referral_code ?? null,
            percent: raced.referral_code ? REFERRAL_PERCENT : null,
          })
        }
        continue
      }
      console.error('[v0] review insert failed:', error.code, error.message)
      break
    }
    return NextResponse.json({ error: 'We could not save your review. Please try again.' }, { status: 500 })
  } catch (e) {
    console.error('[v0] review error:', e instanceof Error ? e.message : 'unknown')
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 })
  }
}
