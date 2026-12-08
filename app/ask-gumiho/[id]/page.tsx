'use client'

import { useState, useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Loader2 } from 'lucide-react'
import Link from 'next/link'
import { RELATIONSHIP_OPTIONS, SITUATION_OPTIONS } from '@/lib/saju/year-snapshot'

export default function AskGumihoPage() {
  const params = useParams()
  const router = useRouter()
  const submissionId = params.id as string

  const [submission, setSubmission] = useState<{
    name: string
    birth_date: string
    birth_time: string | null
    birth_country: string
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasBundle, setHasBundle] = useState(false)
  const [refunded, setRefunded] = useState(false)

  const [question1, setQuestion1] = useState('')
  const [question2, setQuestion2] = useState('')
  const [question3, setQuestion3] = useState('')
  const [situation, setSituation] = useState('')
  const [relationship, setRelationship] = useState('')
  // Everyone picks their situation and relationship status: the answers use them (and the 2027 Snapshot for add-on buyers).
  const profileMissing = !situation || !relationship

  useEffect(() => {
    async function fetchData() {
      const supabase = createClient()

      // Verify submission exists
      const { data: sub, error: subError } = await supabase
        .from('submissions')
        .select('name, birth_date, birth_time, birth_country')
        .eq('id', submissionId)
        .single()

      if (subError || !sub) {
        setError('Submission not found')
        setLoading(false)
        return
      }

      // Verify paid report exists
      const { data: paidReport } = await supabase
        .from('reports')
        .select('id')
        .eq('submission_id', submissionId)
        .eq('section_key', 'paid_full')
        .single()

      if (!paidReport) {
        setError('99 Facts report required to use this feature')
        setLoading(false)
        return
      }

      try {
        const ent = await fetch(`/api/gumiho/entitlement?submissionId=${encodeURIComponent(submissionId)}`)
        if (ent.ok) {
          const entData = await ent.json()
          setHasBundle(Boolean(entData.gumihoQuestionId))
          setRefunded(Boolean(entData.refunded))
        }
      } catch {
        // No entitlement info: fall back to the regular paid flow.
      }

      setSubmission(sub)
      setLoading(false)
    }

    fetchData()
  }, [submissionId])

  const handleSubmit = async () => {
    if (!question1.trim() || !question2.trim() || !question3.trim()) {
      setError('Please fill in all 3 questions')
      return
    }
    if (profileMissing) {
      setError('Please choose your current situation and relationship status')
      return
    }

    setSubmitting(true)
    setError(null)

    try {
      const res = await fetch('/api/gumiho/submit-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionId,
          question1: question1.trim(),
          question2: question2.trim(),
          question3: question3.trim(),
          currentSituation: situation,
          relationshipStatus: relationship,
        })
      })

      const data = await res.json()

      if (!res.ok) {
        setError(data.error || 'Failed to submit questions')
        setSubmitting(false)
        return
      }

      if (data.bundled) {
        router.push(`/ask-gumiho/${submissionId}/success?questionId=${data.gumihoQuestionId}&bundle=true`)
        return
      }

      // Redirect directly to checkout
      router.push(`/ask-gumiho/${submissionId}/checkout?questionId=${data.gumihoQuestionId}`)
    } catch {
      setError('Something went wrong. Please try again.')
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )
  }

  if (error && !submission) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
        <p className="text-destructive mb-4">{error}</p>
        <Link href="/">
          <Button>Go Home</Button>
        </Link>
      </div>
    )
  }

  if (refunded) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
        <div className="max-w-md w-full bg-card border border-border rounded-xl p-6 text-center" role="status">
          <h1 className="text-xl font-bold text-foreground mb-2">Gumiho add-on refunded</h1>
          <p className="text-sm text-muted-foreground mb-5 leading-relaxed">
            The Ask the Gumiho 1:1 add-on on this order was refunded, so new questions can no longer be submitted. Any answers that were already generated stay available to you.
          </p>
          <Link href={`/report/${submissionId}/paid`}>
            <Button className="w-full">Back to my report</Button>
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-2xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="text-center mb-6">
          <h1 className="text-2xl font-bold text-gradient mb-2">Ask the Gumiho 1:1</h1>
          <p className="text-sm text-muted-foreground">
            {hasBundle ? 'Your 3 questions + your 2027 Snapshot' : 'Your 3 Burning Questions Answered'}
          </p>
        </div>

        {/* Video Banner */}
        <div className="relative w-full mb-6 rounded-xl overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-b from-background via-transparent to-background z-10 pointer-events-none" />
          <video
            src="https://cdn.shopify.com/videos/c/o/v/cd26f1b3e2c64063ad1ae953bb6e5b2b.mp4"
            autoPlay
            loop
            muted
            playsInline
            className="w-full"
          />
        </div>

        {/* Verify Info Card */}
        <div className="bg-card border border-border rounded-xl p-4 mb-6">
          <p className="text-xs text-muted-foreground mb-2 text-center">Is this your birth info?</p>
          <div className="text-center">
            <p className="font-semibold text-foreground">{submission?.name}</p>
            <p className="text-sm text-muted-foreground">
              {submission?.birth_date}
              {submission?.birth_time && `, ${submission.birth_time}`}
              {submission?.birth_country && `, ${submission.birth_country}`}
            </p>
          </div>
        </div>

        {/* Questions Section */}
        <div className="space-y-4 mb-6">
          <div className="text-center">
            <h2 className="text-lg font-semibold text-foreground">
              Ask the Gumiho 3 Questions
            </h2>
            <p className="text-xs text-muted-foreground/70 mt-1">The more specific your question, the sharper the Gumiho&apos;s answer</p>
          </div>

          <div className="space-y-4">
            <div>
              <label className="text-sm text-muted-foreground mb-1 block">Question 1</label>
              <Textarea
                placeholder="What would you like to know about your destiny?"
                value={question1}
                onChange={(e) => setQuestion1(e.target.value)}
                className="min-h-[80px] resize-none"
                maxLength={500}
              />
              <p className="text-xs text-muted-foreground mt-1 text-right">{question1.length}/500</p>
            </div>

            <div>
              <label className="text-sm text-muted-foreground mb-1 block">Question 2</label>
              <Textarea
                placeholder="Ask about career, relationships, or life path..."
                value={question2}
                onChange={(e) => setQuestion2(e.target.value)}
                className="min-h-[80px] resize-none"
                maxLength={500}
              />
              <p className="text-xs text-muted-foreground mt-1 text-right">{question2.length}/500</p>
            </div>

            <div>
              <label className="text-sm text-muted-foreground mb-1 block">Question 3</label>
              <Textarea
                placeholder="What guidance do you seek from the nine-tailed fox?"
                value={question3}
                onChange={(e) => setQuestion3(e.target.value)}
                className="min-h-[80px] resize-none"
                maxLength={500}
              />
              <p className="text-xs text-muted-foreground mt-1 text-right">{question3.length}/500</p>
            </div>

            {(
              <div className="bg-card border border-border rounded-xl p-4 space-y-4">
                <p className="text-xs text-muted-foreground">
                  {hasBundle
                    ? 'For your answers and your 2027 Snapshot, tell the Gumiho a little about where you are now.'
                    : 'To make the answers fit your life, tell the Gumiho a little about where you are now.'}
                </p>
                {[
                  { label: 'Your current situation', options: SITUATION_OPTIONS, value: situation, set: setSituation },
                  { label: 'Relationship status', options: RELATIONSHIP_OPTIONS, value: relationship, set: setRelationship },
                ].map((group) => (
                  <div key={group.label} role="radiogroup" aria-label={group.label}>
                    <p className="text-sm text-muted-foreground mb-2">{group.label}</p>
                    <div className="flex flex-wrap gap-2">
                      {group.options.map((opt) => {
                        const selected = group.value === opt
                        return (
                          <button
                            key={opt}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => group.set(opt)}
                            className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${
                              selected
                                ? 'border-primary bg-primary/10 text-foreground'
                                : 'border-border text-muted-foreground hover:border-primary/50'
                            }`}
                          >
                            {opt}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {error && (
          <p className="text-destructive text-sm text-center mb-4">{error}</p>
        )}

        {/* Submit Button */}
        <Button
          onClick={handleSubmit}
          disabled={submitting || !question1.trim() || !question2.trim() || !question3.trim() || profileMissing}
          className="w-full h-12 bg-primary text-primary-foreground font-semibold"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Submitting...
            </>
          ) : (
            hasBundle ? 'Ask the Gumiho' : 'Ask the Gumiho - $9.99'
          )}
        </Button>

        <p className="text-xs text-muted-foreground text-center mt-3">
          {hasBundle
            ? 'Already paid. Your answers and your 2027 Snapshot will appear on the next page.'
            : 'You\u2019ll be redirected to PayPal to complete your purchase'}
        </p>
      </div>
    </div>
  )
}
