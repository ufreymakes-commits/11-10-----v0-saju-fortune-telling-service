'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { createClient } from '@/lib/supabase/client'
import { RELATIONSHIP_OPTIONS, SITUATION_OPTIONS } from '@/lib/saju/year-snapshot'

type Credits = { code: string | null; earned: number; used: number; balance: number }

// Free Gumiho questions earned when friends complete an order with the reviewer's friend code.
export default function BonusQuestionPage() {
  const params = useParams()
  const router = useRouter()
  const submissionId = params.id as string
  const [credits, setCredits] = useState<Credits | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [question, setQuestion] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [situation, setSituation] = useState('')
  const [relationship, setRelationship] = useState('')
  const [person, setPerson] = useState<{ name: string; birth_date: string; birth_time: string | null; birth_country: string } | null>(null)

  useEffect(() => {
    createClient()
      .from('submissions')
      .select('name, birth_date, birth_time, birth_country')
      .eq('id', submissionId)
      .single()
      .then(({ data }) => {
        if (data) setPerson(data)
      })
  }, [submissionId])

  useEffect(() => {
    fetch(`/api/gumiho/bonus?submissionId=${encodeURIComponent(submissionId)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setCredits)
      .catch(() => setLoadFailed(true))
  }, [submissionId])

  const submit = async () => {
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/gumiho/bonus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ submissionId, question: question.trim(), currentSituation: situation, relationshipStatus: relationship }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        setError(data.error || 'Something went wrong. Please try again.')
        setSubmitting(false)
        return
      }
      router.push(`/ask-gumiho/${submissionId}/answers?questionId=${data.gumihoQuestionId}`)
    } catch {
      setError('Something went wrong. Please try again.')
      setSubmitting(false)
    }
  }

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // the code is still shown on screen
    }
  }

  if (!credits && !loadFailed) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-2xl mx-auto px-4 py-8">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-bold text-gradient mb-2">Your free Gumiho question</h1>
          <p className="text-sm text-muted-foreground">Earned when friends order with your friend code</p>
        </div>

        {loadFailed || !credits ? (
          <p className="text-center text-sm text-destructive">We could not load your questions. Please refresh the page.</p>
        ) : (
          <>
            <div className="bg-card border border-border rounded-xl p-4 mb-6 text-center">
              <p className="text-3xl font-bold text-foreground">{credits.balance}</p>
              <p className="text-sm text-muted-foreground">free question{credits.balance === 1 ? '' : 's'} available</p>
              {credits.code && (
                <p className="mt-2 text-xs text-muted-foreground/80">
                  {credits.earned} friend{credits.earned === 1 ? '' : 's'} ordered with your code · {credits.used} used
                </p>
              )}
            </div>

            {credits.balance > 0 ? (
              <>
                {person && (
                  <div className="bg-card border border-border rounded-xl p-4 mb-4">
                    <p className="text-xs text-muted-foreground mb-2 text-center">Is this your birth info?</p>
                    <div className="text-center">
                      <p className="font-semibold text-foreground">{person.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {person.birth_date}
                        {person.birth_time && `, ${person.birth_time}`}
                        {person.birth_country && `, ${person.birth_country}`}
                      </p>
                    </div>
                  </div>
                )}
                <label className="text-sm text-muted-foreground mb-1 block">Your question</label>
                <Textarea
                  placeholder="The more specific your question, the sharper the Gumiho's answer"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  className="min-h-[100px] resize-none"
                  maxLength={300}
                />
                <p className="text-xs text-muted-foreground mt-1 text-right">{question.length}/300</p>
                <div className="bg-card border border-border rounded-xl p-4 space-y-4 mt-4">
                  <p className="text-xs text-muted-foreground">To make the answer fit your life, tell the Gumiho a little about where you are now.</p>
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
                                selected ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:border-primary/50'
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
                {error && <p className="text-destructive text-sm text-center my-3">{error}</p>}
                <Button
                  onClick={submit}
                  disabled={submitting || !question.trim() || !situation || !relationship}
                  className="w-full h-12 mt-3 bg-primary text-primary-foreground font-semibold"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Asking...
                    </>
                  ) : (
                    'Ask the Gumiho (free)'
                  )}
                </Button>
              </>
            ) : (
              <div className="bg-card border border-border rounded-xl p-5 text-center">
                {credits.code ? (
                  <>
                    <p className="text-sm text-foreground mb-3">
                      Every friend who completes an order with your code earns you 1 free Gumiho question. Your friend gets $5 off.
                    </p>
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-primary/60 px-4 py-3">
                      <span className="select-all font-mono text-lg font-bold tracking-wider text-foreground">{credits.code}</span>
                      <Button size="sm" onClick={() => copy(credits.code!)}>{copied ? 'Copied ✓' : 'Copy'}</Button>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-foreground">
                    Leave a 4-5 star review at the end of your report to get your personal friend code. Every friend who orders with it earns you a free Gumiho question.
                  </p>
                )}
              </div>
            )}
          </>
        )}

        <div className="mt-8 text-center">
          <Link href={`/report/${submissionId}/paid`}>
            <Button variant="outline">Back to my report</Button>
          </Link>
        </div>
      </div>
    </div>
  )
}
