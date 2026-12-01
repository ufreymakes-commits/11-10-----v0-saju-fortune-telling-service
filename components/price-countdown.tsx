'use client'

import { useEffect, useState } from 'react'

// Price increase after Dec 31, 2026 (end of day, Singapore time). Renders nothing once it has passed.
const DEADLINE_MS = new Date('2026-12-31T23:59:59+08:00').getTime()

const pad = (n: number) => String(n).padStart(2, '0')

export function PriceCountdown({ size = 'sm', className = '' }: { size?: 'sm' | 'lg'; className?: string }) {
  const [now, setNow] = useState<number | null>(null)

  useEffect(() => {
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [])

  if (now === null || now >= DEADLINE_MS) return null

  const total = Math.max(0, Math.floor((DEADLINE_MS - now) / 1000))
  const units = [
    { v: Math.floor(total / 86400), l: 'days' },
    { v: Math.floor((total % 86400) / 3600), l: 'hrs' },
    { v: Math.floor((total % 3600) / 60), l: 'min' },
    { v: total % 60, l: 'sec' },
  ]
  const large = size === 'lg'

  return (
    <div
      className={`rounded-xl bg-gradient-to-r from-[#2a0f4a] via-[#4a1670] to-[#7a1d68] text-center shadow-md ${large ? 'px-4 py-4' : 'px-3 py-2.5'} ${className}`}
      role="timer"
      aria-label="Time left before the price increase"
    >
      <p className={`font-semibold text-white ${large ? 'text-base' : 'text-[13px]'}`}>
        🚨 Price increase confirmed after December 🚨
      </p>
      <div className={`flex items-start justify-center ${large ? 'mt-2 gap-2' : 'mt-1.5 gap-1.5'}`}>
        {units.map((u, i) => (
          <div key={u.l} className="flex items-start gap-1.5">
            <div className="text-center">
              <span className={`block font-bold tabular-nums leading-none text-white ${large ? 'min-w-[2ch] text-4xl' : 'min-w-[2ch] text-2xl'}`}>{pad(u.v)}</span>
              <span className="mt-1 block text-[10px] uppercase tracking-wide text-fuchsia-200/80">{u.l}</span>
            </div>
            {i < units.length - 1 && (
              <span className={`font-bold leading-none text-fuchsia-300/80 ${large ? 'text-3xl' : 'text-xl'}`}>:</span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
