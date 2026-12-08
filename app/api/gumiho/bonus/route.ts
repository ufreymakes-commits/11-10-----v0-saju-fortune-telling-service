import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { BONUS_PREFIX, getBonusCredits } from '@/lib/referral-credits'
import { isRelationship, isSituation } from '@/lib/saju/year-snapshot'

// Free Gumiho questions earned through friend codes (see lib/referral-credits.ts).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_QUESTION_LENGTH = 300
const stripControlChars = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim()

export async function GET(req: NextRequest) {
  const submissionId = req.nextUrl.searchParams.get('submissionId') ?? ''
  if (!UUID.test(submissionId)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const admin = createAdminClient()
  const credits = await getBonusCredits(admin, submissionId)
  return NextResponse.json(credits)
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}))
    const submissionId = typeof body.submissionId === 'string' ? body.submissionId : ''
    const question = typeof body.question === 'string' ? stripControlChars(body.question) : ''
    const { currentSituation, relationshipStatus } = body
    if (!UUID.test(submissionId)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    if (!question) return NextResponse.json({ error: 'Please write your question.' }, { status: 400 })
    if (!isSituation(currentSituation) || !isRelationship(relationshipStatus)) {
      return NextResponse.json({ error: 'Please choose your current situation and relationship status.' }, { status: 400 })
    }
    if (question.length > MAX_QUESTION_LENGTH) {
      return NextResponse.json({ error: `Please keep your question under ${MAX_QUESTION_LENGTH} characters.` }, { status: 400 })
    }

    const admin = createAdminClient()
    // The report must exist (same check as the regular Gumiho flow).
    const { data: paidReport } = await admin
      .from('reports')
      .select('id')
      .eq('submission_id', submissionId)
      .eq('section_key', 'paid_full')
      .limit(1)
    if (!paidReport || paidReport.length === 0) {
      return NextResponse.json({ error: '99 Facts report required' }, { status: 403 })
    }

    const before = await getBonusCredits(admin, submissionId)
    if (before.balance < 1) {
      return NextResponse.json({ error: 'You have no free questions left.', code: 'no_credit' }, { status: 403 })
    }

    // A bonus question is a normal Gumiho row with only question 1 filled (2 and 3 stay empty).
    const { data: row, error: qError } = await admin
      .from('gumiho_questions')
      .insert({
        submission_id: submissionId,
        question_1: question,
        question_2: '',
        question_3: '',
        current_situation: currentSituation,
        relationship_status: relationshipStatus,
      })
      .select('id')
      .single()
    if (qError || !row) {
      console.error('[v0] bonus question insert failed:', qError?.message)
      return NextResponse.json({ error: 'Failed to save your question' }, { status: 500 })
    }
    const questionId = row.id as string
    const { error: pError } = await admin.from('gumiho_payments').insert({
      gumiho_question_id: questionId,
      submission_id: submissionId,
      paypal_order_id: `${BONUS_PREFIX}${questionId}`,
      amount: 0,
      currency: 'USD',
      status: 'completed',
      completed_at: new Date().toISOString(),
    })
    if (pError) {
      await admin.from('gumiho_questions').delete().eq('id', questionId)
      console.error('[v0] bonus payment row insert failed:', pError.message)
      return NextResponse.json({ error: 'Failed to save your question' }, { status: 500 })
    }

    // Two requests at the same moment could both pass the balance check: undo the one that went over.
    const after = await getBonusCredits(admin, submissionId)
    if (after.used > after.earned) {
      await admin.from('gumiho_payments').delete().eq('gumiho_question_id', questionId)
      await admin.from('gumiho_questions').delete().eq('id', questionId)
      return NextResponse.json({ error: 'You have no free questions left.', code: 'no_credit' }, { status: 403 })
    }
    return NextResponse.json({ success: true, gumihoQuestionId: questionId })
  } catch (e) {
    console.error('[v0] bonus question error:', e instanceof Error ? e.message : 'unknown')
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 })
  }
}
