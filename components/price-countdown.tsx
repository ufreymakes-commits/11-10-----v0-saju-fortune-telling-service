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
  const text = [
    Math.floor(total / 86400),
    Math.floor((total % 86400) / 3600),
    Math.floor((total % 3600) / 60),
    total % 60,
  ]
    .map(pad)
    .join(' : ')
  const large = size === 'lg'

  return (
    <div className={`text-center ${className}`} role="timer" aria-label="Time left before the price increase">
      <p className={`font-bold text-red-500 ${large ? 'text-base' : 'text-xs'}`}>
        🚨 Price increase confirmed after December 🚨
      </p>
      <p className={`font-bold tabular-nums leading-tight text-red-500 ${large ? 'mt-1 text-4xl' : 'mt-0.5 text-2xl'}`}>{text}</p>
    </div>
  )
}
