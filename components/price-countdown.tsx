'use client'

import { useEffect, useState } from 'react'

// Price increase after Dec 31, 2026 (end of day, Singapore time). Renders nothing once it has passed.
const DEADLINE_MS = new Date('2026-12-31T23:59:59+08:00').getTime()

function parts(remainingMs: number) {
  const total = Math.max(0, Math.floor(remainingMs / 1000))
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

export function PriceCountdown({ size = 'sm', className = '' }: { size?: 'sm' | 'lg'; className?: string }) {
  const [now, setNow] = useState<number | null>(null)

  useEffect(() => {
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  if (now === null || now >= DEADLINE_MS) return null

  const t = parts(DEADLINE_MS - now)
  const units = [
    { v: t.days, l: 'days' },
    { v: t.hours, l: 'hrs' },
    { v: t.minutes, l: 'min' },
    { v: t.seconds, l: 'sec' },
  ]
  const large = size === 'lg'

  return (
    <div
      className={`rounded-xl border border-white/10 bg-white/5 text-center ${large ? 'px-4 py-4' : 'px-3 py-2'} ${className}`}
      role="timer"
      aria-label="Time left before the price increase"
    >
      {large ? (
        <>
          <p className="text-base font-semibold text-white/90">Price increase confirmed after December</p>
          <p className="mb-3 mt-0.5 text-xs text-white/60">Lock in today&apos;s price before Dec 31</p>
        </>
      ) : (
        <p className="mb-1.5 text-[11px] text-white/60">Price goes up after Dec 31</p>
      )}
      <div className={`flex justify-center ${large ? 'gap-2' : 'gap-1.5'}`}>
        {units.map((u) => (
          <div
            key={u.l}
            className={`rounded-lg border border-white/10 bg-black/30 ${large ? 'min-w-14 px-2.5 py-2' : 'min-w-9 px-1.5 py-1'}`}
          >
            <span className={`block font-semibold tabular-nums text-white ${large ? 'text-2xl' : 'text-sm'}`}>{pad(u.v)}</span>
            <span className="block text-[10px] text-white/50">{u.l}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
