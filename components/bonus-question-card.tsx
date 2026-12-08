'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

// Paid report: shows reviewers (who have a friend code) how many free Gumiho questions they have earned.
export function BonusQuestionCard({ submissionId }: { submissionId: string }) {
  const [c, setC] = useState<{ code: string | null; earned: number; balance: number } | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/gumiho/bonus?submissionId=${encodeURIComponent(submissionId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d) setC(d)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [submissionId])

  if (!c || !c.code) return null
  return (
    <Link href={`/ask-gumiho/${submissionId}/bonus`} className="mt-8 block">
      <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/10 p-4 transition-colors hover:border-primary/70">
        <div>
          <p className="text-sm font-semibold text-white">🦊 Your free Gumiho questions: {c.balance}</p>
          <p className="mt-0.5 text-[12px] text-white/70">
            {c.balance > 0
              ? 'Tap to ask the Gumiho now'
              : `Friends who order with your code ${c.earned > 0 ? 'keep earning you more' : 'earn you free questions'}`}
          </p>
        </div>
        <span className="flex-none text-sm font-semibold text-[#e6dfff]">{c.balance > 0 ? 'Ask →' : 'View →'}</span>
      </div>
    </Link>
  )
}
