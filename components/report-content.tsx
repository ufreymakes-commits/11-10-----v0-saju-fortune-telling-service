'use client'

import { useEffect, useState, useCallback } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { Spinner } from '@/components/ui/spinner'
import { Progress } from '@/components/ui/progress'
import type { Submission, Fact, SajuData } from '@/lib/types'
import { CheckCircleIcon, SparklesIcon, BriefcaseIcon, HeartIcon, CompassIcon, LinkIcon, CheckIcon } from 'lucide-react'
import { getDayMasterCharacter } from '@/lib/day-master-characters'
import { track } from '@/hooks/use-track'
import { ReviewLinkButton } from '@/components/review-link-button'
import { AmbassadorApplyButton } from '@/components/ambassador-apply-button'

interface ReportContentProps {
  submission: Submission
  // Pre-loaded from server — if all 4 sections present, no API calls needed
  cachedSections?: Record<string, Fact[]>
}

interface SectionData {
  key: string
  title: string
  description: string
  icon: React.ReactNode
  facts: Fact[]
  status: 'pending' | 'loading' | 'complete'
}

const SECTION_CONFIG = [
  { key: 'personality', title: 'Your Inner Self', description: 'Deep insights into your personality, strengths, and hidden traits', icon: <SparklesIcon className="w-4 h-4" /> },
  { key: 'career', title: 'Career & Wealth', description: 'Your destined path to success and financial prosperity', icon: <BriefcaseIcon className="w-4 h-4" /> },
  { key: 'love', title: 'Love & Relationships', description: 'Understanding your heart and romantic destiny', icon: <HeartIcon className="w-4 h-4" /> },
  { key: 'future', title: 'Future & Destiny', description: 'What the cosmos has written for your journey ahead', icon: <CompassIcon className="w-4 h-4" /> }
]

// Korean stem → Hanja stem mapping (for display)
const KOREAN_TO_HANJA_STEM: Record<string, string> = {
  '갑': '甲', '을': '乙', '병': '丙', '정': '丁', '무': '戊',
  '기': '己', '경': '庚', '신': '辛', '임': '壬', '계': '癸',
}

// Hanja stem → Korean stem mapping (fallback if DB stores hanja)
const HANJA_TO_KOREAN_STEM: Record<string, string> = {
  '甲': '갑', '乙': '을', '丙': '병', '丁': '정', '戊': '무',
  '己': '기', '庚': '경', '辛': '신', '壬': '임', '癸': '계',
}

// Day master one-liner quotes
const DAY_MASTER_QUOTE: Record<string, string> = {
  '갑': 'Just goes for it. The path? I\'ll make one.',
  '을': 'Plant me anywhere. I\'ll bloom.',
  '병': 'The vibe shifts the moment I walk in.',
  '정': 'You\'ll open up before you even realize it.',
  '무': 'Lean on me. I\'m not going anywhere.',
  '기': 'Somehow everything just gets taken care of.',
  '경': 'Blunt? Sure. But also always right.',
  '신': 'It\'s not overthinking. It\'s called having standards.',
  '임': 'Goes wherever life takes them. And it\'s always interesting.',
  '계': 'Already knew how you felt before you said a word.',
}

// Stem pronunciations
const STEM_PRONUNCIATION: Record<string, string> = {
  '甲': 'Gap', '乙': 'Eul', '丙': 'Byeong', '丁': 'Jeong', '戊': 'Mu',
  '己': 'Gi', '庚': 'Gyeong', '辛': 'Sin', '壬': 'Im', '癸': 'Gye'
}

// Branch pronunciations  
const BRANCH_PRONUNCIATION: Record<string, string> = {
  '子': 'Ja', '丑': 'Chuk', '寅': 'In', '卯': 'Myo', '辰': 'Jin', '巳': 'Sa',
  '午': 'O', '未': 'Mi', '申': 'Sin', '酉': 'Yu', '戌': 'Sul', '亥': 'Hae'
}

