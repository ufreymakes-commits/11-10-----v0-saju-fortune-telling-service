'use client'

import { useState, useEffect } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { LinkIcon, CheckIcon, ChevronDownIcon, DownloadIcon, SparklesIcon } from 'lucide-react'
import type { Submission, SajuData } from '@/lib/types'
import type { OrbInfo } from '@/lib/saju/orb'
import { TAILS } from '@/lib/saju/tails'

// Section theme line colour: each tail's own colour, except the White and Black tails,
// which are too close to the card background to read, so they use silver / grey.
const THEME_TEXT_COLOR: Record<number, string> = { 8: '#cbd5e1', 9: '#9ca3af' }
import { OrbCard, ORB_CARD_ID, ORB_IMAGES } from '@/components/orb-card'
import { DayMasterTarotCard, DAY_MASTER_CARD_ID } from '@/components/day-master-tarot-card'
import { ElementsTarotCard, ELEMENTS_CARD_ID } from '@/components/elements-tarot-card'
import { CardCarousel, type CarouselItem } from '@/components/card-carousel'
import { DAY_MASTER_QUOTE } from '@/lib/day-master-quotes'
import { romanizeName } from '@/lib/romanize-name'
import { TailIcon, TAIL_IMAGES } from '@/components/tail-icon'
import { cdnImage } from '@/lib/cdn-image'
import { ClosingLetter } from '@/components/closing-letter'
import { BraceletCoupon } from '@/components/bracelet-coupon'
import { luckyElementOf } from '@/lib/saju/lucky-element'
import { getDayMasterCharacter } from '@/lib/day-master-characters'
import { track } from '@/hooks/use-track'
import { useScreenshotDetect } from '@/hooks/use-screenshot-detect'
import { CompatBuyerOfferCard, type BuyerOfferInfo } from '@/components/compat-buyer-offer'
import { ReviewLinkButton } from '@/components/review-link-button'
import { ReviewPopup } from '@/components/review-popup'
import { BonusQuestionCard } from '@/components/bonus-question-card'
import { AmbassadorApplyButton } from '@/components/ambassador-apply-button'

interface PaidReportContentProps {
  submission: Submission
  paidReport: any
  hasGumihoBundle?: boolean
  gumihoRefunded?: boolean
  gumihoAnsweredQuestionId?: string | null
  buyerOffer?: BuyerOfferInfo | null
  /** Ultimate package buyer: gets the bracelet coupon popup near the end of the report. */
  isDeluxe?: boolean
}

const HANJA_TO_KOREAN_STEM: Record<string, string> = {
  '甲': '갑', '乙': '을', '丙': '병', '丁': '정', '戊': '무',
  '己': '기', '庚': '경', '辛': '신', '壬': '임', '癸': '계',
}
const KOREAN_TO_HANJA_STEM: Record<string, string> = {
  '갑': '甲', '을': '乙', '병': '丙', '정': '丁', '무': '戊',
  '기': '己', '경': '庚', '신': '辛', '임': '壬', '계': '癸',
}

