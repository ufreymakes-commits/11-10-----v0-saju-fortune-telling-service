'use client'

import { useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { GumihoLockedModal } from '@/components/gumiho-locked-modal'

// none = has not bought, essential = 99 Facts only, package = 99 Facts + Gumiho 1:1 + 2027 Snapshot.
export type BuyerState = 'none' | 'essential' | 'package'

const PAID_ONLY_TITLE = 'Only for paid customers 🔒'

/** Bottom of the free result page: Gumiho 1:1, then the 2027 Snapshot, shown according to what the visitor bought. */
export function FreePageProducts({ submissionId, buyer, onBuy }: { submissionId: string; buyer: BuyerState; onBuy: () => void }) {
  const [lockedFor, setLockedFor] = useState<'gumiho' | '2027' | null>(null)
  const askHref = `/ask-gumiho/${submissionId}`
  const paidBtn = 'shrink-0 text-center py-2 px-4 rounded-lg text-xs font-semibold bg-fuchsia-500 hover:bg-fuchsia-400 text-white border border-fuchsia-400 transition-all'

  return (
    <>
      {/* Ask the Gumiho 1:1 */}
      <div className="mt-6">
        <div className="bg-gradient-to-br from-fuchsia-900/40 to-purple-900/40 border border-fuchsia-500/30 rounded-xl p-5">
          <h4 className="text-sm font-semibold text-white mb-3">Ask the Gumiho 1:1</h4>
          <div className="relative w-full mb-3 rounded-lg overflow-hidden bg-[#1a1a2e]" style={{ aspectRatio: '796/531' }}>
            <Image src="/images/ask-gumiho.png" alt="Ask the Gumiho 1:1" fill className="object-cover" />
          </div>
          <p className="text-xs text-white/60 mb-3">Your 3 Burning Questions Answered - Personalized guidance from the nine-tailed fox based on your complete Saju profile.</p>
          <div className="flex items-end justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-fuchsia-300">{buyer === 'package' ? 'Includes your 2027 Snapshot' : '99 Facts customers only'}</span>
              {buyer === 'package' ? (
                <span className="text-sm font-bold text-white">Already paid ✓</span>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-white/40 line-through">$19.99</span>
                  <span className="text-sm font-bold text-white">$9.99</span>
                </div>
              )}
            </div>
            {buyer === 'none' ? (
              <button onClick={() => setLockedFor('gumiho')} className={paidBtn}>Ask Now (3 mins)</button>
            ) : (
              <Link href={askHref} className={paidBtn}>{buyer === 'package' ? 'Already paid · Ask now' : 'Ask Now (3 mins)'}</Link>
            )}
          </div>
        </div>
      </div>

      {/* 2027 Snapshot (not shown to Essential buyers) */}
      {buyer !== 'essential' && (
        <div className="mt-4">
          <div className="bg-gradient-to-br from-blue-900/40 to-purple-900/40 border border-blue-500/30 rounded-xl p-5">
            <h4 className="text-sm font-semibold text-white mb-3">My 2027 Snapshot</h4>
            <div className="relative w-full mb-3 rounded-lg overflow-hidden bg-[#1a1a2e]" style={{ aspectRatio: '796/531' }}>
              <Image src="/images/snapshot-2027.webp" alt="2027 Snapshot: Theme, Career, Relationship" fill sizes="(min-width: 768px) 384px, 100vw" className="object-cover" />
            </div>
            <p className="text-xs text-white/60 mb-3">Where your year ahead is heading, read by the Gumiho. You get it together with your 1:1 questions.</p>
            <div className="flex items-end justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <span className="text-xs text-blue-300">99 Facts customers only</span>
                {buyer === 'package' ? (
                  <span className="text-sm font-bold text-white">Already paid ✓</span>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-white/40 line-through">$19.99</span>
                    <span className="text-sm font-bold text-white">$9.99</span>
                  </div>
                )}
              </div>
              {buyer === 'package' ? (
                <Link href={askHref} className="shrink-0 text-center py-2 px-4 rounded-lg text-xs font-semibold bg-blue-500 hover:bg-blue-400 text-white border border-blue-400 transition-all">
                  Already paid · Open
                </Link>
              ) : (
                <button onClick={() => setLockedFor('2027')} className="shrink-0 text-center py-2 px-4 rounded-lg text-xs font-semibold bg-blue-500 hover:bg-blue-400 text-white border border-blue-400 transition-all">
                  Check My 2027
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Saju Compatibility (Essential buyers, next to the Gumiho 1:1) */}
      {buyer === 'essential' && (
        <div className="mt-4 bg-gradient-to-br from-pink-900/40 to-rose-900/40 border border-pink-500/30 rounded-xl p-5">
          <h4 className="text-sm font-semibold text-white mb-1">Saju Compatibility</h4>
          <p className="text-xs text-white/60 mb-3">Deep dive into your relationship dynamics and love compatibility.</p>
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs text-pink-300">Compare two birth charts</span>
            <span className="text-sm font-bold text-white">$19.99</span>
          </div>
          <a href="/compatibility" className="w-full py-2 text-xs font-semibold rounded-lg bg-pink-500/20 hover:bg-pink-500/30 text-pink-200 border border-pink-500/30 transition-colors text-center block">
            Shop Now (3 mins)
          </a>
        </div>
      )}

      <GumihoLockedModal
        open={lockedFor === 'gumiho'}
        onClose={() => setLockedFor(null)}
        ctaLabel="Unlock my 99 Facts"
        onCta={() => { setLockedFor(null); onBuy() }}
      />
      <GumihoLockedModal
        open={lockedFor === '2027'}
        onClose={() => setLockedFor(null)}
        title={PAID_ONLY_TITLE}
        body="The 2027 Snapshot comes with the Shook & Clear Package. Get the package and it opens together with your 1:1 Gumiho questions."
        ctaLabel="See the packages"
        onCta={() => { setLockedFor(null); onBuy() }}
      />
    </>
  )
}
