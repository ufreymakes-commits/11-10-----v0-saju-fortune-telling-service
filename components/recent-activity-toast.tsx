'use client'

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'

type Item = { name: string; at: string }

const SHOW_MS = 5000
const GAP_MS = 3000
const MIN_ITEMS = 1

function ago(iso: string): string {
  const mins = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours >= 24) return 'yesterday'
  return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
}

// Small translucent toast, bottom-left: real recent free-report requests (masked first name + time).
export function RecentActivityToast() {
  const [items, setItems] = useState<Item[]>([])
  const [index, setIndex] = useState(0)
  const [visible, setVisible] = useState(false)
  const [closed, setClosed] = useState(false)

  useEffect(() => {
    try {
      if (sessionStorage.getItem('recent-toast-closed') === '1') {
        setClosed(true)
        return
      }
    } catch {}
    let cancelled = false
    fetch('/api/stats/recent-activity')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && Array.isArray(d?.items) && d.items.length >= MIN_ITEMS) setItems(d.items)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (closed || items.length < MIN_ITEMS) return
    let t1: ReturnType<typeof setTimeout>
    let t2: ReturnType<typeof setTimeout>
    const cycle = (i: number) => {
      setIndex(i % items.length)
      setVisible(true)
      t1 = setTimeout(() => setVisible(false), SHOW_MS)
      t2 = setTimeout(() => cycle(i + 1), SHOW_MS + GAP_MS)
    }
    const start = setTimeout(() => cycle(0), 3000)
    return () => {
      clearTimeout(start)
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [items, closed])

  if (closed || items.length < MIN_ITEMS) return null
  const item = items[index]

  return (
    <div
      aria-live="polite"
      className={`pointer-events-none fixed bottom-4 left-3 z-40 transition-all duration-500 ${visible ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'}`}
    >
      <div className="pointer-events-auto flex max-w-[250px] items-start md:max-w-[380px] gap-2 rounded-xl border border-[#c9b8ff]/50 bg-[#efe8ff]/50 px-3 py-2 text-[#2a2250] shadow-lg backdrop-blur-md">
        <span className="text-base leading-none" aria-hidden>🦊</span>
        <div className="min-w-0 text-[12px] leading-snug">
          <p className="font-medium text-[#2a2250] md:whitespace-nowrap">
            <b>{item.name}</b> just received their report!
          </p>
          <p className="mt-0.5 text-[10.5px] text-[#2a2250]/80 md:text-[11.5px]">{ago(item.at)}</p>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={() => {
            setClosed(true)
            try {
              sessionStorage.setItem('recent-toast-closed', '1')
            } catch {}
          }}
          className="-mr-1 -mt-0.5 rounded p-0.5 text-[#8a82b3] hover:text-[#2a2250]"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  )
}