export function PaidReportContent({ submission, paidReport: initialPaidReport, hasGumihoBundle = false, gumihoRefunded = false, gumihoAnsweredQuestionId = null, buyerOffer: initialBuyerOffer = null, isDeluxe = false }: PaidReportContentProps) {
  const [buyerOffer, setBuyerOffer] = useState<BuyerOfferInfo | null>(initialBuyerOffer)
  const [copied, setCopied] = useState(false)
  const [openSections, setOpenSections] = useState<Record<number, boolean>>({})
  const [paidReport, setPaidReport] = useState<any>(initialPaidReport)
  const [closingLetter, setClosingLetter] = useState<string>(initialPaidReport?.hidden_cards?.closingLetter || '')
  const [orb, setOrb] = useState<OrbInfo | null>(initialPaidReport?.hidden_cards?.orb || null)
  const [permissions, setPermissions] = useState<string[]>(initialPaidReport?.hidden_cards?.permissions || [])
  const [isGenerating, setIsGenerating] = useState(!initialPaidReport)
  const [generateError, setGenerateError] = useState<string | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  useScreenshotDetect('/paid-report')

  const submissionId = (submission as any).id as string
  const sections: any[] = paidReport?.facts && Array.isArray(paidReport.facts) ? paidReport.facts : []

  // Auto-generate paid report if not yet available, or on retry
  useEffect(() => {
    if (initialPaidReport && retryCount === 0) return
    if (!isGenerating) return
    async function generate() {
      setGenerateError(null)
      try {
        const res = await fetch('/api/generate-paid-report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ submissionId }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          throw new Error(err.error || `HTTP ${res.status}`)
        }
        const data = await res.json()
        setPaidReport({
          facts: data.facts,
          hidden_cards: { closingLetter: data.closingLetter, permissions: data.permissions, orb: data.orb },
        })
        setClosingLetter(data.closingLetter || '')
        setPermissions(Array.isArray(data.permissions) ? data.permissions : [])
        setOrb(data.orb || null)

        // First successful open of a freshly generated report: start the buyer offer clock (idempotent server-side).
        try {
          const offerRes = await fetch('/api/offers/compat-buyer', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reportId: submissionId }),
          })
          if (offerRes.ok) {
            const offer = await offerRes.json()
            if (offer.eligible && offer.expiresAt) setBuyerOffer({ expiresAt: offer.expiresAt, priceUsd: offer.priceUsd })
          }
        } catch {
          // The offer is optional; never block the report.
        }
      } catch (e: any) {
        setGenerateError(e.message || 'Failed to generate report')
      } finally {
        setIsGenerating(false)
      }
    }
    generate()
  }, [submissionId, retryCount, isGenerating, initialPaidReport])
  const sajuData = (submission.saju_data || {}) as SajuData

  const rawStem = sajuData?.dayPillar?.stem || '갑'
  const dayMasterKorean = HANJA_TO_KOREAN_STEM[rawStem] || rawStem
  const dayMasterHanja = KOREAN_TO_HANJA_STEM[dayMasterKorean] || rawStem
  const character = getDayMasterCharacter(dayMasterKorean)
  const quote = DAY_MASTER_QUOTE[dayMasterKorean] || ''
  const displayName = romanizeName(submission.name || '') || 'Friend'
  const firstName = displayName.split(' ')[0]

  const orbImageUrl = orb ? ORB_IMAGES[orb.imageKey] : undefined
  const characterImageUrl = character?.imagePath ? cdnImage(character.imagePath, 480) : undefined

  // 꼬리 아이콘 9장과 캐릭터 이미지는 섹션을 열기 전에 미리 받아 둔다.
  useEffect(() => {
    const urls = [...Object.values(TAIL_IMAGES), ...(characterImageUrl ? [characterImageUrl] : [])]
    urls.forEach((url) => {
      const img = new window.Image()
      img.src = url
    })
  }, [characterImageUrl])

  // 오브 이미지는 <img crossOrigin="anonymous">로 쓰이므로 같은 방식으로 미리 받아야 캐시를 재사용한다.
  useEffect(() => {
    if (!orbImageUrl) return
    const img = new window.Image()
    img.crossOrigin = 'anonymous'
    img.src = orbImageUrl
  }, [orbImageUrl])

  const carouselItems: CarouselItem[] = [
    ...(!isGenerating && orb
      ? [{
          id: ORB_CARD_ID,
          slug: 'orb',
          label: 'Your Orb',
          shareText: `My Sajume Orb: ${orb.name}`,
          node: <OrbCard orb={orb} displayName={displayName} />,
        }]
      : []),
    {
      id: DAY_MASTER_CARD_ID,
      slug: 'day-master',
      label: 'Your Day Master',
      shareText: `My Sajume Day Master: ${character?.themeTitle ?? dayMasterHanja}`,
      node: <DayMasterTarotCard dayMasterKorean={dayMasterKorean} displayName={displayName} quote={quote} />,
    },
    {
      id: ELEMENTS_CARD_ID,
      slug: 'five-elements',
      label: 'Your Five Elements',
      shareText: 'My Sajume Five Elements',
      node: (
        <ElementsTarotCard
          counts={(sajuData.elementCountBasic || {}) as Record<string, number>}
          luckyElement={String((sajuData as any)?.yongsin || (sajuData as any)?.luckyElement || 'Water')}
          displayName={displayName}
        />
      ),
    },
  ]

  useEffect(() => {
    track('view_paid_report', '/paid-report')
  }, [])

  const handleCopyLink = () => {
    if (typeof window !== 'undefined') {
      navigator.clipboard.writeText(window.location.href)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
      track('share_paid_report', '/paid-report')
    }
  }

  const handleDownloadPDF = () => {
    if (typeof window !== 'undefined') {
      const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
      
      if (isMobile) {
        alert('PDF downloads are currently only supported on desktop. Please share the link to download it from your PC.')
        return
      }
      
      // Desktop only: Expand all sections before printing
      const allOpen: Record<number, boolean> = {}
      sections.forEach((_: any, idx: number) => { allOpen[idx] = true })
      setOpenSections(allOpen)
      track('download_pdf_paid_report', '/paid-report')
      
      setTimeout(() => {
        window.print()
      }, 300)
    }
  }

  const handleNoticeMeClick = (product: string) => {
    track('notice_me_click', '/paid-report', { product })
  }

  const toggleSection = (idx: number) => {
    setOpenSections(prev => ({ ...prev, [idx]: !prev[idx] }))
  }

  return (
    <div className="px-4 py-8 max-w-3xl mx-auto pdf-content">
      <link rel="preload" as="image" href={TAIL_IMAGES[1]} />
      {orbImageUrl && <link rel="preload" as="image" href={orbImageUrl} crossOrigin="anonymous" />}

      {/* Header */}
      <div className="text-center mb-6">
        <p className="text-xs text-white">
          {displayName}&apos;s Sajume Full 99 Facts Report
        </p>
      </div>

      {/* Tarot card carousel: Orb (default), Day Master, Five Elements */}
      <CardCarousel key={orb && !isGenerating ? 'with-orb' : 'no-orb'} items={carouselItems} firstName={firstName} />

      {/* Arrow hint */}
      <p className="text-center text-[11px] text-[#e6dfff]/70 mb-2">Tap the arrow below to open each section of your report</p>

      {/* Generating state */}
      {isGenerating && (
        <div className="flex flex-col items-center justify-center py-16 gap-4">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          <p className="text-sm text-[#e6dfff] text-center">Generating your 99 facts report...<br /><span className="text-xs text-[#e6dfff]/70">This may take up to 3 minutes. Please keep this page open.</span></p>
        </div>
      )}

      {/* Error state */}
      {generateError && !isGenerating && (
        <div className="flex flex-col items-center justify-center py-10 gap-3">
          <p className="text-sm text-destructive text-center">Report generation failed: {generateError}</p>
          <button
            onClick={() => { setGenerateError(null); setIsGenerating(true); setRetryCount(c => c + 1); }}
            className="text-xs px-4 py-2 bg-primary text-primary-foreground rounded-lg"
          >
            Try Again
          </button>
        </div>
      )}

      {/* Sections with toggle */}
      <div className="space-y-4">
        {(() => {
          // Sections now have variable card counts (10 or 11), so card numbering must be a running
          // counter across all prior sections rather than a fixed `sectionIndex * 10` offset.
          let runningCount = 0
          const sectionStartNums = sections.map((section: any) => {
            const startNum = runningCount + 1
            runningCount += Array.isArray(section.cards) ? section.cards.length : 0
            return startNum
          })
          return sections.map((section: any, sectionIndex: number) => {
          const isOpen = !!openSections[sectionIndex]
          const tail = TAILS.find((t) => t.n === Number(section.sectionNumber)) ?? TAILS[sectionIndex]
          return (
            <div key={sectionIndex} data-bracelet-anchor={sectionIndex === 0 ? '' : undefined} className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
              {/* Section Header */}
              <div className="bg-muted border-b border-border px-4 py-3 flex items-center gap-2">
                <div className="p-1 rounded-lg bg-background/60 text-foreground">
                  {tail ? <TailIcon n={tail.n} hex={tail.hex} className="w-8 h-8" /> : null}
                </div>
                <div className="flex-1">
                  <h3 className="text-sm font-semibold">{section.sectionTitle}</h3>
                </div>
                {/* Animated toggle chevron */}
                <button
                  onClick={() => toggleSection(sectionIndex)}
                  aria-label={isOpen ? 'Collapse section' : 'Expand section'}
                  className="p-1.5 rounded-lg hover:bg-background/50 transition-colors"
                >
                  <ChevronDownIcon
                    className={`w-5 h-5 text-muted-foreground transition-transform duration-300 ${isOpen ? 'rotate-180' : ''} animate-bounce`}
                  />
                </button>
              </div>

              {/* Cards — shown when open */}
              {isOpen && (
                <div className="p-4">
                  {typeof section.theme === 'string' && section.theme.trim() && (
                    <p
                      className="mb-3 px-2 text-[13px] font-medium leading-snug text-left"
                      style={{ color: THEME_TEXT_COLOR[Number(section.sectionNumber)] ?? tail?.hex }}
                    >
                      {section.theme.trim()}
                    </p>
                  )}
                  <div className="space-y-2">
                    {section.cards && section.cards.map((card: any, cardIdx: number) => {
                      const globalNum = sectionStartNums[sectionIndex] + cardIdx
                      return (
                        <div
                          key={cardIdx}
                          className="flex gap-2 p-2 rounded-lg bg-background/30 hover:bg-background/50 transition-colors"
                        >
                          <span className="text-primary font-bold text-xs w-5 flex-shrink-0">{globalNum}</span>
                          <p className="text-foreground/90 text-xs leading-relaxed">{card.content}</p>
                        </div>
                      )
                    })}
                  </div>
                  {tail && (
                    <div
                      className="mt-4 rounded-lg border border-dashed bg-background/30 p-3"
                      style={{ borderColor: `${tail.hex}88` }}
                    >
                      <p className="text-[11px] font-medium tracking-wide text-muted-foreground mb-1">Journal Question</p>
                      <p className="font-serif italic text-xs text-foreground/90 leading-relaxed text-pretty">{tail.journal}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
          })
        })()}
      </div>

      {/* Closing Letter — a single deeply personal letter replacing the old "Your Life Eras" section */}
      {/* Gated behind !isGenerating: closingLetter is AI-generated and lives in paidReport.hidden_cards,
          so this section has nothing real to show until generation finishes. */}
      {!isGenerating && closingLetter && (
        <div className="mt-8">
          <div className="text-center mb-4">
            <p className="text-[10px] uppercase tracking-wider text-[#e6dfff]/80">From Your Sajume Reader</p>
            <h3 className="text-sm font-semibold text-white mt-1">Your Closing Letter</h3>
          </div>
          <ClosingLetter text={closingLetter} dayMasterKorean={dayMasterKorean} />
        </div>
      )}

      {!isGenerating && permissions.length > 0 && (
        <div className="mt-8">
          <div className="text-center mb-4">
            <p className="text-[10px] uppercase tracking-wider text-[#e6dfff]/80">Take what you need</p>
            <h3 className="text-sm font-semibold text-white mt-1">Your Permission Slips</h3>
          </div>
          <ul className="space-y-3">
            {permissions.map((text, i) => (
              <li
                key={i}
                className="flex items-start gap-3 rounded-2xl border border-[#d9ccff] bg-[#f4efff] p-4"
              >
                <SparklesIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-[#7c5cd6]" aria-hidden="true" />
                <p className="text-[13px] leading-relaxed text-[#2a2250] text-pretty">{text}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* End of the report itself (letter + permission slips). The review popup opens once the reader scrolls here. */}
      <div id="report-read-end" aria-hidden="true" />

      {!isGenerating && isDeluxe && <BraceletCoupon submissionId={submission.id} element={luckyElementOf(sajuData) ?? ''} />}

      {/* Buyer-only Compatibility offer: shown only while the server-enforced offer is live */}
      {!isGenerating && !generateError && buyerOffer && (
        <>
          <CompatBuyerOfferCard offer={buyerOffer} reportId={submissionId} />
        </>
      )}

      {/* The compat discount popup is replaced by a review popup at the same scroll point (the discount card above stays). */}
      {/* Buyers with an unused Gumiho 1:1 + 2027 Snapshot are asked after they have read those (on the answers page). */}
      {!isGenerating && !generateError && !hasGumihoBundle && <ReviewPopup submissionId={submission.id} endElementId="report-read-end" name={romanizeName(submission.name || '') ? firstName : undefined} />}

      {!isGenerating && !generateError && <BonusQuestionCard submissionId={submission.id} />}

      {/* Store Products */}
      <div className="mt-8">
        <h3 className="text-sm font-semibold text-white mb-4 text-center">More from Sajume</h3>
        <div className="space-y-4">

          {/* Ask the Gumiho 1:1 */}
          <Link
            href={
              !gumihoRefunded && !hasGumihoBundle && gumihoAnsweredQuestionId
                ? `/ask-gumiho/${submissionId}/answers?questionId=${gumihoAnsweredQuestionId}`
                : `/ask-gumiho/${submissionId}`
            }
            className="block"
          >
            <div className="bg-card border border-primary/30 rounded-xl overflow-hidden shadow-sm hover:border-primary/50 transition-colors cursor-pointer">
              <div className="relative w-full" style={{ aspectRatio: '796/531' }}>
                <Image
                  src="/images/ask-gumiho.png"
                  alt="Ask the Gumiho 1:1"
                  fill
                  className="object-cover"
                />
              </div>
              <div className="p-4">
                <h4 className="text-sm font-semibold text-foreground mb-1">Ask the Gumiho 1:1</h4>
                <p className="text-xs text-muted-foreground mb-3">Your 3 Burning Questions Answered - Personalized guidance from the nine-tailed fox based on your complete Saju profile.</p>
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs text-primary">Personalized AI Reading</span>
                  <div className="flex items-center gap-2">
                    {gumihoRefunded ? (
                      <span className="text-sm font-bold text-foreground">Refunded</span>
                    ) : hasGumihoBundle || gumihoAnsweredQuestionId ? (
                      <span className="text-sm font-bold text-foreground">Already paid ✓</span>
                    ) : (
                      <>
                        <span className="text-xs text-muted-foreground line-through">$19.99</span>
                        <span className="text-sm font-bold text-foreground">$9.99</span>
                      </>
                    )}
                  </div>
                </div>
                {!gumihoRefunded && (hasGumihoBundle || gumihoAnsweredQuestionId) && (
                  <p className="text-xs text-primary mb-3">Includes your 2027 Snapshot</p>
                )}
                <span className="w-full py-2 text-xs font-semibold bg-primary hover:bg-primary/90 rounded-lg transition-colors text-primary-foreground text-center block">
                  {gumihoRefunded
                    ? 'Add-on refunded'
                    : hasGumihoBundle
                      ? 'Ask Your 3 Questions'
                      : gumihoAnsweredQuestionId
                        ? 'View Your Answers + 2027 Snapshot'
                        : 'Ask Now (3 mins)'}
                </span>
              </div>
            </div>
          </Link>

          {/* Signature Saju Elemental Bracelet */}
          <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
            <div className="relative w-full" style={{ aspectRatio: '796/531' }}>
              <Image
                src="/images/saju-bracelet-new.png"
                alt="Signature Saju Elemental Bracelet"
                fill
                className="object-cover"
              />
            </div>
            <div className="p-4">
              <h4 className="text-sm font-semibold text-foreground mb-1">Your Personal Lucky Element Bracelet</h4>
              <p className="text-xs text-muted-foreground mb-3">A bracelet designed to fill the missing energies in your Saju chart.</p>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-1.5">
                  <Image
                    src="/images/shopify-logo.png"
                    alt="Shopify"
                    width={16}
                    height={16}
                    className="object-contain"
                  />
                  <span className="text-[10px] text-muted-foreground">Shop at Sajume Shopify</span>
                </div>
                <div className="flex items-center gap-2">
                  {isDeluxe ? (
                    <span className="text-sm font-bold text-foreground">Already paid ✓</span>
                  ) : (
                    <>
                      <span className="text-xs text-muted-foreground line-through">$50</span>
                      <span className="text-sm font-bold text-foreground">$38</span>
                    </>
                  )}
                </div>
              </div>
              {isDeluxe ? (
                // Ultimate buyers already own the bracelet: this button reopens the coupon memo instead of the shop.
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new Event('open-bracelet-coupon'))}
                  style={{ backgroundColor: '#95BF47' }}
                  className="w-full py-2 text-xs font-semibold rounded-lg transition-opacity hover:opacity-90 text-white text-center block"
                >
                  Already paid ✓
                </button>
              ) : (
                <a
                  href="https://sajume.com/products/personal-luck-bracelet"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ backgroundColor: '#95BF47' }}
                  className="w-full py-2 text-xs font-semibold rounded-lg transition-opacity hover:opacity-90 text-white text-center block"
                >
                  Shop Now
                </a>
              )}
            </div>
          </div>

          {/* Saju Compatibility */}
          <div className="bg-card border border-pink-500/30 rounded-xl overflow-hidden shadow-sm">
            <div className="relative w-full" style={{ aspectRatio: '3/2' }}>
              <Image
                src="/images/compat-3x2.webp" sizes="(min-width: 768px) 736px, 100vw"
                alt="Relationship Compatibility"
                fill
                className="object-cover"
              />
            </div>
            <div className="p-4">
              <h4 className="text-sm font-semibold text-foreground mb-1">Saju Compatibility</h4>
              <p className="text-xs text-muted-foreground mb-3">Deep dive into your relationship dynamics and love compatibility.</p>
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs text-pink-400">Compare two birth charts</span>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-foreground">$19.99</span>
                </div>
              </div>
              <a
                href="/compatibility"
                className="w-full py-2 text-xs font-semibold bg-pink-500 hover:bg-pink-400 rounded-lg transition-colors text-white text-center block"
              >
                Shop Now (3 mins)
              </a>
            </div>
          </div>

          {/* 12-Month Fortune Subscription */}
          <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm opacity-80">
            <div className="relative w-full" style={{ aspectRatio: '3/2' }}>
              <Image src="/images/luck-12months-3x2.webp" sizes="(min-width: 768px) 736px, 100vw" alt="12 months Luck Reading" fill className="object-cover" />
            </div>
            <div className="p-4">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[10px] bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded-full border border-blue-500/30">Coming Soon</span>
            </div>
            <h4 className="text-sm font-semibold text-foreground mb-1">My 100-Year Golden Luck Timeline + 2027 Monthly Calendar (Coming soon)</h4>
            <p className="text-xs text-muted-foreground mb-3">Your 10-year luck cycles from birth to age 100, plus a month-by-month 2027 calendar for love, money and energy.</p>
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs text-blue-400">Life map + 12-month calendar</span>
              <span className="text-sm font-bold text-foreground">$19.99</span>
            </div>
            <button
              data-tally-open="81JRrr"
              data-tally-layout="modal"
              data-tally-emoji-text="👋"
              data-tally-emoji-animation="wave"
              onClick={() => handleNoticeMeClick('subscription')}
              className="w-full py-2 text-xs font-semibold bg-blue-500 hover:bg-blue-400 rounded-lg transition-colors text-white"
            >
              Notice me
            </button>
            </div>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="mt-8 text-center">
        <p className="text-[10px] text-[#e6dfff]">
          This report is generated based on Korean Saju (Four Pillars) astrology.
          <br />
          For entertainment purposes only.
        </p>
        <p className="mt-4 text-[10px] text-[#e6dfff]/70">All rights reserved by Sajume.</p>
        <div className="mt-4 flex flex-col items-center gap-3">
          <button
            data-tally-open="681NVP"
            data-tally-layout="modal"
            data-tally-emoji-text="👋"
            data-tally-emoji-animation="wave"
            className="px-4 py-2 bg-primary/20 border border-primary/50 text-[#e6dfff] text-xs font-semibold rounded hover:bg-primary/30 hover:border-primary/60 transition-all"
          >
            May I help you with the issue?
          </button>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <ReviewLinkButton className="px-3 py-2 bg-primary/20 border border-primary/50 text-[#e6dfff] text-[11.5px] font-semibold rounded hover:bg-primary/30 hover:border-primary/60 transition-all whitespace-nowrap" />
            <AmbassadorApplyButton className="px-3 py-2 bg-primary/20 border border-primary/50 text-[#e6dfff] text-[11.5px] font-semibold rounded hover:bg-primary/30 hover:border-primary/60 transition-all whitespace-nowrap" />
          </div>
          <p className="text-[10px] text-[#e6dfff]/60">Business: hello@sajume.com</p>
        </div>
      </div>

      {/* Fixed Download PDF Button */}
      <button
        onClick={handleDownloadPDF}
        className="fixed bottom-24 md:bottom-[4.5rem] right-4 md:right-5 z-50 flex items-center gap-2 bg-card border border-border text-foreground text-xs px-3 md:px-4 py-2 md:py-2.5 rounded-full shadow-lg hover:border-primary/40 hover:bg-primary/5 transition-all print:hidden"
      >
        <DownloadIcon className="w-3.5 h-3.5 text-muted-foreground" />
        <span>Download PDF</span>
      </button>

      {/* Fixed Share Button */}
      <button
        onClick={handleCopyLink}
        className="fixed bottom-12 md:bottom-6 right-4 md:right-5 z-50 flex items-center gap-2 bg-card border border-primary/40 text-foreground text-xs px-3 md:px-4 py-2 md:py-2.5 rounded-full shadow-lg shadow-primary/20 hover:border-primary/70 hover:bg-primary/10 transition-all print:hidden"
      >
        {copied ? (
          <>
            <CheckIcon className="w-3.5 h-3.5 text-secondary" />
            <span className="text-secondary">Copied!</span>
          </>
        ) : (
          <>
            <LinkIcon className="w-3.5 h-3.5 text-primary" />
            <span>Share</span>
          </>
        )}
      </button>
    </div>
  )
}
