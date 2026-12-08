import { NextRequest, NextResponse, after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { generateReferralCode } from '@/lib/referral'
import { sendEmail } from '@/lib/email/send'
import { CRM_SITE_URL } from '@/lib/email/config'
import { escapeHtml, greetingName } from '@/lib/email/payment-confirmation'

// In-report review popup. One review per paid report. 4-5 stars also unlock a personal friend code
// (friends who enter it at checkout get $5 off; each friend who pays earns the reviewer 1 free Gumiho question, see lib/referral.ts).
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
    code: data.referral_code ?? null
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
        code: existing.referral_code ?? null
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
                subject: 'Your Sajume friend code: $5 off for your friends',
                html: `<p>Hi ${name},</p><p>Thank you so much for your review! <b>Do you have a friend who might need Sajume?</b></p><p>Your personal friend code:</p><p style="font-size:20px;letter-spacing:1px"><b>${code}</b></p><p>Your friend gets <b style="color:#5b36c9">$5 off</b> instantly when they enter it at checkout. And every time a friend completes an order with your code, you earn <b style="color:#5b36c9">1 free Gumiho 1:1 question</b>. We will email you each time.</p><p>Friends enter it under <b>&quot;Have a coupon code?&quot;</b> at checkout, right above &quot;Back to preview&quot;:</p><p><img src="${CRM_SITE_URL}/email/friend-code-where.png" alt="The Have a coupon code? link at checkout" width="239" style="max-width:100%;height:auto;border:1px solid #e3dff2;border-radius:8px"></p><p>Need help? Reply to this email.</p>`,
                text: `Thank you so much for your review! Do you have a friend who might need Sajume?

Your personal friend code: ${code}

Your friend gets $5 off instantly when they enter it at checkout. Every time a friend completes an order with your code, you earn 1 free Gumiho 1:1 question. We will email you each time.

Friends enter it under "Have a coupon code?" at checkout, right above "Back to preview".

Need help? Reply to this email.`,
              })
            } catch {
              // email is a backup only
            }
          })
        }
        return NextResponse.json({ success: true, rating, code })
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
            code: raced.referral_code ?? null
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