export function ReportContent({ submission, cachedSections = {} }: ReportContentProps) {
  // If we have server-side cached data for a section, mark it complete immediately
  const [sections, setSections] = useState<SectionData[]>(
    SECTION_CONFIG.map(config => {
      const cached = cachedSections[config.key]
      return {
        ...config,
        facts: cached ?? [],
        status: cached ? 'complete' : 'pending'
      }
    })
  )

  // Find first section that still needs generation; -1 means all done
  const firstPending = SECTION_CONFIG.findIndex(c => !cachedSections[c.key])
  const [currentSectionIndex, setCurrentSectionIndex] = useState(firstPending === -1 ? SECTION_CONFIG.length : firstPending)

  const initialTotal = SECTION_CONFIG.reduce((acc, c) => acc + (cachedSections[c.key]?.length ?? 0), 0)
  const [totalFacts, setTotalFacts] = useState(initialTotal)
  const [copied, setCopied] = useState(false)

  const handleCopyLink = () => {
    if (typeof window !== 'undefined') {
      navigator.clipboard.writeText(window.location.href)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
      track('share_free_report', '/report')
    }
  }
  
  const sajuData = (submission.saju_data || {}) as SajuData
  
  // Get day master stem - can be Korean (갑) or Hanja (己)
  const rawStem = sajuData?.dayPillar?.stem || '갑'
  // Normalize to Korean (if hanja, convert; if already korean, use as-is)
  const dayMasterKorean = HANJA_TO_KOREAN_STEM[rawStem] || rawStem
  const dayMasterHanja = KOREAN_TO_HANJA_STEM[dayMasterKorean] || rawStem
  const character = getDayMasterCharacter(dayMasterKorean)
  const quote = DAY_MASTER_QUOTE[dayMasterKorean] || ''
  
  // Daewoon is an array of objects with startAge, endAge, fullName, etc.
  const daewoon = Array.isArray(sajuData?.daewoon) ? sajuData.daewoon : []

  // All sections come from cachedSections (generated by generate-gemini)
  // No need to call any API - data is already in DB

  const completedSections = sections.filter(s => s.status === 'complete').length
  const progress = (completedSections / sections.length) * 100

  // Pillars displayed left to right: Hour (leftmost), Day, Month, Year (rightmost)
  // This matches traditional vertical layout read right-to-left: Year -> Month -> Day -> Hour
  const pillars = [
    { label: 'Hour', labelKr: '시주', pillar: sajuData.hourPillar },
    { label: 'Day', labelKr: '일주', pillar: sajuData.dayPillar },
    { label: 'Month', labelKr: '월주', pillar: sajuData.monthPillar },
    { label: 'Year', labelKr: '연주', pillar: sajuData.yearPillar },
  ]

  return (
    <div className="px-4 py-8 max-w-3xl mx-auto">
      {/* Header - minimal */}
      <div className="text-center mb-6">
        <p className="text-xs text-muted-foreground">
          {submission.name}&apos;s personalized Saju report
        </p>
      </div>

      {/* Four Pillars Card */}
      <div className="bg-card border border-border rounded-xl p-4 mb-6 shadow-lg shadow-primary/5">
        <h2 className="text-xs uppercase tracking-wider text-muted-foreground mb-3 text-center">
          <span className="text-gradient font-semibold">{submission.name}&apos;s</span> Four Pillars
        </h2>
        
        {/* Pillars Grid - Left to Right: Hour, Day, Month, Year */}
        <div className="grid grid-cols-4 gap-2 text-center mb-4">
          {pillars.map(({ label, labelKr, pillar }) => (
            <div key={label} className="bg-background/50 rounded-lg p-2">
              <p className="text-[10px] text-muted-foreground mb-1">{label}</p>
              <p className="text-[10px] text-muted-foreground/70">{labelKr}</p>
              {pillar ? (
                <div className="mt-2">
                  <p className="text-lg font-bold text-foreground">{pillar.stem}</p>
                  <p className="text-[10px] text-muted-foreground">{STEM_PRONUNCIATION[pillar.stem] || ''}</p>
                  <p className="text-lg font-bold text-foreground mt-1">{pillar.branch}</p>
                  <p className="text-[10px] text-muted-foreground">{BRANCH_PRONUNCIATION[pillar.branch] || ''}</p>
                </div>
              ) : (
                <p className="text-xs text-foreground/40 mt-2">-</p>
              )}
            </div>
          ))}
        </div>

        {/* Day Master Type */}
        <div className="border-t border-border/30 pt-4">
          <p className="text-[10px] text-muted-foreground mb-3 text-center uppercase tracking-wider">Your Day Master (일간)</p>
          <div className="flex flex-col items-center">
            {/* Character Image */}
            <div className="relative w-28 h-28 mb-3">
              <Image
                src={character?.imagePath || '/images/characters-collection.png'}
                alt={`${dayMasterKorean} character`}
                fill
                className="object-contain drop-shadow-lg"
                priority
                onError={(e) => {
                  (e.target as HTMLImageElement).src = '/images/characters-collection.png'
                }}
              />
            </div>
            {/* Name */}
            <p className={`text-lg font-bold mb-0.5 ${character?.color || 'text-foreground'}`}>
              {dayMasterHanja} {dayMasterKorean}{character?.element || ''}
            </p>
            {/* Theme Title */}
            <p className="text-sm font-semibold text-foreground/90 mb-1">{character?.themeTitle || 'Day Master'}</p>
            {/* Theme Description */}
            <p className="text-xs text-muted-foreground/80 mb-2">{character?.themeDescription || ''}</p>
            {/* Keywords */}
            {character?.keywords && character.keywords.length > 0 && (
              <div className="flex flex-wrap justify-center gap-1.5 mb-3">
                {character.keywords.map((kw, i) => (
                  <span key={i} className="text-[10px] px-2 py-0.5 bg-white/10 rounded-full text-white/70">
                    #{kw}
                  </span>
                ))}
              </div>
            )}
            {/* One-liner quote */}
            {quote && (
              <p className="text-xs text-muted-foreground italic text-center px-4">
                &ldquo;{quote}&rdquo;
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Five Elements Score Table */}
      <div className="bg-card border border-border rounded-xl p-4 mb-6 shadow-lg shadow-primary/5">
        <h2 className="text-xs uppercase tracking-wider text-muted-foreground mb-2 text-center">Your Five Elements Distribution</h2>
        <p className="text-[10px] text-muted-foreground/60 text-center mb-3">Based on 8 characters (4 pillars x 2). Simple count of visible elements, excludes hidden stems.</p>
        <div className="space-y-2">
          {(() => {
            const elementColors: Record<string, string> = {
              wood: 'bg-green-500',
              fire: 'bg-red-500',
              earth: 'bg-yellow-600',
              metal: 'bg-gray-400',
              water: 'bg-blue-500'
            }
            const elementLabels: Record<string, string> = {
              wood: 'Wood',
              fire: 'Fire',
              earth: 'Earth',
              metal: 'Metal',
              water: 'Water'
            }
            const counts: Record<string, number> = sajuData.elementCountBasic || {}
            const total = Object.values(counts).reduce((sum: number, v) => sum + (Number(v) || 0), 0) || 1
            return Object.entries(counts).map(([element, score]) => {
              const scoreNumber = Number(score) || 0
              const percentage = (scoreNumber / total) * 100
              return (
                <div key={element} className="flex items-center gap-3">
                  <span className="text-xs text-foreground w-12 flex-shrink-0">{elementLabels[element] || element}</span>
                  <div className="flex-1 h-4 bg-background/50 rounded-full overflow-hidden">
                    <div
                      className={`h-full ${elementColors[element] || 'bg-primary'} transition-all duration-500`}
                      style={{ width: `${percentage}%` }}
                    />
                  </div>
                  <span className="text-xs text-muted-foreground w-8 text-right">{scoreNumber}</span>
                </div>
              )
            })
          })()}
        </div>
        {/* Yongsin Display */}
        <div className="mt-4 pt-3 border-t border-border/30 text-center">
          <p className="text-[10px] text-muted-foreground uppercase tracking-wider mb-1">Your Lucky Element (Yongsin)</p>
          <p className="text-lg font-bold text-gradient">
            {sajuData?.yongsin || sajuData?.luckyElement || 'Water'}
          </p>
        </div>
      </div>

      {/* Progress Bar */}
      {completedSections < sections.length && (
        <div className="mb-6">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs text-muted-foreground">Generating your report...</span>
            <span className="text-xs text-muted-foreground">{totalFacts} facts</span>
          </div>
          <Progress value={progress} className="h-1.5" />
        </div>
      )}

      {/* Sections */}
      <div className="space-y-6">
        {sections.map((section, sectionIndex) => (
          <div key={section.key} className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
            {/* Section Header */}
            <div className="bg-muted border-b border-border px-4 py-3 flex items-center gap-2">
              <div className={`p-1.5 rounded-lg ${section.status === 'complete' ? 'bg-secondary/20 text-secondary' : 'bg-muted/20 text-muted-foreground'}`}>
                {section.status === 'complete' ? <CheckCircleIcon className="w-4 h-4" /> : section.icon}
              </div>
              <div className="flex-1">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  {section.title}
                  {section.status === 'loading' && <Spinner className="w-3 h-3" />}
                </h3>
                <p className="text-[10px] text-muted-foreground">{section.description}</p>
              </div>
              {section.status === 'complete' && (
                <span className="text-[10px] bg-secondary/20 text-secondary px-2 py-0.5 rounded">
                  {section.facts.length} facts
                </span>
              )}
            </div>
            
            {/* Section Content */}
            {section.status === 'loading' && (
              <div className="p-6 text-center">
                <Spinner className="w-5 h-5 mx-auto mb-2" />
                <p className="text-xs text-muted-foreground">
                  Analyzing your {section.key} insights...
                </p>
              </div>
            )}
            
            {section.status === 'complete' && section.facts.length > 0 && (
              <div className="p-4">
                <div className="space-y-2">
                  {section.facts.map((fact, factIndex) => (
                    <div 
                      key={fact.id}
                      className="flex gap-2 p-2 rounded-lg bg-background/30 hover:bg-background/50 transition-colors"
                    >
                      <span className="text-primary font-bold text-xs w-5 flex-shrink-0">
                        {sectionIndex * 25 + factIndex + 1}
                      </span>
                      <p className="text-foreground/90 text-xs leading-relaxed">{fact.text}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
            
            {section.status === 'pending' && (
              <div className="p-6 text-center">
                <p className="text-xs text-muted-foreground">Waiting...</p>
              </div>
            )}
          </div>
        ))}
      </div>



      {/* Product Cards */}
      {completedSections === sections.length && (
        <div className="mt-8">
          <h3 className="text-sm font-semibold text-foreground mb-4 text-center">More from Sajume</h3>
          <div className="space-y-4">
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
                <div className="flex items-center gap-2 mb-2">
                  <span className="text-[10px] bg-amber-500/20 text-amber-400 px-2 py-0.5 rounded-full border border-amber-500/30">Coming Soon</span>
                </div>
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
                  <span className="text-sm font-bold text-foreground">$38</span>
                </div>
                <button
                  data-tally-open="81JRrr"
                  data-tally-layout="modal"
                  data-tally-emoji-text="👋"
                  data-tally-emoji-animation="wave"
                  onClick={() => track('notice_me_click', '/report', { product: 'bracelet' })}
                  className="w-full py-1.5 text-xs font-semibold border border-border rounded-lg hover:bg-background/50 transition-colors text-foreground"
                >
                  Notice me
                </button>
              </div>
            </div>

            {/* Saju Compatibility */}
            <div className="bg-gradient-to-br from-pink-900/40 to-rose-900/40 border border-pink-500/30 rounded-xl p-4">
              <h4 className="text-sm font-semibold text-white mb-1">Saju Compatibility</h4>
              <p className="text-xs text-white/60 mb-3">Deep dive into your relationship dynamics and love compatibility.</p>
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs text-pink-300">Compare two birth charts</span>
                <span className="text-sm font-bold text-white">$19.99</span>
              </div>
              <a
                href="/compatibility"
                className="w-full py-1.5 text-xs font-semibold rounded-lg bg-pink-500/20 hover:bg-pink-500/30 text-pink-200 border border-pink-500/30 transition-colors text-center block"
              >
                Shop Now (3 mins)
              </a>
            </div>

            {/* 12-Month Fortune Subscription */}
            <div className="bg-gradient-to-br from-blue-900/40 to-indigo-900/40 border border-blue-500/30 rounded-xl p-4 opacity-70">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-[10px] bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full border border-blue-500/30">Coming Soon</span>
              </div>
              <h4 className="text-sm font-semibold text-white mb-1">My 100-Year Golden Luck Timeline + 2027 Monthly Calendar (Coming soon)</h4>
              <p className="text-xs text-white/60 mb-2">Your 10-year luck cycles from birth to age 100, plus a month-by-month 2027 calendar for love, money and energy.</p>
              <div className="flex items-center justify-between">
                <span className="text-xs text-blue-300">Life map + 12-month calendar</span>
                <span className="text-sm font-bold text-white/50">$19.99</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <div className="mt-8 text-center">
        <p className="text-[10px] text-muted-foreground">
          This report is generated based on Korean Saju (Four Pillars) astrology.
          <br />
          For entertainment purposes only.
        </p>
        <p className="mt-4 text-[10px] text-muted-foreground/70">
          All rights reserved by Sajume.
        </p>
        <div className="mt-4 flex flex-col items-center gap-3">
          <button 
            data-tally-open="681NVP" 
            data-tally-layout="modal" 
            data-tally-emoji-text="👋" 
            data-tally-emoji-animation="wave"
            className="px-4 py-2 bg-primary/20 border border-primary/40 text-foreground text-xs font-semibold rounded hover:bg-primary/30 hover:border-primary/60 transition-all"
          >
            May I help you with the issue?
          </button>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <ReviewLinkButton className="px-3 py-2 bg-primary/20 border border-primary/40 text-foreground text-[11.5px] font-semibold rounded hover:bg-primary/30 hover:border-primary/60 transition-all whitespace-nowrap" />
            <AmbassadorApplyButton className="px-3 py-2 bg-primary/20 border border-primary/40 text-foreground text-[11.5px] font-semibold rounded hover:bg-primary/30 hover:border-primary/60 transition-all whitespace-nowrap" />
          </div>
          <p className="text-[10px] text-muted-foreground/50">
            Business: hello@sajume.com
          </p>
        </div>
      </div>

      {/* Fixed Share Button - bottom right */}
      <div className="fixed bottom-6 right-5 z-50 flex flex-col items-center gap-1">
        <span className="text-[9px] text-muted-foreground/60 tracking-wider uppercase">Share</span>
      <button
        onClick={handleCopyLink}
        className="flex items-center gap-2 bg-card border border-primary/40 text-foreground text-xs px-4 py-2.5 rounded-full shadow-lg shadow-primary/20 hover:border-primary/70 hover:bg-primary/10 transition-all"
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
    </div>
  )
}
