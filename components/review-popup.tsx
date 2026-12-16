'use client'

import { useEffect, useRef, useState } from 'react'
import { StarIcon } from 'lucide-react'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

// Paid report: when the reader scrolls to the end of the report itself (before the offers), ask how the report was.
// 4-5 stars also earn a personal friend code (friends get $5 off; each paying friend earns the reviewer a free Gumiho question).
const SCROLL_TRIGGER = 0.85
const LABELS = ['', 'Not good', 'Could be better', 'It was okay', 'Really good', 'Loved it!']

type Result = { rating: number; code: string | null }

export function ReviewPopup({ submissionId, endElementId, name }: { submissionId: string; endElementId?: string; name?: string }) {
  const seenKey = `review-popup-seen:${submissionId}`
  const [armed, setArmed] = useState(false)
  const [open, setOpen] = useState(false)
  const [rating, setRating] = useState(0)
  const [hover, setHover] = useState(0)
  const [text, setText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [copied, setCopied] = useState(false)
  const shownRef = useRef(false)

  // Only readers who have not reviewed yet (on any device) and have not seen the popup on this device.
  useEffect(() => {
    let cancelled = false
    try {
      if (localStorage.getItem(seenKey)) return
    } catch {
      // Storage blocked: fall back to once per page load.
    }
    fetch(`/api/reviews?submissionId=${encodeURIComponent(submissionId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && d.reviewed === false) setArmed(true)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [seenKey, submissionId])

  useEffect(() => {
    if (!armed) return
    // The report sections start collapsed, so the page can be short. Wait a few seconds on the page
    // so the popup never covers a report that has barely been opened.
    const mountedAt = Date.now()
    const MIN_DWELL_MS = 15000
    let dwellTimer: ReturnType<typeof setTimeout> | undefined
    const check = () => {
      if (shownRef.current) return
      const remaining = MIN_DWELL_MS - (Date.now() - mountedAt)
      if (remaining > 0) {
        // Not eligible yet: look again when the wait is over.
        clearTimeout(dwellTimer)
        dwellTimer = setTimeout(check, remaining)
        return
      }
      const endEl = endElementId ? document.getElementById(endElementId) : null
      if (endEl) {
        // Wait until the reader has scrolled to (almost) the end of this element.
        if (endEl.getBoundingClientRect().bottom > window.innerHeight + 80) return
      } else {
        const scrollable = document.documentElement.scrollHeight - window.innerHeight
        if (scrollable <= 0) return
        if (window.scrollY / scrollable < SCROLL_TRIGGER) return
      }
      shownRef.current = true
      try {
        localStorage.setItem(seenKey, '1')
      } catch {
        // shownRef still keeps it to one showing per page load
      }
      setOpen(true)
      window.removeEventListener('scroll', check)
    }
    window.addEventListener('scroll', check, { passive: true })
    return () => {
      clearTimeout(dwellTimer)
      window.removeEventListener('scroll', check)
    }
  }, [armed, seenKey, endElementId])

  const submit = async () => {
    if (rating < 1) {
      setError('Please tap a star first.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ submissionId, rating, text }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data?.error || 'Something went wrong. Please try again.')
      setResult({ rating: data.rating, code: data.code ?? null })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // clipboard blocked: the code is still shown on screen
    }
  }

  if (!armed) return null
  const shown = hover || rating

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        className="max-w-[calc(100%-2rem)] gap-0 overflow-visible rounded-3xl border border-[#d9ccff] bg-[#fbf9ff] p-0 shadow-2xl sm:max-w-md"
      >
        {!result ? (
          <div className="px-6 pb-5 pt-8">
            <DialogTitle className="text-center text-xl font-bold text-[#2a2250]">{name?.trim() ? `${name.trim()}, How was your report?` : 'How was your report?'}</DialogTitle>
            <DialogDescription className="mt-1 text-center text-[13px] text-[#6b5fa8]">
              Tap the stars, then tell us what you think.
            </DialogDescription>

            <div role="radiogroup" aria-label="Your rating" className="mt-5 flex justify-center gap-1.5" onMouseLeave={() => setHover(0)}>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rating === n}
                  aria-label={`${n} star${n > 1 ? 's' : ''}`}
                  onMouseEnter={() => setHover(n)}
                  onClick={() => {
                    setRating(n)
                    setError(null)
                  }}
                  className="rounded-md p-1 transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-[#5b36c9]"
                >
                  <StarIcon
                    className={`h-9 w-9 ${n <= shown ? 'fill-[#f5b301] text-[#f5b301]' : 'fill-transparent text-[#c9bfee]'}`}
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
            <p className="mt-1 h-5 text-center text-[13px] font-semibold text-[#5b36c9]" aria-live="polite">
              {LABELS[shown]}
            </p>

            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={1500}
              rows={4}
              placeholder="What stood out? What felt accurate?"
              className="mt-3 w-full resize-none rounded-xl border border-[#d9ccff] bg-white p-3 text-[14px] text-[#2a2250] placeholder:text-[#a79fcc] focus:border-[#5b36c9] focus:outline-none"
            />
            {error && <p className="mt-2 text-center text-[13px] text-[#c0392b]" role="alert">{error}</p>}

            <button
              type="button"
              onClick={submit}
              disabled={submitting}
              className="mt-4 w-full rounded-xl bg-[#5b36c9] py-3 text-[15px] font-bold text-white transition-colors hover:bg-[#4a2bb0] disabled:opacity-60"
            >
              {submitting ? 'Sending...' : 'Submit review'}
            </button>
            <p className="mt-3 text-center text-[11px] leading-snug text-[#8a82b3]">
              Reviews you submit may be shown publicly on our website.
            </p>
          </div>
        ) : (
          <div className="px-6 pb-6 pt-8 text-center">
            <DialogTitle className="text-xl font-bold text-[#2a2250]">{result.code ? 'Thank you for the great review! 💜' : 'Thank you for your feedback 💜'}</DialogTitle>
            {result.code ? (
              <>
                <DialogDescription className="mt-2 text-[14px] leading-relaxed text-[#4a4375]">
                  <b>Do you have a friend who might need Sajume?</b>
                  <br />
                  Share your personal code:
                </DialogDescription>
                <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border-2 border-dashed border-[#b9a6ff] bg-white px-4 py-3">
                  <span className="select-all font-mono text-[18px] font-bold tracking-wider text-[#2a2250]">{result.code}</span>
                  <button
                    type="button"
                    onClick={() => copy(result.code!)}
                    className="rounded-lg bg-[#5b36c9] px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-[#4a2bb0]"
                  >
                    {copied ? 'Copied ✓' : 'Copy'}
                  </button>
                </div>
                <p className="mt-4 text-[14px] leading-relaxed text-[#2a2250]">
                  Your friend gets <b className="text-[#5b36c9]">$5 off instantly</b> with this code.
                  <br />
                  Every time a friend completes an order,
                  <br />
                  you earn <b className="text-[#5b36c9]">1 free Gumiho 1:1 question</b>. 🦊
                </p>
                <ul className="mt-3 space-y-1 text-left text-[12px] leading-snug text-[#8a82b3]">
                  <li className="flex gap-1.5">
                    <span aria-hidden>·</span>
                    <span>Friends enter it under &quot;Have a coupon code?&quot; at checkout.</span>
                  </li>
                  <li className="flex gap-1.5">
                    <span aria-hidden>·</span>
                    <span>We also emailed this code to you.</span>
                  </li>
                  <li className="flex gap-1.5">
                    <span aria-hidden>·</span>
                    <span>
                      Every time a friend uses your code,
                      <br />
                      we&apos;ll email you so you can use your free question right away!
                    </span>
                  </li>
                </ul>
              </>
            ) : (
              <DialogDescription className="mt-2 text-[14px] leading-relaxed text-[#4a4375]">
                Thank you for your honest feedback. We read every review and use it to make Sajume better.
              </DialogDescription>
            )}
            <DialogClose className="mt-5 w-full rounded-xl border border-[#d9ccff] bg-white py-2.5 text-[14px] font-semibold text-[#5b36c9] hover:bg-[#f4efff]">
              Close
            </DialogClose>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
