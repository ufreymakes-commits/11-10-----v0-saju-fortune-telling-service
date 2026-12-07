import { NextResponse } from 'next/server'
import { generateText, generateObject } from 'ai'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import type { Fact } from '@/lib/types'
import { buildRomanceFacts, yearNickname } from '@/lib/saju/romance'
import { buildPaidContext, refreshDecadeFortune } from '@/lib/saju/paid-context'
import { romanizeName, hasCJK } from '@/lib/romanize-name'
import { TAILS } from '@/lib/saju/tails'
import { stripGumihoSignature } from '@/lib/letter-signature'
import { buildGuardBlock, checkGuards, findGuardHits, type GuardHit } from '@/lib/saju/ten-god-guards'
import { buildGumihoInputs, stripCjkDeep } from '@/lib/saju/gumiho-context'
import { PAID_MODEL, THINK, googleThinking, withThinkingFallback, sectionsModel, thinkingOptionsFor, thinkingConfigsFor } from '@/lib/ai/models'
import {
  NOTES_SYSTEM_PROMPT,
  buildNotesUserPrompt,
  buildDecadeSummary,
  checkNotes,
  buildCardUserPrompt,
  withRequiredSentences,
  buildRequiredSentenceList,
} from '@/lib/saju/paid-notes'
import { runSectionsPipeline, SECTION_CARD_MAX, buildMonthFacts, findMonthProblems, monthGuidance, type MonthFacts, type SectionInputs } from '@/lib/saju/paid-sections'
import { buildCareerFacts } from '@/lib/saju/career'
import { buildNatalProfile } from '@/lib/saju/natal-profile'
import { buildFamilyChildhood } from '@/lib/saju/family-childhood'
import { focusYearFor } from '@/lib/report-year'
import { buildLookBacks } from '@/lib/saju/life-events'

// Vercel Hobby 플랜 최대 60초
export const maxDuration = 300

// v26a: 2단계 생성(읽기 노트 -> 카드). PAID_PIPELINE=single 이면 예전 한 번 호출 방식으로 되돌린다.
// PAID_PIPELINE=sections 이면 새 방식(뼈대 1회 + 섹션 작성 3회 병렬 + 코드 조립). 값이 없으면 기존 two_stage.
const PIPELINE: 'single' | 'two_stage' | 'sections' =
  process.env.PAID_PIPELINE === 'single' ? 'single' : process.env.PAID_PIPELINE === 'sections' ? 'sections' : 'two_stage'
const STAGE_MODEL = PAID_MODEL
const NOTES_TIMEOUT_MS = 90_000
// 한 용어(작은따옴표로 묶인 간지/패턴 이름)가 카드/편지/허락 문장 전체에서 나올 수 있는 최대 횟수
const TERM_BUDGET = 4
const PROMISE_PATTERN = /\b(guarantee[sd]?|destined to|you will definitely|certain to)\b/i

/**
 * 유료 레포트 생성 API (96개 사실 + 총평 편지)
 *
 * 흐름:
 * 1. submissionId로 DB 조회 (사주데이터 + 무료 3개 사실 + 1500자 해설)
 * 2. saju_data.decadeFortune(결정론적 계산 결과)를 04/07/09 섹션의 톤 일치를 위한 그라운딩 컨텍스트로만 주입
 * 3. 96개 사실 생성(02/03/04/05/06/08 섹션은 11개째 카드로 "Truth Bomb" 포함) + 96개 카드 아래 총평 편지(closingLetter) 1개 생성
 * 4. DB에 저장 (is_free: false)
 */

// ===== 유료 레포트 프롬프트 (사용자가 이 부분을 수정) =====
const LEGACY_PAID_REPORT_SYSTEM_PROMPT = `You are an expert Korean Saju analyst creating a premium paid report called 99 facts from your birth chart - korean ancient saju based.

CRITICAL CONTEXT INJECTION:
The user has already received 3 FREE facts. You must now generate 96 ADDITIONAL facts.

RULES:
1. "Ensure Absolute Continuity" - The 96 new facts must be a seamless expansion of the initial 3 facts. There must be ZERO logical conflict or contradiction.

2. "Deep-Dive, Don't Repeat" - Do NOT repeat information from the first 3 facts. Instead, use them as 'Anchors' and dive deeper into the specific 'Why' and 'How' based on the 4 pillars. Think of the free report as the 'Trailer' and this paid report as the 'Full Deep-Dive Movie'.

3. "Narrative Alignment" - Maintain the same 'Life Persona' established in the first 3 facts. Use the initial analysis as the 'Source of Truth' to ensure the user feels like they are reading a single, cohesive story of their life.

4. "Conflict Prevention" - Before generating each fact, cross-check against the free 3 facts. If a new insight feels like it contradicts a previous one, pivot the perspective to explain the internal complexity of the Saju (e.g., 'While you show [Fact A] outwardly, your inner self struggles with [Fact B]').

TONE AND STYLE (mandatory):
- Write in warm, clear and calm natural English. No slang: never use internet or Gen-Z slang (e.g. "no cap", "lowkey", "it's giving", "main character energy", "vibe", "slay", "bestie"). No Korean or Chinese letters.
- Warm, grounded, emotionally intelligent (like a wise friend)
- Avoid heavy jargon - explain technical terms in plain English
- Use "may," "tends to," "can," "often" - avoid absolute statements
- Do NOT claim medical, legal, or guaranteed predictive outcomes
- Do NOT use fear-based language

MANDATORY REQUIREMENTS:
- EXACTLY 9 sections (numbered 01-09)
- Sections 01, 07, 09 have EXACTLY 10 cards each
- Sections 02, 03, 04, 05, 06, 08 have EXACTLY 11 cards each (Cards 1-7 are analysis, Card 8 is the "Truth Bomb" mirror card, Card 9 is a Reframe, Card 10 is a Permission or Strategy card, Card 11 is a Small Action, see the CLOSING FLOW rules below)
- TOTAL = 96 cards (this is non-negotiable)
- Each card's "content" field: Max 220 characters including spaces (the only exception is the Place card in section 08, which may use up to 300 characters)
- Be compact but meaningful - core insight only
- No need for title/theme per card
- Maintain a warm, clear and calm tone with practical advice. No slang.
- After the 96 cards, also write one standalone "closingLetter" per the CLOSING LETTER rules below

CONSISTENCY RULES (critical):
- The strength rule in FINAL FACTS (finalFacts.strength.rule) is binding. Never contradict it anywhere in the 96 cards or the closing letter. If it says STRONG, never write weak, "Weak Self" or "Jae-Da-Sin-Yak"; if it says WEAK, never write strong or self-reliant by strength.
- Cycle years and ages: for ANY 10-year luck cycle you mention (past, current, next, childhood), copy its years and international ages exactly from finalFacts.luckCycles.all. Never compute your own ages or years, never write an end year one higher than listed, and never mention a cycle that is not in the list. Use one age system only (the international ages given).
- Ten gods and positions: attach a ten god only to the position listed in finalFacts.tenGodsByPosition (for example, a god on the Month STEM is not on the Month BRANCH). Never say "from your Year and Month stems" unless both stems really have that god.
- Where a ten god sits: copy the positions from FINAL FACTS tenGodsByGod exactly. A stem and a branch are different positions. Never write "Year and Month stems" or "Year and Month branches" unless both really have that god in tenGodsByGod.
- Lucky-item element: call it "the element behind your lucky directions, colors and numbers". Never call it the "primary lucky element" or "primary Useful God" (the headline Useful God is yongsin.primary). Do not say two different elements are "primary".
- Dates must be consistent between cards: the same cycle always has the same years and ages everywhere.
- Money window: when you write about "your strongest money window / wealth flow timing", use exactly FINAL FACTS wealthWindow (years and ages). Never call a Low-scored cycle the strongest money window, and never contradict another card about the same cycle (e.g. one card says a cycle is the strongest money window while another card calls it Low and says protect assets).
- Look-backs: a past-year card appears ONLY in 04 (career), when the notes' LOOKING BACK gives one. Past love years appear only inside the love-peak sentence. No other look-back cards.
- Years: any specific past or future year you mention must come from FINAL FACTS (reportYear, luckCycles, lovePeak, the yearly list in the saju data). Do not invent favorable/unfavorable years and do not copy years from the free report. Never call a year before the report year "is favorable" in present tense.
- Repetition: one named chart item (for example Mi-Ja Wonjin, Rob Wealth Fighting Wealth, a cycle name, a twelve star) may appear in at most 3 cards of the whole report. Each of the 6 Truth Bomb cards must use a DIFFERENT chart item from the others.
- Final card (96): warm, personal, ties to the report year and to one concrete thing from this chart (not a generic "you have inner resources").

Return ONLY a valid JSON object with "mainFacts" and "closingLetter". No markdown, no explanations outside the JSON.`

// 생성 후 코드 검사 (추�� AI 호출 없음): 신강/신�� 모��
function hasStrengthMismatch(text: string, grade: unknown): boolean {
  const g = String(grade ?? '')
  if (/weak/i.test(g)) return /day master is strong|strong day master/i.test(text)
  if (/strong/i.test(g)) return /weak self|jae-da-sin-yak|day master is weak/i.test(text)
  return false
}

// 생성 후 코드 검사: 대운 연도 범위가 목록과 다르게 쓰인 경우 (경고 로그만 남김)
function findCycleYearMismatches(text: string, cycles: any[] | undefined): string[] {
  if (!Array.isArray(cycles) || cycles.length === 0) return []
  const listed = cycles
    .map((c) => String(c?.yearsActive ?? '').match(/^(\d{4})-(\d{4})$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => [Number(m[1]), Number(m[2])] as const)
  const mismatches = new Set<string>()
  for (const m of text.matchAll(/\b(20\d\d)\s*[-\u2013]\s*(20\d\d)\b/g)) {
    const a = Number(m[1])
    const b = Number(m[2])
    // 대운은 10년 단위이므로 8~11�� 폭의 범위만 대운 후보로 본다 (연애 시기 등 짧은 구간은 제외)
    if (b - a < 8 || b - a > 11) continue
    const overlaps = listed.some(([s, e]) => a <= e && b >= s)
    const exact = listed.some(([s, e]) => a === s && b === e)
    if (overlaps && !exact) mismatches.add(`${a}-${b}`)
  }
  return [...mismatches]
}

// 생성 후 코드 검사: 섹션 02/03/04/05/06/08의 8번째 카드(Truth Bomb)가 일반적인 문장인지 확인��다.
// "Truth Bomb:" 접두어가 없거나, 작은따옴표 용어/오행/�����성/연도 중 어느 것도 없으면 generic으로 본다.
const TRUTH_BOMB_SECTIONS = new Set(['02', '03', '04', '05', '06', '08'])
const TRUTH_BOMB_CARD_INDEX = 7

const PERMISSION_MAX_CHARS = 90

function normalizePermissions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) =>
      typeof item === 'string' ? item.replace(/[\u2018\u2019]/g, "'").replace(/\*\*/g, '').trim() : '',
    )
    .filter((item) => /^You're allowed to\b/i.test(item))
    .slice(0, 3)
}
const TEN_GOD_PATTERN =
  /(Friend|Rob(?:bing)? Wealth|Eating God|Hurting Officer|Direct Wealth|Indirect Wealth|Direct Officer|Seven Killings|Direct Resource|Indirect Resource|Bi-?gyeon|Geob-?jae|Sik-?sin|Sang-?gwan|Pyeon-?jae|Jeong-?jae|Pyeon-?gwan|Jeong-?gwan|Pyeon-?in|Jeong-?in)/i

function findGenericTruthBombSections(text: string): string[] {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return []
  let parsed: any
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return []
  }
  const sections: any[] = Array.isArray(parsed?.mainFacts) ? parsed.mainFacts : []
  const generic: string[] = []
  for (const section of sections) {
    const number = String(section?.sectionNumber ?? '')
    if (!TRUTH_BOMB_SECTIONS.has(number)) continue
    const cards: any[] = Array.isArray(section?.cards) ? section.cards : []
    const content = String(cards[TRUTH_BOMB_CARD_INDEX]?.content ?? '')
    const hasPrefix = content.includes('Truth Bomb:')
    const isSpecific =
      /'[^']+'/.test(content) ||
      /\b(Wood|Fire|Earth|Metal|Water)\b/.test(content) ||
      TEN_GOD_PATTERN.test(content) ||
      /\b(19|20)\d\d\b/.test(content)
    if (!hasPrefix || !isSpecific) generic.push(number)
  }
  return generic
}

function parseMainFacts(text: string): any[] {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return []
  try {
    const parsed = JSON.parse(text.slice(start, end + 1))
    return Array.isArray(parsed?.mainFacts) ? parsed.mainFacts : []
  } catch {
    return []
  }
}

// 생성 후 코드 검사: 섹션 06(연애) 카드 중 "family"와 "pet"이 함께 들어간 카드가 하나도 없는지 확인한다.
// JSON을 읽을 수 없으면 false(재생성하지 않음).
function isLovePetSentenceMissing(text: string): boolean {
  const love = parseMainFacts(text).find((s) => String(s?.sectionNumber ?? '') === '06')
  if (!love) return false
  const cards: any[] = Array.isArray(love.cards) ? love.cards : []
  return !cards.some((c) => {
    const content = String(c?.content ?? '')
    return /\bfamily\b/i.test(content) && /\bpets?\b/i.test(content)
  })
}

// 생성 후 코드 검사: 유료 리포트 어딘가에 "Your love luck peak(s/ed)" 문장과 lovePeak 연도가 함께 있어야 한다.
// lovePeak 가 없으면(출생 시간 모름 등) 코드가 쓴 대체 문장을 쓰므로 검사하지 않는다. JSON 을 읽을 수 없으면 false.
function isLovePeakSentenceMissing(text: string, lovePeak: any): boolean {
  const year = lovePeak?.peak?.year
  if (!year) return false
  const sections = parseMainFacts(text)
  if (sections.length === 0) return false
  const cards: string[] = sections.flatMap((s) => (Array.isArray(s?.cards) ? s.cards.map((c: any) => String(c?.content ?? '')) : []))
  return !cards.some((c) => /\bYour love luck peak(?:s|ed)?\b/i.test(c) && c.includes(String(year)))
}

// 생성 후 코드 검사(로그 전용): 작은따옴표로 묶인 용어가 TERM_BUDGET장 넘는 카드에 나오는지 센다.
function findRepeatedTerms(text: string): Array<[string, number]> {
  const cardsByTerm = new Map<string, Set<string>>()
  parseMainFacts(text).forEach((section, si) => {
    const cards: any[] = Array.isArray(section?.cards) ? section.cards : []
    cards.forEach((card, ci) => {
      const content = String(card?.content ?? '')
      for (const m of content.matchAll(/(?<![A-Za-z])'([^'\n]{2,40}?)'(?![A-Za-z])/g)) {
        const term = m[1].trim()
        if (!term) continue
        const key = term.toLowerCase()
        if (!cardsByTerm.has(key)) cardsByTerm.set(key, new Set())
        cardsByTerm.get(key)!.add(`${si}-${ci}`)
      }
    })
  })
  return [...cardsByTerm.entries()].filter(([, set]) => set.size > TERM_BUDGET).map(([term, set]) => [term, set.size])
}

// 생성 후 코드 검사(로그 전용): 허용된 연도 집합(보고서 연도, 대운 구간, 연애 피크, 사주 데이터의 연도 목록, 생년)에 없는 20NN 연도
function collectAllowedYears(sources: unknown[], reportYear: number, cycles: any[] | undefined): Set<number> {
  const allowed = new Set<number>([reportYear])
  for (const source of sources) {
    let serialized = ''
    try {
      serialized = typeof source === 'string' ? source : JSON.stringify(source) ?? ''
    } catch {
      serialized = ''
    }
    for (const m of serialized.matchAll(/\b(?:19|20)\d\d\b/g)) allowed.add(Number(m[0]))
  }
  if (Array.isArray(cycles)) {
    for (const c of cycles) {
      const range = String(c?.yearsActive ?? '').match(/^(\d{4})-(\d{4})$/)
      if (!range) continue
      for (let y = Number(range[1]); y <= Number(range[2]); y++) allowed.add(y)
    }
  }
  return allowed
}

function findUnknownYears(text: string, allowed: Set<number>): number[] {
  const unknown = new Set<number>()
  for (const m of text.matchAll(/\b20\d\d\b/g)) {
    const year = Number(m[0])
    if (!allowed.has(year)) unknown.add(year)
  }
  return [...unknown]
}

// ---- 수리 패스(repair pass) ----
const CLOSING_LETTER_MAX = 900
const CLOSING_LETTER_TARGET = 850
const REGULAR_CARD_MAX = 260
const SPECIAL_CARD_MAX = 300
const REPAIR_MAX_CARDS = 12

type ProblemKind = 'long' | 'repeated' | 'truth-bomb' | 'duplicate' | 'guard' | 'promise' | 'relation' | 'year' | 'month' | 'placeholder' | 'grade'
// 수리 대상이 상한을 넘으면 앞쪽 종류부터 고친다.
const PROBLEM_PRIORITY: ProblemKind[] = ['placeholder', 'grade', 'year', 'month', 'relation', 'guard', 'promise', 'truth-bomb', 'long', 'repeated', 'duplicate']
const problemRank = (card: { problems: Array<{ kind: ProblemKind }> }) =>
  Math.min(...card.problems.map((p) => PROBLEM_PRIORITY.indexOf(p.kind)))
interface ProblemCard {
  index: number
  sectionIdx: number
  cardIdx: number
  section: string
  text: string
  isTruthBomb: boolean
  problems: Array<{ kind: ProblemKind; detail: string }>
}

// 작은따옴표로 묶인 간지/관계/신살 이름만 용어로 센다 ('Ja-Mi Wonjin'). 'I need a minute' 같은 인용 문장이나 일반 단���는 센다.
const CHART_TERM_SHAPE = /^[A-Z][A-Za-z]*(?:[- ][A-Z][A-Za-z]*){0,3}$/
function quotedTerms(text: string): string[] {
  const terms: string[] = []
  for (const m of text.matchAll(/(?<![A-Za-z])'([^'\n]{2,40}?)'(?![A-Za-z])/g)) {
    const term = m[1].trim()
    if (term && CHART_TERM_SHAPE.test(term)) terms.push(term)
  }
  return terms
}

// ---- 관계(충/형/해/원진/합...) 사실 확인 ----
const RELATION_TYPES = 'Ja-Hyeong|Banhap|Samhap|Wonjin|Hyeong|Chung|Hae|Hap|Pa'
const RELATION_NAME_RE = new RegExp(`\\b([A-Z][a-z]+(?:-[A-Z][a-z]+){1,2}) (${RELATION_TYPES})\\b`, 'g')
const RELATION_VERBS: Array<[RegExp, string]> = [
  [/clash/i, 'chung'],
  [/harm/i, 'hae'],
  [/combin|harmon|bond|pair/i, 'hap'],
  [/break|broke/i, 'pa'],
  [/penal|punish/i, 'hyeong'],
]
const relationKey = (names: string[], type: string) =>
  `${names.map((n) => n.toLowerCase()).sort().join('|')}|${type.toLowerCase()}`

// FINAL FACTS / 원국 관계 / 월별 창에 실제로 있는 관계 이름 집합 (예: "Ja-Mi Wonjin" -> "ja|mi|wonjin")
function collectAllowedRelations(sources: unknown[]): Set<string> {
  const allowed = new Set<string>()
  for (const source of sources) {
    let serialized = ''
    try {
      serialized = JSON.stringify(source) ?? ''
    } catch {
      serialized = ''
    }
    for (const m of serialized.matchAll(RELATION_NAME_RE)) allowed.add(relationKey(m[1].split('-'), m[2]))
  }
  return allowed
}

// 카드에 적힌 관계 중 사실에 없는 것을 찾는다. 예: "Year Branch Ja clashed with Month Branch Sa", "Ja-Sa Chung"
function findUnknownRelations(text: string, allowed: Set<string>): string[] {
  const bad = new Set<string>()
  for (const m of text.matchAll(RELATION_NAME_RE)) {
    const names = m[1].split('-')
    if (!allowed.has(relationKey(names, m[2]))) bad.add(`${m[1]} ${m[2]}`)
  }
  for (const m of text.matchAll(
    /\b(?:Year|Month|Day|Hour) (?:Branch|Stem) ([A-Z][a-z]+)\s+(\w+)\s+(?:with\s+|against\s+|and\s+)?(?:your\s+)?(?:Year|Month|Day|Hour) (?:Branch|Stem) ([A-Z][a-z]+)/g,
  )) {
    const verb = RELATION_VERBS.find(([re]) => re.test(m[2]))
    if (!verb) continue
    if (!allowed.has(relationKey([m[1], m[3]], verb[1]))) bad.add(`${m[1]}-${m[3]} ${verb[1]}`)
  }
  return [...bad]
}

function wordSet(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[a-z]{4,}/g) ?? []))
}

function yearRanges(text: string): Set<string> {
  const ranges = new Set<string>()
  for (const m of text.matchAll(/\b((?:19|20)\d\d)\s*[-\u2013]\s*((?:19|20)\d\d)\b/g)) ranges.add(`${m[1]}-${m[2]}`)
  return ranges
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const w of a) if (b.has(w)) shared++
  return shared / (a.size + b.size - shared)
}

// 문제 카드 수집: (a) 길이 초과 (b) 한 용어가 4장 넘는 카드에 반복 (c) Truth Bomb 주제 중복 (d) 같은 섹션 내 같은 말
function findProblemCards(
  sections: any[],
  lovePeakYears: Array<number | string>,
  extra: {
    outsideTexts?: string[]
    allowedRelations?: Set<string> | null
    // 새 섹션 파이프라인: Truth Bomb 카드가 없고, 카드가 더 길고, 연도는 그 섹션 데이터에 있는 것만 허용한다.
    sectionsMode?: boolean
    yearRules?: Record<string, { allowed: Set<number>; noYears: boolean }>
    // 새 섹션 파이프라인: 카드가 말한 달이 monthlyWindows 근거와 맞는지 본다
    monthFacts?: MonthFacts | null
  } = {},
): ProblemCard[] {
  const flagged = new Map<number, ProblemCard>()
  const termCardCount = new Map<string, number>()
  const seenBombItems = new Set<string>()
  let index = 0

  // 편지와 허락 문장에 쓰인 용어도 전체 횟수(TERM_BUDGET)에 포함한다. 이 글들은 카드처럼 고치지 않으니 카드 쪽이 줄인다.
  for (const outside of extra.outsideTexts ?? []) {
    for (const term of new Set(quotedTerms(outside).map((t) => t.toLowerCase()))) {
      termCardCount.set(term, (termCardCount.get(term) ?? 0) + 1)
    }
  }

  sections.forEach((section, sectionIdx) => {
    const number = String(section?.sectionNumber ?? '')
    const cards: any[] = Array.isArray(section?.cards) ? section.cards : []
    const seenInSection: Array<{ words: Set<string>; ranges: Set<string> }> = []

    cards.forEach((card, cardIdx) => {
      const text = String(card?.content ?? '')
      const currentIndex = index++
      const isTruthBomb = !extra.sectionsMode && TRUTH_BOMB_SECTIONS.has(number) && cardIdx === TRUTH_BOMB_CARD_INDEX
      const addProblem = (kind: ProblemKind, detail: string) => {
        let entry = flagged.get(currentIndex)
        if (!entry) {
          entry = { index: currentIndex, sectionIdx, cardIdx, section: number, text, isTruthBomb, problems: [] }
          flagged.set(currentIndex, entry)
        }
        entry.problems.push({ kind, detail })
      }

      // a) 길이: 일반 카드 260자, 08 장소 카드와 06 연애 피크 카드는 300자까지
      const isPlaceCard = number === '08' && /\b(places?|regions?|cities|city|coast|coastline|elsewhere|country)\b/i.test(text)
      const isLovePeakCard =
        number === '06' && (/\bpets?\b/i.test(text) || lovePeakYears.some((y) => text.includes(String(y))))
      const limit = extra.sectionsMode ? SECTION_CARD_MAX : isPlaceCard || isLovePeakCard ? SPECIAL_CARD_MAX : REGULAR_CARD_MAX
      if (text.length > limit) addProblem('long', `${text.length} characters`)

      // a-2) 연도: 새 파이프라인은 섹션 데이터에 없는 연도와 섹션 02의 모든 연도를 문제 카드로 본다
      const rule = extra.sectionsMode ? extra.yearRules?.[number] : undefined
      if (rule) {
        const badYears = [...new Set([...text.matchAll(/\b(?:19|20)\d{2}\b/g)].map((m) => Number(m[0])))].filter((y) => rule.noYears || !rule.allowed.has(y))
        if (badYears.length > 0) addProblem('year', badYears.join(', '))
      }

      // a-2b) 남은 자리표시자: 카드 안의 [대괄호 표시]는 미완성 문장이다 (예: "[5b-placeholder]")
      if (extra.sectionsMode) {
        const leftover = text.match(/\[[^\]]{1,60}\]/)
        if (leftover) addProblem('placeholder', leftover[0])
      }

      // a-2c) 등급 표현: 대운/연도를 "Low/High/rated/scored"처럼 등급으로 말하면 낙담시키므로 삶의 말("다지는 시기")로 바꾼다
      if (extra.sectionsMode) {
        const grade = text.match(/\b(?:rated|scored|graded|rating of)\s+(?:low|medium|high)\b|\b(?:low|medium|high)[- ](?:rated|scored|graded)\b|\b(?:low|medium|high)\s+(?:cycle|stretch|decade|grade|score|rating)\b|["“'‘]Low["”'’]/i)
        if (grade) addProblem('grade', grade[0])
      }

      // a-3) 월: 말한 달이 데이터와 어긋나면(마찰 달을 좋은 달로, 재물 기회가 없는 달을 재물 달로, 달 범위, 틀린 연도) 문제 카드
      if (extra.sectionsMode && extra.monthFacts) {
        const monthIssues = findMonthProblems(text, extra.monthFacts)
        if (monthIssues.length > 0) addProblem('month', monthIssues.join('; '))
      }

      // b) 반복 용어: 앞의 4장은 두고 5번째 카드부터 문제 카드
      const terms = [...new Set(quotedTerms(text).map((t) => t.toLowerCase()))]
      for (const term of terms) {
        const count = (termCardCount.get(term) ?? 0) + 1
        termCardCount.set(term, count)
        if (count > TERM_BUDGET) addProblem('repeated', term)
      }

      // c) Truth Bomb: 앞선 Truth Bomb과 같은 핵심 차트 항목이면 뒤의 카드가 문제 카드
      if (isTruthBomb) {
        const item = (quotedTerms(text)[0] ?? text.match(TEN_GOD_PATTERN)?.[0] ?? '').toLowerCase()
        if (item) {
          if (seenBombItems.has(item)) addProblem('truth-bomb', item)
          seenBombItems.add(item)
        }
      }

      // d) 같은 섹션 안에��� 같은 말을 하는 카드: 뒤의 카드가 문제 카드
      const words = wordSet(text)
      const ranges = yearRanges(text)
      const duplicate = seenInSection.some((prev) => {
        const similarity = jaccard(words, prev.words)
        const sharedRange = [...ranges].some((r) => prev.ranges.has(r))
        return similarity >= 0.55 || (sharedRange && similarity >= 0.3)
      })
      if (duplicate) addProblem('duplicate', 'same message as an earlier card in this section')
      seenInSection.push({ words, ranges })

      // e) 십성 의미 뒤집힘(guard): ten-god-guards.ts의 규칙에 걸리면 문제 카드
      for (const reason of checkGuards(text)) addProblem('guard', reason)

      // f) 약속/단정 표현(promise): 사주는 경향만 말한다
      const promise = text.match(PROMISE_PATTERN)
      if (promise) addProblem('promise', promise[0])

      // g) 사실에 없는 관계 이름 (예: 없는 충/해/원진)
      if (extra.allowedRelations && extra.allowedRelations.size > 0) {
        const unknown = findUnknownRelations(text, extra.allowedRelations)
        if (unknown.length > 0) addProblem('relation', unknown.join(', '))
      }
    })
  })

  return [...flagged.values()].sort((a, b) => problemRank(a) - problemRank(b) || a.index - b.index)
}

const REPAIR_SYSTEM_PROMPT = `You are an editor fixing specific cards of a Saju (Four Pillars) report written in English.
Rules for every rewrite:
- Keep the warm, clear, calm and practical tone (no slang); hedge with "may", "tends to", "can". No guarantees, no fear-based language.
- 100% Latin script: never write Hangul or Hanja, never use ** markdown markers.
- Quote stem-branch names in single quotes (e.g. 'Gyeong-In'); do not put ten gods or patterns in parentheses; never write strength as a percentage.
- Use only facts, chart items, years and ages that appear in FINAL FACTS. Never invent a year, star, or relationship.
- Do not use the customer's name unless the original text already uses it.
- Return ONLY a valid JSON array [{"index": ..., "text": "..."}] with exactly one entry for each card you were given. No markdown, no commentary.`

async function repairProblemCards(
  cards: ProblemCard[],
  closingLetter: { text: string; tooLong: boolean; promise: string | null } | null,
  finalFacts: any,
  longPermissions: Array<{ text: string; i: number }> = [],
  options: { limit?: number; sectionsMode?: boolean; monthGuidance?: string } = {},
): Promise<Map<string, string>> {
  const limit = options.limit ?? 220
  const describe = (c: ProblemCard) =>
    c.problems
      .map((p) => {
        if (p.kind === 'long')
          return `Too long. Rewrite it shorter than ${limit} characters, keeping the same facts and years.`
        if (p.kind === 'repeated')
          return `The term '${p.detail}' is already used in ${TERM_BUDGET} other cards. Rewrite it shorter than ${limit} characters and talk about a DIFFERENT chart item from FINAL FACTS (not '${p.detail}'), keeping the same years if it has any.`
        if (p.kind === 'guard')
          return `Wrong reading: ${p.detail}. Rewrite it so the star or pattern keeps its true meaning (see the guardrails in FINAL FACTS context: Rob Wealth Fighting Wealth means competition over resources and money that tends to leak, so advise protecting money; Direct Seal means learning, credentials and support, not pioneering). Keep the same facts and years and stay shorter than ${limit} characters.`
        if (p.kind === 'relation')
          return `It names a relation that does not exist in FINAL FACTS (${p.detail}). Rewrite it using ONLY relations listed in FINAL FACTS (natal relations, year or cycle relations, monthlyWindows), or drop the relation and describe the same feeling with a different real chart item. Keep the same years and stay shorter than ${limit} characters.`
        if (p.kind === 'promise')
          return `It makes a promise ("${p.detail}"). Rewrite it as a tendency ("tends to", "may", "the chart leans toward"), with no guarantee and no certainty, keeping the same facts and years and staying shorter than ${limit} characters.`
        if (p.kind === 'truth-bomb')
          return `Another Truth Bomb card already uses the same main chart item ('${p.detail}'). Pick a DIFFERENT chart item from FINAL FACTS, keep the "Truth Bomb: " prefix, and stay shorter than ${limit} characters.`
        if (p.kind === 'placeholder')
          return `It contains an unfinished marker ${p.detail}. Remove the marker. If a sentence is left incomplete, finish it naturally in the same voice with a concrete, chart-grounded line, no brackets, keeping the same facts and staying shorter than ${limit} characters.`
        if (p.kind === 'grade')
          return `It uses a grade word ("${p.detail}"). Rewrite it with no grade or rating word at all (never "Low", "Medium", "High", "rated", "scored"); describe a weaker stretch in plain life words such as "a time of consolidating" or "a time to build your base", keeping the same facts and years and staying shorter than ${limit} characters.`
        if (p.kind === 'month')
          return `It names a month that does not match the data (${p.detail}). Rewrite it so it names NO month at all (use plain words such as "in the coming months" or "later next year"), unless a month from this list fits what the card says: ${options.monthGuidance ?? 'none'}. Never write a range of months. Keep everything else and stay shorter than ${limit} characters.`
        if (p.kind === 'year')
          return `It uses a year that is not in the data for this section (${p.detail}). Rewrite it so it has NO year at all (describe the timing in plain words such as "a few years from now"), keeping everything else, in about the same length.`
        return `Another card in the same section already says the same thing. Say something NEW for this section from FINAL FACTS, shorter than ${limit} characters.`
      })
      .join(' ')

  const items: Array<{ index: number | string; section: string; text: string; problem: string }> = cards.map((c) => ({
    index: c.index,
    section: c.section,
    text: c.text,
    problem: describe(c),
  }))
  if (closingLetter) {
    const reasons: string[] = []
    if (closingLetter.tooLong)
      reasons.push(`This closing letter is too long. Shorten it to under ${CLOSING_LETTER_TARGET} characters, keep its warm flowing tone and the same facts, add nothing new, and make it end on a warm, complete final sentence.`)
    if (closingLetter.promise)
      reasons.push(`It makes a promise ("${closingLetter.promise}"). Rewrite that part as a tendency or a warm hope, with no guarantee, and keep the rest, the first-name opening, the three short paragraphs separated by a blank line, and a length between 700 and ${CLOSING_LETTER_TARGET} characters.`)
    items.push({
      index: 'closing',
      section: 'closing letter',
      text: closingLetter.text,
      problem: reasons.join(' '),
    })
  }

  for (const p of longPermissions) {
    items.push({
      index: `permission-${p.i}`,
      section: 'permission sentence',
      text: p.text,
      problem: `Too long. Rewrite it in at most ${PERMISSION_MAX_CHARS} characters, keep it starting with "You're allowed to" and keep the same idea.`,
    })
  }

  const repairModel = options.sectionsMode ? sectionsModel() : PAID_MODEL
  const result = await withThinkingFallback(
    thinkingConfigsFor(repairModel, THINK.paidLow),
    (thinkingConfig) =>
      generateText({
        model: repairModel,
        system: options.sectionsMode
          ? `${REPAIR_SYSTEM_PROMPT}\n- This report writes in plain everyday language: do NOT add Saju terms, stem-branch names or quoted chart names. Keep the concrete everyday scene and the sharp, specific voice of the original card.`
          : REPAIR_SYSTEM_PROMPT,
        prompt: `=== FINAL FACTS ===\n${JSON.stringify(finalFacts, null, 2)}\n${buildGuardBlock(finalFacts)}\n\n=== CARDS TO REWRITE (JSON) ===\n${JSON.stringify(items, null, 2)}\n\nRewrite ONLY these cards and return the JSON array [{"index", "text"}].`,
        maxOutputTokens: 6000,
        temperature: 0.3,
        providerOptions: thinkingOptionsFor(repairModel, thinkingConfig),
        abortSignal: AbortSignal.timeout(60000),
      }),
    repairModel,
  )

  const rewrites = new Map<string, string>()
  const start = result.text.indexOf('[')
  const end = result.text.lastIndexOf(']')
  if (start === -1 || end <= start) return rewrites
  let parsed: any
  try {
    parsed = JSON.parse(result.text.slice(start, end + 1))
  } catch {
    return rewrites
  }
  if (!Array.isArray(parsed)) return rewrites
  for (const entry of parsed) {
    const text = typeof entry?.text === 'string' ? entry.text.trim() : ''
    if (entry?.index === undefined || !text) continue
    rewrites.set(String(entry.index), text)
  }
  return rewrites
}

// 편지 마무리: 900자 이하로 두고, 잘라야 하면 900자 미만의 마지막 완결 문장에서 자른다. 콜론이나 "But here's the truth"로 끝나지 않게 한다.
function finalizeClosingLetter(text: string): string {
  let letter = text.trim()
  if (letter.length > CLOSING_LETTER_MAX) {
    let cut = -1
    for (const m of letter.matchAll(/[.!?]["'\u2019\u201D)]?(?=\s|$)/g)) {
      const end = (m.index ?? 0) + m[0].length
      if (end < CLOSING_LETTER_MAX) cut = end
      else break
    }
    letter = cut > 0 ? letter.slice(0, cut).trim() : letter.slice(0, CLOSING_LETTER_MAX - 1).trim()
  }
  const sentences = letter.match(/[^.!?]+[.!?]+["'\u2019\u201D)]*\s*|[^.!?]+$/g)?.map((s) => s.trim()) ?? [letter]
  while (sentences.length > 1) {
    const last = sentences[sentences.length - 1]
    const incomplete =
      !/[.!?]["'\u2019\u201D)]*$/.test(last) || /:$/.test(last) || /but here['\u2019]?s the truth\W*$/i.test(last)
    if (!incomplete) break
    sentences.pop()
  }
  return sentences.join(' ').trim()
}

// 편지 규칙 코드 검사 (프롬프트만으로는 모델이 계속 무시했다): 이름으로 시작, 500~1000자, 둘째 문장에 공감 표현.
const CLOSING_LETTER_MIN_CHECK = 500
const CLOSING_LETTER_MAX_CHECK = 1000
const EMPATHY_PATTERN =
  /\b(hard|heavy|tired|alone|lonely|carried|carrying|carry|struggl\w*|exhaust\w*|weigh\w*|weight|drain\w*|overwhelm\w*|pain\w*|ache\w*|difficult|tough|worn|weary|pressure|burden\w*|unseen|misunderstood|how long|how much|how many)\b|\?/i

function splitSentences(text: string): string[] {
  return (
    text
      .replace(/\s+/g, ' ')
      .trim()
      .match(/[^.!?]+[.!?]+["'\u2019\u201D)]*|[^.!?]+$/g)
      ?.map((s) => s.trim())
      .filter(Boolean) ?? []
  )
}

// skipEmpathy: 이름을 코드로 붙여 고친 편지는 문장 순서가 달라질 수 있으니 "둘째 문장 공감" 검사로 거절하지 않는다.
function findClosingLetterIssue(letter: string, firstName: string, skipEmpathy = false): string | null {
  const text = letter.trim()
  if (!text) return 'letter is empty'
  if (!text.startsWith(`${firstName},`)) return `does not start with "${firstName},"`
  if (text.length < CLOSING_LETTER_MIN_CHECK || text.length > CLOSING_LETTER_MAX_CHECK) {
    return `length ${text.length} is outside ${CLOSING_LETTER_MIN_CHECK}-${CLOSING_LETTER_MAX_CHECK}`
  }
  if (skipEmpathy) return null
  const second = splitSentences(text)[1]
  if (!second || !EMPATHY_PATTERN.test(second)) return 'second sentence has no feeling or acknowledgement'
  return null
}

// 편지를 3개의 짧은 문단(빈 줄로 구분)으로 나눈다: 이름+본질+공감 / 잘될 이유+방향+당부 / 밝은 마무리.
function formatLetterParagraphs(letter: string): string {
  const sentences = splitSentences(letter)
  const n = sentences.length
  if (n < 3) return letter.trim()
  const head = n >= 4 ? 2 : 1
  const tail = n >= 7 ? 2 : 1
  return [
    sentences.slice(0, head).join(' '),
    sentences.slice(head, n - tail).join(' '),
    sentences.slice(n - tail).join(' '),
  ].join('\n\n')
}

const LETTER_REPAIR_SYSTEM_PROMPT = `You rewrite ONE closing letter of a Saju (Four Pillars) report, spoken by the Gumiho (a warm, perceptive nine-tailed fox spirit) to the reader. Plain English, Latin script only, no markdown, no quotes around the letter.
Rules:
- Start exactly with "<FirstName>," (the first name you are given, followed by a comma).
- Use five parts, in this order: (1) the name plus ONE vivid image of their chart; (2) ONE empathic sentence about how hard it has been, written fresh for this chart (never a stock line; it may be a gentle question); (3) 2-3 concrete chart facts from FINAL FACTS or the Truth Bomb themes showing why they are bound to do well; (4) where to put their effort plus one gentle mention of a real blind spot, once and early, never in the last sentence; (5) the final sentence is a warm, bright closing line, never a warning, instruction or blind spot.
- The SECOND sentence of the letter must be the empathic one.
- Never contradict FINAL FACTS (especially the strength rule and the cycle years/ages) or the Truth Bomb themes. Do not invent facts.
- 650 to 850 characters including spaces. Exactly 3 short paragraphs separated by one blank line: paragraph 1 = name + image + empathy; paragraph 2 = why they will do well + direction + reminder; paragraph 3 = the bright closing.
- No signature, no "Your Gumiho", no sign-off. End on a complete sentence.
Return ONLY the letter text.`

async function repairClosingLetter(
  letter: string,
  firstName: string,
  reason: string,
  finalFacts: any,
  truthBombs: string[],
): Promise<string> {
  const result = await withThinkingFallback(
    THINK.paidLow,
    (thinkingConfig) =>
      generateText({
        model: PAID_MODEL,
        system: LETTER_REPAIR_SYSTEM_PROMPT,
        prompt: `FirstName: ${firstName}\nStart with: "${firstName},"\nWhat was wrong with the current letter: ${reason}\n\n=== FINAL FACTS ===\n${JSON.stringify(finalFacts, null, 2)}\n\n=== TRUTH BOMB THEMES (already in the report, do not contradict) ===\n${truthBombs.join('\n')}\n\n=== CURRENT LETTER (may be empty or flawed; reuse its true facts, rewrite the rest) ===\n${letter}\n\nWrite the corrected letter now.`,
        maxOutputTokens: 2000,
        temperature: 0.4,
        providerOptions: googleThinking(thinkingConfig),
        abortSignal: AbortSignal.timeout(45000),
      }),
    PAID_MODEL,
  )
  return result.text
    .trim()
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/\s*```$/, '')
    .replace(/^["\u201C]|["\u201D]$/g, '')
    .trim()
}

// ---------------------------------------------------------------------------------------------
// v26a: 2단계 생성. 1단계는 읽기 노트(고객에게 보이지 않음), 2단계는 노트만 보고 카드 JSON을 쓴다.
// ---------------------------------------------------------------------------------------------
type ThinkingLevel = 'low' | 'medium' | 'high'

// 모델이 thinkingLevel 설정을 받지 않으면 thinkingBudget 으로 한 번 더 시도한다. 시간 초과/중단은 그대로 던진다.
async function generateStage(args: {
  system: string
  prompt: string
  maxOutputTokens: number
  levels: ThinkingLevel[]
  timeoutMs: number
}) {
  const configs: Array<Record<string, unknown>> = [
    ...args.levels.map((thinkingLevel) => ({ thinkingLevel })),
    { thinkingBudget: 2048 },
  ]
  let lastError: unknown
  for (const thinkingConfig of configs) {
    try {
      return await generateText({
        model: STAGE_MODEL,
        system: args.system,
        prompt: args.prompt,
        maxOutputTokens: args.maxOutputTokens,
        temperature: 0,
        providerOptions: { google: { thinkingConfig: thinkingConfig as any } },
        abortSignal: AbortSignal.timeout(args.timeoutMs),
      })
    } catch (error) {
      lastError = error
      const message = error instanceof Error ? `${error.name} ${error.message}` : String(error)
      if (/timeout|abort/i.test(message)) throw error
      console.warn('[v0] stage call failed with config', JSON.stringify(thinkingConfig), message.slice(0, 200))
    }
  }
  throw lastError
}

// v26b: 2단계 카드를 3개의 병렬 generateObject 호출로 나눈다 (섹션 1-3 = 카드 1-32, 4-6 = 33-65, 7-9 = 66-96 + 편지 + 허락 문장).
const SECTION_CARD_COUNTS = [10, 11, 11, 11, 11, 11, 10, 11, 10]
const CARD_PARTS = [
  { from: 0, to: 3, label: 'cards 1-32' },
  { from: 3, to: 6, label: 'cards 33-65' },
  { from: 6, to: 9, label: 'cards 66-96 + closing letter + permissions' },
]

const cardSectionSchema = z.object({
  sectionNumber: z.string(),
  sectionTitle: z.string(),
  cards: z.array(z.object({ content: z.string() })),
})
const cardPartSchema = z.object({
  mainFacts: z.array(cardSectionSchema),
  closingLetter: z.string().optional(),
  permissions: z.array(z.string()).optional(),
})

function buildPartInstruction(partIdx: number): string {
  const { from, to } = CARD_PARTS[partIdx]
  const isLast = partIdx === CARD_PARTS.length - 1
  const sections = SECTION_CARD_COUNTS.slice(from, to)
  const total = sections.reduce((a, b) => a + b, 0)
  const nums = Array.from({ length: to - from }, (_, i) => String(from + i + 1).padStart(2, '0'))
  return `\n\n=== PARALLEL PART ${partIdx + 1} OF ${CARD_PARTS.length} (overrides the "generate all 96" line above) ===
Write ONLY sections ${nums.join(', ')}: "mainFacts" must contain exactly ${to - from} section objects with ${sections.join(', ')} cards in that order (${total} cards). ${
    isLast
      ? 'ALSO write "closingLetter" and "permissions" (exactly 3).'
      : 'Do NOT write "closingLetter" or "permissions"; another writer does it.'
  } The other sections are written at the same time by other writers from the same notes, so never refer to them.
${
  partIdx === 1
    ? 'You own the three REQUIRED sentences of the free page, the love-peak sentence and the pet sentence: write all of them in your sections.'
    : 'Do NOT write the REQUIRED free-page sentences, the love-peak sentence or the pet sentence; another writer places them.'
}`
}

async function generateCardPart(args: { system: string; user: string; partIdx: number; timings: Record<string, number> }) {
  const { from, to, label } = CARD_PARTS[args.partIdx]
  const isLast = args.partIdx === CARD_PARTS.length - 1
  const expected = SECTION_CARD_COUNTS.slice(from, to)
  const start = Date.now()
  const configs: Array<Record<string, unknown>> = [{ thinkingLevel: 'low' }, { thinkingLevel: 'medium' }, { thinkingBudget: 2048 }]
  let lastError: unknown
  for (const thinkingConfig of configs) {
    try {
      const result = await generateObject({
        model: STAGE_MODEL,
        schema: cardPartSchema,
        system: args.system,
        prompt: args.user + buildPartInstruction(args.partIdx),
        maxOutputTokens: 16000,
        temperature: 0,
        providerOptions: { google: { thinkingConfig: thinkingConfig as any } },
        abortSignal: AbortSignal.timeout(150_000),
      })
      const obj = result.object
      const counts = obj.mainFacts.map((s) => s.cards.length)
      if (counts.length !== expected.length || counts.some((c, i) => c !== expected[i])) {
        throw new Error(`part ${args.partIdx + 1} card counts ${counts.join(',')} != ${expected.join(',')}`)
      }
      if (isLast && (!obj.closingLetter || !obj.closingLetter.trim())) throw new Error('part 3 missing closingLetter')
      args.timings[label] = Date.now() - start
      return { object: obj, usage: result.usage, finishReason: result.finishReason }
    } catch (error) {
      lastError = error
      const message = error instanceof Error ? `${error.name} ${error.message}` : String(error)
      if (/timeout|abort/i.test(message)) throw error
      console.warn(`[v0] card part ${args.partIdx + 1} failed with config`, JSON.stringify(thinkingConfig), message.slice(0, 200))
    }
  }
  throw lastError
}

async function generateCardsParallel(system: string, user: string, timings: Record<string, number>) {
  const parts = await Promise.all(CARD_PARTS.map((_, partIdx) => generateCardPart({ system, user, partIdx, timings })))
  const last = parts[parts.length - 1].object
  const text = JSON.stringify({
    mainFacts: parts.flatMap((p) => p.object.mainFacts),
    closingLetter: last.closingLetter ?? '',
    permissions: last.permissions ?? [],
  })
  const sum = (key: 'inputTokens' | 'outputTokens') => parts.reduce((n, p) => n + (((p.usage as any)?.[key] as number) ?? 0), 0)
  return {
    text,
    finishReason: 'stop' as const,
    usage: { inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens') },
    providerMetadata: undefined as any,
  }
}

// 편지는 "<FirstName>,"으로 시작해야 한다. 아니면 이름을 앞에 붙이고 다음 단어의 첫 글자를 소문자로 바꾼다("I"는 그대로).
function ensureLetterFirstName(letter: string, firstName: string): { text: string; repaired: boolean } {
  const text = letter.trim()
  if (!text || !firstName || text.startsWith(`${firstName},`)) return { text, repaired: false }
  const body = text.replace(/^[A-Za-z\u00C0-\u024F'-]{1,30},\s*/, (m) => (m.trim().slice(0, -1).toLowerCase() === firstName.toLowerCase() ? '' : m))
  const lowered = body.replace(/^([A-Z])([a-z']*)/, (m, first: string, rest: string) => (m === 'I' || /^I['\u2019]/.test(m + rest) ? m : first.toLowerCase() + rest))
  return { text: `${firstName}, ${lowered}`, repaired: true }
}

const GUARD_PATCH_SYSTEM = `You fix single sentences inside private reading notes for a Saju report. For each numbered sentence you get the rule it breaks. Rewrite ONLY that sentence so it follows the rule, keeping the same chart items, years, names and warm tone, and about the same length. Do not add new facts. English only, no Korean or Chinese characters. Reply with a JSON array only, no markdown: [{"index": 1, "text": "..."}].`

// 가드에 걸린 문장만 작은 호출로 고쳐 끼워 넣는다. 실패하면 null (호출한 쪽이 전체 재생성으로 넘어간다).
async function patchGuardSentences(text: string, hits: GuardHit[]): Promise<string | null> {
  const targets = hits.slice(0, 12)
  const items = targets.map((h, i) => `${i + 1}. RULE: ${h.fix}\nSENTENCE: ${h.sentence.trim()}`).join('\n\n')
  const result = await generateStage({
    system: GUARD_PATCH_SYSTEM,
    prompt: items,
    maxOutputTokens: 2000,
    levels: ['low'],
    timeoutMs: 30_000,
  })
  const json = result.text.match(/\[[\s\S]*\]/)?.[0]
  if (!json) return null
  const parsed = JSON.parse(json) as Array<{ index: number; text: string }>
  let patched = text
  let applied = 0
  for (const entry of [...parsed].sort((a, b) => b.index - a.index)) {
    const hit = targets[entry.index - 1]
    const replacement = stripCjkDeep(String(entry.text ?? '').trim())
    if (!hit || !replacement || replacement.length > hit.sentence.length * 2 + 100) continue
    const lead = hit.sentence.match(/^\s*/)?.[0] ?? ''
    const trail = hit.sentence.match(/\s*$/)?.[0] ?? ''
    patched = patched.slice(0, hit.start) + lead + replacement + trail + patched.slice(hit.end)
    applied++
  }
  return applied > 0 ? patched : null
}

type NotesStageResult =
  | { ok: true; notes: string; monthlyWindows: unknown; englishChart: unknown; finalFactsForPrompt: unknown; romanceFactsForPrompt: unknown; decadeSummary: unknown; freeFactsForPrompt: unknown; attempts: number; issues: string[] }
  | { ok: false; reason: string }

async function runNotesStage(a: {
  displayName: string
  gender: 'male' | 'female'
  birthDate: string
  birthCountry: string
  reportYear: number
  birthYear?: number
  sajuData: any
  sajuForPrompt: any
  finalFacts: any
  romanceFacts: any
  freeFacts: unknown
  freeInterpretation: string
}): Promise<NotesStageResult> {
  let inputs: ReturnType<typeof buildGumihoInputs>
  let decadeSummary: unknown
  let lookBacks: ReturnType<typeof buildLookBacks> = null
  try {
    inputs = buildGumihoInputs({
      sajuForPrompt: a.sajuForPrompt,
      finalFacts: a.finalFacts,
      romanceFacts: a.romanceFacts,
      saju: a.sajuData,
      gender: a.gender,
      nowYear: a.reportYear,
      birthYear: a.birthYear,
    })
    decadeSummary = stripCjkDeep(buildDecadeSummary(a.sajuData?.decadeFortune, a.finalFacts?.luckCycles, a.reportYear, a.birthYear))
    try {
      lookBacks = buildLookBacks(a.sajuData, a.gender, a.birthYear, a.reportYear)
    } catch (e) {
      console.error('[v0] lookBacks failed (continuing without):', e)
      lookBacks = null
    }
  } catch (e) {
    return { ok: false, reason: `inputs failed: ${e instanceof Error ? e.message : String(e)}` }
  }

  const freeFactsForPrompt = stripCjkDeep(a.freeFacts)
  const prompt = buildNotesUserPrompt({
    displayName: a.displayName,
    gender: a.gender,
    birthDate: a.birthDate,
    birthCountry: a.birthCountry,
    reportYear: a.reportYear,
    todayISO: new Date().toISOString().slice(0, 10),
    englishChart: inputs.sajuForPrompt,
    finalFacts: inputs.finalFacts,
    romanceFacts: inputs.romanceFacts,
    decadeSummary,
    monthlyWindows: inputs.monthlyWindows,
    freeFacts: freeFactsForPrompt,
    freeInterpretation: stripCjkDeep(a.freeInterpretation),
    guardBlock: buildGuardBlock(inputs.finalFacts),
    lookBacks,
  })

  const checkCtx = {
    allowedYears: new Set<number>([
      ...inputs.allowedYears,
      ...[lookBacks?.career?.year, ...(lookBacks?.loves ?? []).map((l) => l.year)].flatMap((y) => (y ? [y, y + 1] : [])),
    ]),
    strengthGrade: a.finalFacts?.strength?.grade,
    birthYear: a.birthYear,
  }

  // 한 번 만들고, 가드에 걸린 문장은 그 문장만 고친다. 그래도 남는 문제가 있으면 전체 재생성은 최대 한 번(마지막 수단).
  const levels: ThinkingLevel[] = ['medium', 'low']
  const generateNotes = async (label: string) => {
    const started = Date.now()
    const result = await generateStage({ system: NOTES_SYSTEM_PROMPT, prompt, maxOutputTokens: 12000, levels, timeoutMs: NOTES_TIMEOUT_MS })
    if (result.finishReason === 'length') throw new Error('notes truncated (finishReason: length)')
    const text = stripCjkDeep(result.text.trim())
    const issues = checkNotes(text, checkCtx)
    console.log(`[v0] notes ${label}: ${text.length} chars in ${Date.now() - started}ms, issues: ${issues.join(' | ') || 'none'}`)
    return { text, issues }
  }

  let best: { text: string; issues: string[] } | null = null
  let attempts = 0
  let patched = false
  try {
    attempts++
    best = await generateNotes('attempt 1')
  } catch (e) {
    console.warn('[v0] notes attempt 1 failed:', e instanceof Error ? e.message : e)
  }

  if (best && best.issues.some((x) => x.startsWith('guard:'))) {
    const patchStart = Date.now()
    try {
      const hits = findGuardHits(best.text)
      const fixed = hits.length ? await patchGuardSentences(best.text, hits) : null
      if (fixed) {
        const issues = checkNotes(fixed, checkCtx)
        console.log(`[v0] notes guard patch: ${hits.length} sentence(s) in ${Date.now() - patchStart}ms, issues: ${issues.join(' | ') || 'none'}`)
        if (issues.length <= best.issues.length) {
          best = { text: fixed, issues }
          patched = true
        }
      } else {
        console.warn(`[v0] notes guard patch produced no change (${Date.now() - patchStart}ms)`)
      }
    } catch (e) {
      console.warn('[v0] notes guard patch failed:', e instanceof Error ? e.message : e)
    }
  }

  if (!best || best.issues.length > 0) {
    try {
      attempts++
      const retry = await generateNotes('full regeneration (last resort)')
      if (!best || retry.issues.length < best.issues.length) best = retry
    } catch (e) {
      console.warn('[v0] notes regeneration failed:', e instanceof Error ? e.message : e)
    }
  }
  if (!best) return { ok: false, reason: 'notes generation failed' }
  if (patched) console.log('[v0] notes: guard issues fixed by targeted patch')
  if (best.issues.includes('too short')) return { ok: false, reason: 'notes too short' }

  return {
    ok: true,
    notes: best.text,
    monthlyWindows: inputs.monthlyWindows,
    englishChart: inputs.sajuForPrompt,
    finalFactsForPrompt: inputs.finalFacts,
    romanceFactsForPrompt: inputs.romanceFacts,
    decadeSummary,
    freeFactsForPrompt,
    attempts,
    issues: best.issues,
  }
}

// 새 섹션 파이프라인용 입력. runNotesStage 의 앞부분(입력 만들기)과 같고 노트 생성은 하지 않는다.
function prepareSectionInputs(a: {
  displayName: string
  gender: 'male' | 'female'
  birthDate: string
  birthCountry: string
  reportYear: number
  birthYear?: number
  sajuData: any
  sajuForPrompt: any
  finalFacts: any
  romanceFacts: any
  freeFacts: unknown
  freeInterpretation: string
}): SectionInputs {
  const inputs = buildGumihoInputs({
    sajuForPrompt: a.sajuForPrompt,
    finalFacts: a.finalFacts,
    romanceFacts: a.romanceFacts,
    saju: a.sajuData,
    gender: a.gender,
    nowYear: a.reportYear,
    birthYear: a.birthYear,
  })
  const decadeSummary = stripCjkDeep(buildDecadeSummary(a.sajuData?.decadeFortune, a.finalFacts?.luckCycles, a.reportYear, a.birthYear))
  let lookBacks: ReturnType<typeof buildLookBacks> = null
  try {
    lookBacks = buildLookBacks(a.sajuData, a.gender, a.birthYear, a.reportYear)
  } catch (e) {
    console.error('[v0] lookBacks failed (continuing without):', e)
  }
  return {
    displayName: a.displayName,
    gender: a.gender,
    birthDate: a.birthDate,
    birthCountry: a.birthCountry,
    birthYear: a.birthYear,
    reportYear: a.reportYear,
    todayISO: new Date().toISOString().slice(0, 10),
    englishChart: inputs.sajuForPrompt,
    finalFacts: inputs.finalFacts,
    romanceFacts: inputs.romanceFacts,
    decadeSummary,
    monthlyWindows: inputs.monthlyWindows,
    freeFacts: stripCjkDeep(a.freeFacts),
    freeInterpretation: stripCjkDeep(a.freeInterpretation),
    lookBacks,
    natalProfile: (() => { try { return buildNatalProfile(a.sajuData) } catch (e) { console.error('[v0] natalProfile failed (continuing without):', e); return undefined } })(),
    familyChildhood: (() => { try { return buildFamilyChildhood(a.sajuData) } catch (e) { console.error('[v0] familyChildhood failed (continuing without):', e); return null } })(),
    careerLean: inputs.careerLean,
    guardBlock: buildGuardBlock(inputs.finalFacts),
    requiredSentences: buildRequiredSentenceList(inputs.finalFacts, a.reportYear),
  }
}

// 같은 서버 인스턴스 안에서의 중복 생성 방지용 (submissionId → 시작 시각). 인스턴스가 다르면 막지 못하는 약한 안전장치.
const IN_FLIGHT_WINDOW_MS = 6 * 60 * 1000
const inFlightGenerations = new Map<string, number>()

export async function POST(request: Request) {
  const t0 = Date.now()
  const logTiming = (step: string, extra?: Record<string, unknown>) =>
    console.log('[v0] timing', { step, ms: Date.now() - t0, ...extra })
  let lockedSubmissionId: string | null = null

  try {
    const { submissionId } = await request.json()

    if (!submissionId) {
      return NextResponse.json({ error: 'submissionId is required' }, { status: 400 })
    }

    const supabase = await createClient()

    // 1. 결제 확인
    const { data: payment, error: paymentError } = await supabase
      .from('payments')
      .select('id, status')
      .eq('submission_id', submissionId)
      .eq('status', 'completed')
      .limit(1)
      .maybeSingle()

    logTiming('db:payment')

    if (paymentError || !payment) {
      return NextResponse.json({ error: 'Payment required' }, { status: 403 })
    }

    // 2. 기존 유료 레포트 확인 (section_key='paid_full'만 유효한 캐시)
    const { data: existingPaidReport } = await supabase
      .from('reports')
      .select('facts, hidden_cards')
      .eq('submission_id', submissionId)
      .eq('section_key', 'paid_full')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    logTiming('db:cache')

    if (existingPaidReport?.facts && Array.isArray(existingPaidReport.facts) && existingPaidReport.facts.length > 5) {
      console.log('[v0] Paid report already exists (paid_full), returning cached version')
      return NextResponse.json({
        facts: existingPaidReport.facts,
        closingLetter: existingPaidReport.hidden_cards?.closingLetter || '',
        permissions: existingPaidReport.hidden_cards?.permissions || [],
        orb: existingPaidReport.hidden_cards?.orb || null,
        cached: true
      })
    }

    // 2-1. 같은 인스턴스에서 최근 6분 안에 시작된 생성이 있으면 새로 시작하지 않는다.
    const startedAt = inFlightGenerations.get(submissionId)
    if (startedAt && Date.now() - startedAt < IN_FLIGHT_WINDOW_MS) {
      console.log('[v0] Generation already in progress for this submission, returning 202')
      return NextResponse.json({ status: 'generating' }, { status: 202 })
    }
    inFlightGenerations.set(submissionId, Date.now())
    lockedSubmissionId = submissionId

    // 3. submission 데이터 조회 (사주 데이터)
    const { data: submission, error: submissionError } = await supabase
      .from('submissions')
      .select('*')
      .eq('id', submissionId)
      .single()

    logTiming('db:submission')

    if (submissionError || !submission) {
      return NextResponse.json({ error: 'Submission not found' }, { status: 404 })
    }

    // 4. 무료 레포트 조회 (여러 섹션 rows로 저장되어 있음)
    const { data: freeReports, error: freeReportError } = await supabase
      .from('reports')
      .select('facts, context_interpretation')
      .eq('submission_id', submissionId)
      .eq('is_free', true)

    logTiming('db:freeReports')

    if (freeReportError || !freeReports || freeReports.length === 0) {
      return NextResponse.json({ error: 'Free report not found. Please generate free report first.' }, { status: 404 })
    }

    // 여러 섹션의 facts를 하나로 합치기
    const freeFacts = freeReports.flatMap(r => Array.isArray(r.facts) ? r.facts : []) as Fact[]
    const contextInterpretation = freeReports.find(r => r.context_interpretation)?.context_interpretation || ''

    console.log(`[v0] Found ${freeReports.length} free report sections, total ${freeFacts.length} free facts`)

    // 저장된 decadeFortune 은 옛 계산(시작 연도 1년 오차)일 수 있으므로 신뢰하지 않고 항상 다시 계산한다.
    const birthYear0 = Number(String(submission.birth_date).slice(0, 4)) || undefined
    submission.saju_data = refreshDecadeFortune(submission.saju_data, submission.gender === 'female' ? 'female' : 'male', birthYear0)

    // 한글 이름은 CJK 정리 단계에서 지워지므로 프롬프트에는 로마자 표기를 사용한다.
    const displayName = hasCJK(submission.name || '') ? romanizeName(submission.name) : (submission.name || 'friend')

    console.log('[v0] Generating 96 paid facts')
    console.log('[v0] Context injection summary:')
    console.log('[v0] - Saju data fields:', Object.keys(submission.saju_data || {}).length)
    console.log('[v0] - Context interpretation length:', contextInterpretation.length, 'chars')
    console.log('[v0] - Free facts count:', freeFacts?.length || 0)

    const reportYear = Math.max(new Date().getFullYear(), 2026)
    const reportGender: 'male' | 'female' = submission.gender === 'female' ? 'female' : 'male'

    const birthYear = Number(String(submission.birth_date).slice(0, 4)) || undefined

    let romanceFacts: any = null
    try {
      if (submission.saju_data?.expert) {
        romanceFacts = buildRomanceFacts(submission.saju_data, reportGender, reportYear, birthYear)
      }
    } catch (e) {
      console.error('[v0] romanceFacts build failed (continuing without):', e)
    }

    let sajuForPrompt: any = submission.saju_data
    let finalFacts: any = null
    try {
      const built = buildPaidContext(submission.saju_data, reportGender, reportYear, birthYear)
      sajuForPrompt = built.sajuForPrompt
      finalFacts = built.finalFacts
    } catch (e) {
      console.error('[v0] buildPaidContext failed (falling back to raw saju_data):', e)
    }

    // 새 섹션 파이프라인은 CAREER_V31 환경 변수와 상관없이 커리어 계산기(v3.1) 결과를 쓴다.
    if (PIPELINE === 'sections' && finalFacts && !finalFacts.career) {
      try {
        finalFacts.career = buildCareerFacts(submission.saju_data)
      } catch (e) {
        console.error('[v0] buildCareerFacts failed (sections pipeline continues without):', e)
      }
    }

    // 커리어 전환 해: 관성(직장·직위) 또는 재성(돈·성과)이 유리하게 들어오는 가장 가까운 해 (decadeFortune.careerYears).
    // 없으면 대운 교체 해(changesInYear)로 대신한다. 무료 페이지 💼 문장의 "20xx"를 채우는 값.
    if (finalFacts) {
      try {
        const decades: any[] = sajuForPrompt?.decadeFortune?.decades ?? submission.saju_data?.decadeFortune?.decades ?? []
        const upcoming = decades
          .flatMap((d) => d?.careerYears ?? [])
          .filter((y: any) => Number(y?.year) >= reportYear)
          .sort((a: any, b: any) => a.year - b.year)
        // 8년 안의 유리한 해가 있으면 그 해, 없으면 가장 가까운 커리어 해(부담이 오는 해도 변화의 해다)
        const pick = upcoming.find((y: any) => y.polarity === 'favorable' && y.year <= reportYear + 8) ?? upcoming[0]
        // v3.1 엔진이 있으면 "열리는 구간(openingYears)"의 첫 해를 쓴다. 단일 최고의 해는 말하지 않는다.
        const opening: number[] = (finalFacts.career?.timing?.openingYears ?? []).filter((y: unknown) => typeof y === 'number' && (y as number) >= reportYear).sort((a: number, b: number) => a - b)
        if (opening.length > 0) {
          finalFacts.careerShiftYear = { year: opening[0], age: birthYear ? opening[0] - birthYear : undefined, basis: 'career-opening', polarity: 'favorable', openingYears: opening }
        } else if (pick) finalFacts.careerShiftYear = { year: pick.year, age: pick.age, basis: 'career-year', polarity: pick.polarity, reason: pick.reason }
        else if (finalFacts.luckCycles?.changesInYear) finalFacts.careerShiftYear = { year: finalFacts.luckCycles.changesInYear, basis: 'luck-cycle-change' }
      } catch (e) {
        console.error('[v0] careerShiftYear failed (continuing without):', e)
      }
    }

    const lovePeakData = finalFacts?.lovePeak
    const lovePeakTeaserYear: number | string =
      lovePeakData?.peak && (lovePeakData.peak.status === 'future' || lovePeakData.peak.status === 'this year')
        ? lovePeakData.peak.year
        : lovePeakData?.upcomingPeak?.year ?? lovePeakData?.peak?.year ?? '20xx'

    // v26a: 카드 프롬프트(2단계)와 레거시 프롬프트가 같은 구조 블록을 공유한다. 내용은 기존 그대로.
    const structureBlock = `SECTION TITLES (the Nine Tails). Use exactly these titles as "sectionTitle", in this order:
${TAILS.map((t) => `${String(t.n).padStart(2, '0')}. ${t.title}`).join('\n')}

Then, APPEND the closing letter as a single string field named "closingLetter", and the 3 permission sentences as an array of strings named "permissions".

FINAL JSON STRUCTURE (single valid JSON object):
{
  "mainFacts": [
    {
      "sectionNumber": "01",
      "sectionTitle": "${TAILS[0].title}",
      "cards": [
        { "content": "First insight about their core energy..." },
        { "content": "" },
        { "content": "" },
        { "content": "" },
        { "content": "" },
        { "content": "" },
        { "content": "" },
        { "content": "" },
        { "content": "" },
        { "content": "" }
      ]
    },
    ... (repeat this EXACT structure for all 9 sections — 10 cards for sections 01/07/09, 11 cards
    for sections 02/03/04/05/06/08 with the 8th card being that section's Truth Bomb.)
  ],
  "closingLetter": "[700-900 characters, a letter from the Gumiho ending on a confident, complete final sentence, with NO signature, following the CLOSING LETTER RULE above]",
  "permissions": ["You're allowed to ...", "You're allowed to ...", "You're allowed to ..."]
}

Generate the 96 main facts, the closingLetter and the 3 permissions now as a single JSON object.`

    // 5. Gemini에 전체 context 주입
    const userPrompt = `
=== CUSTOMER SAJU DATA ===
Name: ${displayName}
Gender: ${submission.gender}
Birth Date: ${submission.birth_date}
Birth Country: ${submission.birth_country}

Four Pillars (四柱):
${JSON.stringify(sajuForPrompt, null, 2)}

=== FINAL FACTS (code-computed, authoritative) ===
${JSON.stringify(finalFacts, null, 2)}
These values override anything else in this prompt and any older field. Never recompute strength, Useful God, luck cycles, or stars yourself. The strength score is out of 120, never write it as a percentage.
${buildGuardBlock(finalFacts)}

=== PRE-COMPUTED DECADE FORTUNE (decadeFortune) — SILENT GROUNDING CONTEXT ONLY, DO NOT OUTPUT ===
This is the saju_data.decadeFortune object, left out of the Four Pillars JSON above so it is not duplicated.
Every decade's score (상/중/하) and candidate years below are final and already computed — you do NOT
recalculate them and you do NOT output any card or section based on this object directly. Its only
purpose is to keep sections 04, 07, and 09 tonally consistent (see the CROSS-SECTION CONSISTENCY RULE
below) with whichever decade covers "now" and "the next 10 years" for this customer.
${JSON.stringify(submission.saju_data?.decadeFortune, null, 2)}

=== PRE-COMPUTED ROMANCE FACTS (romanceFacts) — GROUNDING FOR SECTION 06 ONLY ===
These are final, code-computed facts (spouse palace, current luck cycle and the next 3 years' annual-luck interactions with the spouse palace / Day Master). Do not recalculate them and never invent a relationship or year that is not listed here.
${JSON.stringify(romanceFacts, null, 2)}

=== INTERNAL KEYWORD SKELETON (from Stage 1, background only) ===
Never quote this; if it conflicts with FINAL FACTS, FINAL FACTS win.
${contextInterpretation}

=== FREE 3 FACTS ALREADY PROVIDED (DO NOT REPEAT) ===
${JSON.stringify(freeFacts, null, 2)}

=== YOUR TASK ===
Based on all the context above, generate 96 NEW facts that:
1. Expand deeply on the themes introduced in the 3 free facts
2. Never contradict or repeat the free facts
3. Maintain narrative consistency with the established "Life Persona"
4. Cover all 9 premium themes — sections 01, 07, 09 get 10 facts each; sections 02, 03, 04, 05, 06, 08
   get 11 facts each (10 regular + 1 "Truth Bomb" card, see the TRUTH BOMB CARD rule below)
5. NEVER wrap any word or phrase in ** markdown bold markers, anywhere in any card or the closing
   letter — not around years ("2031"), not around phrases ("career growth"), not around anything. The
   renderer displays these fields as plain text, so a literal "**" would show up as two asterisk
   characters on the page. If you want to emphasize a year or phrase, just write it in plain text with
   no wrapping characters at all. Never write an actual Chinese hanja or Korean Hangul character anywhere in
   any of the 96 cards or the closing letter (no 土/火/水/金/木, no 己/甲/etc., no Hangul) — the output
   must be 100% Latin script.

STYLE OF TERMS (strict, applies to all 96 cards and the closing letter):
- All data you receive about stars, patterns, luck cycles, grades and ganzi is already in English / romanized form. Never copy Hangul or Hanja.
- Write Saju terms as plain words: Hurting Officer energy, the Direct Seal pattern, your Wonjin. Do NOT wrap ten gods, patterns, grades or ganzi in parentheses.
- Put a stem-branch name in single quotes: the year 2026 'Byeong-O', your 'Gyeong-In' luck cycle, the 'Mi-Ja Wonjin' between your Year and Day branches.
- Use parentheses ONLY to explain a term that a non-Korean reader would not understand, once per term in the whole report, in the form Term (short plain-English explanation), e.g. Daewoon (10-year luck cycle), Gyo-un-gi (transition period), Gongmang (void), Yongsin (Useful God). Never put only a term inside parentheses, and never use " - " inside them.
- Never write the strength as a percentage.
- When naming a luck cycle or Gyo-un-gi, cite the years from finalFacts.luckCycles (yearsActive, changesInYear). If you give ages, use internationalAges only.

OUTPUT FORMAT:
Key Point: Write as a warm, clear and calm wise friend who is honest about the facts, ultimately delivering a core message of warmth, comfort, and practical solutions. No slang: never use internet or Gen-Z slang (e.g. "no cap", "lowkey", "it's giving", "main character energy", "vibe", "slay", "bestie"). Bridge the data with empathy.

IMPORTANT: Use the customer's name ${displayName} ONLY in Card 1, the final card, and the closing letter to make it personal. Do NOT use the name in any other card — except in Card 1, the final card, and the closing letter.
Example: the first card starts with "Hey ${displayName}," and the last card starts with "${displayName}, remember that..."

01. The Core Aura: Your 4 Pillars Unlocked 
* Focus: The essence of the Day Master and the Independence Index (Strength/Weakness).
* Data: Elemental traits of the Day Master + Relationship with the Month Branch (Seasonality/Deuk-ryeong) + Overall energy balance stats.
* Analysis of the fundamental temperament of the Saju and the "Base Camp" of life. It is best to identify which characters surround the customer's Day Master and represent them through metaphors in nature. Then, weave a story by capturing important characteristics of what those characters mean and how they manifest in life. For example, the following type of interpretation is preferred flow ; : "{{name}}, your chart is actually so fascinating. You are basically the soil of a field in a hot, dry summer, but you're literally surrounded by a massive ocean of water (even 3 letters) Since you have to handle and control all this water solo, the difficulty level of your life is definitely not 'Easy Mode,' but it’s a high-risk, high-reward structure where the payoff for winning is absolutely massive. In Saju terms, your Day Master, Gi-to, is rooted in the Mi-to of your same earthly branch, giving you insane self-reliance. However, because the 'Wealth' element (Water) is so overwhelming, there’s a strong 'Jae-Da-Sin-Yak' (Overwhelming Wealth, Weak Self) vibe going on. On top of that, you've got the 'Zi-Mi Wonjin-Sal' (Resentment/Clash) sitting between your Year and Day pillars, which means your sensitivity and intuition are both cranked up to 100. I was low-key worried your soil might get washed away by all that water, but thankfully, the Mi-to Earth in your Day Branch acts like a sturdy levee, giving you a top-tier ability to flip any crisis into an opportunity. If I were to give you a real-talk tip for 'unlocking your luck,' the key is to not get swept away by emotional waves. Instead of overreacting to your surroundings or what others say, just push through with your own 'My Way' energy. For Gi-to day master, having a lot of water means you have both flexibility and wealth. But to actually bottle up all this water, you must build a solid dam—meaning you need to level up your specs through self-development or getting certified. That’s the only way you’ll truly own all the money and opportunities flowing your way.")

* The first four cards of this section are special, and each must open with something specific to THIS chart (never a generic Day Master description):
  - Card 1 "Your chart in one line": one memorable identity sentence for THIS chart (a nickname plus why), built from the Day Master, the season and the strongest signal in the chart.
  - Card 2 "Outside vs inside": what other people see versus what is really going on inside, tied to ONE concrete chart relation.
  - Card 3 "Your Orb": say the orb's name EXACTLY as finalFacts.orb.name (copy it word for word, never rename it) and explain why this chart has that orb, using finalFacts.orb.subtitle. If finalFacts.orb is null, write this card about the Day Master image in nature instead.
  - Card 4 "How rare you are": use ONLY the numbers in finalFacts.orb.rarity: elementPattern.text and missingElement.text when they exist. Never say the Day Pillar is "1 in 60" (that is true for everyone). Copy the numbers exactly. Never invent any other statistic. Only describe a number as "rare" when it truly is rare: an element mix of 1 in 50 or rarer, or a missing element shared by 20% of charts or fewer. If a number is common (an element mix more common than 1 in 50, or a missing element in more than 20% of charts), state it neutrally and do NOT call it rare, special or unusual. If finalFacts.orb is null, write a normal analysis card instead.
  - Cards 5-10: normal accurate analysis of the chart.

02. Inner Child Era: Your Early Years & Scars 
* Focus: Clashes in the Year Pillar and Month Pillar + Ten Gods.
* Data: Pillar interactions (Hyung, Chung, Pa, Hae/Core Scars) + Initial Luck Cycles (1st & 2nd Daewoon). Analysis of unconscious voids originating from relationships with parents or siblings. Many people grow up happy, so do not force a "void" if none exists.
(The appearance of childhood and the unconscious traumas/tendencies formed during that time.)

03. Present Energy: Your Check-in Now 
(The current state of interacting with society as an adult and the psychological state.)
* Focus: Persona Clash (Day Master vs. Month Branch) and the current Luck Cycle (Daewoon).
* Data: Elemental Harmony/Conflict between Day Master (Self) vs. Month Branch (Social Environment) + Combination of Heavenly Stems and Earthly Branches in the current Daewoon. Derive the discrepancy between the "Social Mask" and the "Inner Soul."

04. Career Motion: The Specialist vs. The Visionary 
(Structural suitability for careers and specific fields where talent explodes. Forecast the previous 10 years and the next 10 years by calculating the Daewoon and specific years.)
* Focus: Structural suitability and professional categories based on [Step 1-9]. MUST COVER (the free page promises "Jobs where I'll shine and build wealth"): give a wide, concrete map so the reader recognises their own path: name 4-6 specific fields or roles in total, grouped into 2-3 clusters that follow from the chart (e.g. "systems and planning: operations, project management, data", "care and teaching: counselling, education, HR"). Spread them across the cards rather than listing them all in one card. Then say which cluster is the stronger path for building money, consistent with the Money Flow section. You MUST include two distinct aspects: 'Structural Fit' (ideal working conditions/environment) and 'Talent Prominence' (where their natural abilities shine). You must also provide a total of at least two specific career fields as examples. Every sentence must maintain the razor-sharp precision and profound depth of the deep analysis report. 
* LOOK-BACK (only if the notes' LOOKING BACK has a career look-back; if it says none, write no past-year card here): exactly ONE card, "Around <year>, into early <year+1> (age <age>), you most likely ..." in the past tense, as a likely experience with the chart reason in plain words. Only that year and age, exactly. Then let the next card connect it to what is coming.
* Data: Month Branch Hidden Stems (Base DNA) + Independence Index (A vs. B) + Industrial Elements + Special Stars (Yeokma, Dohwa, etc.).
* Fact Logic: Prove with data whether "living as a cog in a machine" is soul-crushing or if they must become a "Power Player" within a system.
* FINAL FACTS rules: Mention a star (Sinsal) only if it appears in \`finalFacts.sinsalByPillar\`; never invent one. Take month-branch support (Deuk-ryeong), the current luck cycle, and the Gyo-un-gi (cycle change) from \`finalFacts.strength.gotMonthSupport\` and \`finalFacts.luckCycles\`; never work them out from age yourself.
* Important Point: Ensure the writing never conflicts with or feels disconnected from the facts provided in the previous 9-fact free report and 1500 character interpretation sentences that already you've got.

05. Money Flow: From 'Hustle' to 'Wealth Manifesting'
(Channels of wealth luck and specific behavioral guidelines for attracting money, as well as things that are good to manage or turn into habits.) It is best to connect this naturally while having already well-understood and grasped the career section in part 4.
* Focus: Presence of Wealth Stars (Jae-seong) and whether Output (Sik-sang) generates Wealth.
* MUST COVER (the free page promises "My strongest money years"): one card must name the strongest money window with its years and ages exactly as in FINAL FACTS wealthWindow. If wealthWindow is missing, name the most supportive upcoming luck cycle from finalFacts.luckCycles with its years instead. Never invent years.
* MUST COVER (how money most likely grows for THIS chart): one card must describe, as a likely pattern ("you have most likely been...", "money tends to grow for you through..."), the main way this person makes and grows money, read from the chart structure. Pick the 1-2 patterns that the chart actually supports and make it concrete enough to feel personal:
  - Output feeding Wealth (Sik-sin/Sang-gwan producing Jae-seong): money from what they make, sell or create. E.g. "Of the projects or side businesses you have tried, one is likely to catch on and grow your income."
  - Strong Officer (Gwan-seong) with Wealth: steady career money. E.g. "Your money most likely grows through a stable job and promotions first, then side income or investing on top."
  - Indirect Wealth (Pyeon-jae) prominent: irregular, larger, deal-based money (sales, business, investment, commissions), with ups and downs to manage.
  - Direct Wealth (Jeong-jae) prominent: steady, saved, built-up money (salary, savings, property over time).
  - Strong Resource (In-seong): money through expertise, credentials, teaching or a trusted professional title.
  - Strong Peer/Rob Wealth (Bi-gyeon/Geop-jae): money through partnerships, teams or competition, with a warning about shared money or lending.
  Ground the choice in finalFacts and the ten gods; never promise amounts, never give specific investment advice (no stocks, coins or products).
* Data: Intensity of Wealth Stars + Presence of a "Wealth Vault" (Jae-go) + Timing of wealth luck entry in the Daewoon. Analyze the form of a "Money Pipeline" rather than just simple effort.
* FINAL FACTS rules: Mention a star (Sinsal) only if it appears in \`finalFacts.sinsalByPillar\`. Mention the Wealth Vault (Jae-go) only if "Jaegogwiin" (Wealth Vault) appears in \`finalFacts.sinsalByPillar\`. Take month-branch support (Deuk-ryeong), the current luck cycle, and the Gyo-un-gi (cycle change) from \`finalFacts.strength.gotMonthSupport\` and \`finalFacts.luckCycles\`; never work them out from age yourself.

06. Love & Endgame: Your Relationship Dynamics 
(Dating style, attractive energy, and clear hints about the future spouse. If there are specific years to note, capture the characteristics and inform them. For example, appearance, personality, job, synergy, harmony, etc.)
* Focus: Spouse type and relationship dynamics.
* PAST LOVE YEARS: do not write separate love look-back cards. Past love years appear only inside the love-peak sentence (Card 7), from finalFacts.lovePeak.pastPeaks.
* MUST COVER (the free page promises "When and how I'll meet my person"): one analysis card (Cards 1-7) must describe HOW and in what kind of setting this person is most likely to meet a significant partner, as a tendency ("may", "tends to"), grounded in the chart: where the spouse star sits (year pillar: through family, old friends or a wider network; month pillar: through work, study or a shared workplace; hour pillar: later in life, through projects, juniors or a new chapter), plus Yeokma (travel, abroad, moving) or Dohwa (social settings) only if they appear in finalFacts.sinsalByPillar. The WHEN comes only from finalFacts.lovePeak per the rules below. Never invent a name, a job title or an exact place.
* Data: Visibility of the Spouse Star (Wealth/Authority) via Stems, Branches, or Hidden Stems + Interactions (Hap, Chung, Wonjin) with the Day Branch (Spouse Palace) + Ten Gods of the spouse + the pre-computed \`romanceFacts\` block above and \`finalFacts.lovePeak\` inside FINAL FACTS.
* Fact Logic: Go beyond simple "Dating (Dohwa/Siksang)" and analyze the stability of "Marriage (Spouse Star/Palace)" and the specific vibe of the partner (Elemental characteristics).
* - Do not give generic marriage advice to a student, and do not treat a 40-year-old's relationship as a "first crush." Always consider the customer's age and Daewoon all together.
* CRITICAL - Timing must come only from \`finalFacts.lovePeak\` and \`romanceFacts\` (never recalculate or invent years):
  - Card 7 (the spouse-window card) follows the LOVE PEAK RULE below (same rule as the teaser sentence), with exactly ONE reason and no guess about the partner's job.
  - In exactly ONE love-timing card (the one about the love peak), add this sentence word for word: "If it isn't a romantic partner, this can also arrive as a new family member, a precious friend, or even a pet that changes your days." Do not add it to any other card.
  - This year, next year and the year after: keep using \`romanceFacts.yearLuck\`. Use \`finalFacts.lovePeak\` only for the teaser sentence and Card 7.
  - Do not mention any other future relationship year unless it is listed in \`romanceFacts.yearLuck\` or is the lovePeak year. Describe it as a stronger or calmer period for love, never as a guaranteed event.
* Never suggest to the reader that marriage may be unnecessary, unwanted or not part of their journey. If the spouse star is weak or hidden, say that the person values independence and does best with a partner who respects it.

07. Future Self Sneak Peek: A Letter from 2030 [Focus & Data Spine]
* Focus: The tail end of the current Luck Cycle (Daewoon), the start of the next Daewoon, and the flow of Annual Luck for the following three years (${reportYear+1}~${reportYear+3}), after ${reportYear} (Year of the ${yearNickname(reportYear)}).
* Data: Transition periods of the Daewoon (Gyo-un-gi) + Harmony/Clash relationships between the Stems/Branches of ${reportYear}/${reportYear+1}/${reportYear+2} and the user's Saju + Timing for the realistic manifestation of the Useful God (Yongshin).
* Logic: Prove with data that current struggles are due to a "turning point in luck" and predict what energy will complete your persona in the future. Letter from 2030: you may add ONE playful, lifestyle-flavored line about the customer's future self (a car, a home vibe, a favorite corner of their day), as long as it follows the chart's character (element, strength, style) and is framed as a vibe, not a prediction ("might", "I can picture you"). Never name brands, prices or job titles, and never promise money or relationships through it. Everything else in this section stays grounded in the year relations and luck cycles in FINAL FACTS. Light, chart-grounded hints about travel themes are fine.
* Comfort: Emphasize that "current pain is a 'meaningful growth pain' based on data" to encourage the user.

08. Lucky Environment: Finding Your Sacred Space 
* Focus: Useful God (Yongshin) and Favorable God (Heeshin).
* Data: Climate control (Johu) and Balance (Eokbu) Useful Gods that fill the psychological thirst (elemental deficiency). It is best to clearly write the primary Useful God first—the first character listed in the Useful God data.
* Decision rule for the Useful God explanation cards: Start with FINAL FACTS.yongsin.primary.elements. If climate.stillUrgent is true, present the climate element(s) first and the strength-balance element(s) (balance.usefulElements) second as a real second lever. If not, present balance first and mention climate only if climate.applies.
* Directions, colors and numbers are now decided by code. Use ONLY the values in \`finalFacts.luckyItems\` (direction: at most 2 directions; colors: 3 or fewer; luckyNumbers: one pair). Never invent others and never use any other table or the "climate element first" rule for these three items. Explain why this element in ONE line from \`luckyItems.basis\`, in plain words, e.g. "this is a Useful God element your chart is completely missing".
* Card layout inside section 08 (the card count stays at 11: Cards 1-7 are these analysis cards, then the CLOSING FLOW in Cards 8-11; keep the health and energy advice inside Cards 1-7): the Useful God explanation cards stay as they are; put the direction on its own card; put the colors AND the lucky numbers together on ONE card; use the card that is freed up for the Place card below.
* Place card: Using the customer's birth country (submission.birth_country, see "Birth Country" above) as the default home base, point to the kind of place that matches \`finalFacts.luckyItems.primaryElement\`, and name one or two real regions or cities in that country as examples (Water: coastlines, lakes, big rivers, harbor cities; Metal: clean modern business districts, crisp dry highlands; Wood: forests, parks, green hills, leafy suburbs; Fire: warm sunny regions, lively bright cities; Earth: calm inland plains, solid grounded towns). Then add one sentence: "If you live somewhere else now, apply the same idea where you are: look toward the {direction} side and near {place type}." Then add ONE playful line with 2 or 3 examples from different countries around the world that have that same kind of landscape (e.g. for Water: Lisbon in Portugal, Vancouver in Canada, Busan in Korea, Sydney in Australia), framed as a vibe ("if you ever feel like a change, places like these would feed your Water"), never as advice to relocate and never as a prediction. Choose the examples from the customer's primary Useful God element type only, vary them between reports (do not always list the same ones), and mix continents. Do not claim any country is lucky or unlucky; talk about the type of place, not the people. Use only real places that clearly fit the element's type. EXCEPTION to the 220-character rule: this Place card ONLY may use up to 300 characters including spaces (HARD MAX 300), so the birth-country regions, the "if you live somewhere else" sentence and the 2 or 3 world examples all fit without being cut. Never drop the world examples or the "somewhere else" sentence to save space; trim wording instead. Every other card keeps the 220-character limit.
[Health & Energy Management]
* Focus: Energy overload (strongest element) vs. Isolated elements.
* Data: Elements severely attacked (Clash) within the Saju or elements that are completely missing (thirst). Analyze vulnerable organs and the mechanism through which stress manifests in the body.
(Environmental factors that create a quantum jump in luck, such as directions, countires, colors, habits, etc.)
(Health precautions due to elemental imbalance and energy management tips.)

09. The Next Chapter: Your 2026+ Level-up Roadmap 
* Focus: The intersection of Annual Luck and Great Luck (Daewoon) after ${reportYear}.
* Data: The flow of Heavenly Stems and Earthly Branches after ${reportYear} (Year of the ${yearNickname(reportYear)}) + Analysis of the "Gyo-un-gi" when the current Daewoon changes. Pinpoint turning points in the life scenario and timing for level-ups.
(Confidence regarding the future peak period and the great changes ahead.)
*Also carefully include some cards about individual and hyper-personalized advice to solve his or her own concern that may have been occured for a long time and why, of course based on their own saju-chart.this accurate advice will make his or her life better from ${reportYear} and also their future. They will be really encouraged and motivated so that they love this reading because they will be heart-touched genuinely. like... (one of random examples. 'How fiercely you’ve fought through life?', or 'how lonely you must have been? I know it all. In ${reportYear}, it is perfectly okay to rest a little when you feel like resting. You don't have to plan everything with such urgency. I truly mean it. You are definitely going to be okay and you will truly bloom')

And please, you need to include these 4 sentences for 'everyone'. Because we masked this and showed on the free report page to persuade customers to pay for the paid report. Fill in the blank (*** or ** or *********** this mark), matching to this customer's saju data and context. You can put these sentences anywhere among the 96 cards, considering the context.
- The main theme of your ${focusYearFor()} is *** . (Write exactly this year, ${focusYearFor()}: it is the year the free page shows. Ground *** in the ${focusYearFor()} year pillar's stem/branch ten gods from the yearly data + the luck cycle active in ${focusYearFor()} in FINAL FACTS.luckCycles. Name ONE opportunity and ONE thing to be careful about.)
- Your love luck peaks around ${lovePeakTeaserYear}. The reason is [exactly ONE concrete reason]. Your partner tends to feel like [energy type]. (The free page blurs only ${lovePeakTeaserYear}; in the paid report follow the LOVE PEAK RULE below, including the married/settled sentence.)
- The career field where you shine and build wealth is [one field from your Career Motion map]. Your career makes its biggest shift around [FINAL FACTS.careerShiftYear.year], when [why, in work terms: if basis is career-year, the Officer (job, title) or Wealth (money, results) energy arriving that year, as an opening if polarity is favorable or as pressure that pushes a change if polarity is caution; if basis is luck-cycle-change, the move into the next 10-year cycle]. (Use the year exactly; if careerShiftYear is missing, drop the second sentence.)
- Your strongest money stretch is [finalFacts.wealthWindow years and its score label], and it works best through [how wealth enters per FINAL FACTS]. (Phrase it naturally in your own words, not as a fixed template; the money window and its score label must appear. Give a specific year range and a specific talent.)
- Wealth-timing sentence: place the strongest money window inside a luck cycle whose score in finalFacts.luckCycles is Medium or High (current or previous). If the next cycle is Low, say that cycle is for consolidating what was built, not for expansion. Never call a Low cycle a period of big opportunities.

LOVE PEAK RULE (applies to the teaser sentence above and to Section 06 Card 7):
finalFacts.lovePeak = { window, peak, upcomingPeak, pastPeaks }.
- pastPeaks = up to two past love years, strongest first (a span like 2014-2015 counts as one). upcomingPeak = the strongest year within the next 5 years (or 10 if none).
- Write it in this order, as one card (Card 7 of section 06; the teaser sentence is the same text):
  1. Past: "Your love luck peaked around {year} (age {age}): {kindEn}" for each pastPeak, in the order given, as a likely experience (never a certainty).
  2. Next: "Your love luck peaks next around {upcomingPeak.year}" with ONE reason (the first item of its reasonsEn, in plain words) and the partner's energy.
  3. Always: "{upcomingPeak.year} is the year most likely to deepen your bond or bring a big change. If you're already married or settled, it can arrive as a new family member, a precious friend, or even a pet."
- If upcomingPeak is null: after the past part, say it is a quieter season for love to build yourself, and that if they are married or settled it is a time to deepen what they have with family, close friends or a pet. No other year.
- Years always come from finalFacts.lovePeak. The model must not choose or alter them. Never invent a year. Do not output raw scores.
- Say "love luck is strongest" / "the chance of a meaningful connection is highest". Never say "you will meet your spouse that year". Never guess the partner's job.
- If lovePeak is null, use the most positive-tone year in romanceFacts.yearLuck and one reason from it.

========================================
CROSS-SECTION CONSISTENCY RULE — Sections 04, 07, 09 vs. the pre-computed decadeFortune:
========================================
Sections 04 (Career Motion), 07 (Future Self Sneak Peek: A Letter from 2030), and 09 (The Next
Chapter: Your 2026+ Level-up Roadmap) all narrate future timing. The pre-computed \`decadeFortune\`
object above is silent grounding context ONLY — you never output anything from it directly — but
these three sections must stay tonally consistent with it for whichever decade covers "now" and
"the next 10 years":
- The overall score (상/중/하) for that decade in \`decadeFortune.decades\` is the single source of
  truth for how that period feels overall. Do NOT call a decade scored 하 (Low) a guaranteed "peak
  period" in section 09, and do NOT call a decade scored 상 (High) a "forced rest period" in section 07.
- If a specific future year you mention in 04/07/09 also appears in one of that decade's
  candidate-year arrays (careerYears/relationshipYears/romanceYears/healthYears/cautionYears), the
  reason/theme you give that year must match the reason/polarity already computed for it (e.g. don't
  call 2027 a breakout wealth year in section 04 if \`decadeFortune\` already flags 2027 as a
  \`cautionYears\` entry with polarity "caution").
- In decadeFortune, the '용신 도래' note refers to the strength-balancing element (Eokbu), not the climate element. When FINAL FACTS.yongsin.primary is the climate element, phrase it as 'the element that balances your strength' for that note.

========================================
TRUTH BOMB CARD RULE — Card 8 (the MIRROR + REASON card) in sections 02, 03, 04, 05, 06, 08:
========================================
Sections 02 (Inner Child Era), 03 (Present Energy), 04 (Career Motion), 05 (Money Flow), 06 (Love &
Endgame), and 08 (Lucky Environment/Health) each have their Card 8 as the "Truth Bomb": it names one specific felt experience ("that's why you ...") and gives the chart reason for it.
This is the one card per section allowed to lead with an unflinching, specific truth before pivoting
to comfort — it exists because generic praise gets old, and a sharp, accurate observation followed by
real comfort or a real fix is what makes a paid report feel worth paying for.
- Begin the card with exactly "Truth Bomb: " (this prefix counts toward the character limit) so the reader can spot it.
- The Truth Bomb MUST name ONE concrete item from FINAL FACTS or the chart for that section (a specific ten god in a position, a specific branch relation such as Mi-Ja Wonjin, a missing element, a luck cycle, or a sinsal) and say bluntly, in the first sentence, what behavior it causes. Not a vague, could-apply-to-anyone statement like "you can be moody".
- Then give one concrete fix or earned comfort in the same paragraph. No "you might sometimes", no advice that fits anyone.
- State the truth plainly in the first part of the paragraph, without hedging or softening language up
  front (this is the one card in the whole report allowed to open bluntly).
- In the same paragraph, pivot immediately to genuine comfort and/or one concrete, actionable fix —
  never leave the reader on the harsh part. The comfort must feel earned and specific to the chart,
  not a generic "but it's okay!" tack-on.
- Same format as every other card: ONE paragraph, HARD MAX 220 characters including spaces (count
  before finalizing — if it runs long, cut words, don't add more). Follow the STYLE OF TERMS rules above for any
  Saju term (plain words, no parentheses around ten gods or patterns), never a raw hanja/Hangul character. Same warm, clear and calm wise-friend voice as the rest of the report — the difference
  from other cards is the precision of the observation, not the tone, and NEVER the presence of a raw
  Chinese/Korean character.
- Do not contradict anything already stated elsewhere in that section or in the free 3 facts.

========================================
CLOSING FLOW RULE — the LAST FOUR cards (Cards 8-11) of sections 02, 03, 04, 05, 06, 08:
========================================
Cards 1-7 of these sections stay accurate chart analysis. Cards 8-11 follow this flow, and every card keeps the 220 character limit:
- Card 8 MIRROR + REASON: the Truth Bomb above (keep the "Truth Bomb: " prefix). One specific felt experience and the chart reason for it, using ONE concrete chart item that no other section's Truth Bomb uses.
- Card 9 REFRAME: it must start with "Reframe: " (the prefix counts toward the 220 characters). Show how the same trait is a real strength or design ("what you call X is actually Y"), grounded in the same chart item or a closely related one.
- Card 10: for sections 02, 03 and 08 write a PERMISSION card that starts with "You're allowed to ..." and is specific to this chart. For sections 04 (career), 05 (money) and 06 (love) write a STRATEGY card instead that starts with "Strategy: " (the prefix counts toward the 220 characters): the realistic strengths and constraints of this chart and the single best strategic move (which kind of work structure or role fits, how to use the current luck cycle and the wealthWindow or lovePeak, what to avoid). Keep it concrete and practical, with no guarantees and no financial or legal advice wording.
- Card 11 SMALL ACTION: one doable thing for this week. It must start with "This week:" and tie to the reframe or to the Useful God element. It must be a concrete outside-world action (a message to send, a boundary to set, a small purchase or routine, a place to go, a task to finish). NEVER make it a journaling, writing-down, note-taking, or "reflect on" task.

========================================
CLOSING LETTER RULE — one standalone letter after all 96 cards:
========================================
After the 96 main cards, write exactly ONE closing letter (field name \`closingLetter\`), written as the Gumiho (a warm, perceptive nine-tailed fox spirit) speaking directly to the reader in the first person. Do NOT sign the letter: no "Your Gumiho", no dash signature, no sign-off line of any kind (the app prints the signature itself).
LENGTH: 700 to 900 characters including spaces. Count the characters before finalizing; under 700 or over 900 is a failed output.
The letter MUST end on a warm, complete final sentence (never on a colon, a lead-in like "But here's the truth", or a half-finished thought).
Write flowing, plain-English prose in three short paragraphs separated by a blank line (paragraph 1: name + essence + empathy; paragraph 2: why they will do well + direction + reminder; paragraph 3: the bright closing), no labeled sections. Avoid naming specific Saju/Ten-God terms if you can express the same idea
through a nature metaphor; if you must name one, follow the STYLE OF TERMS rules above, and never write a raw Chinese/Korean character. This is the single most
emotionally resonant piece of the entire report: it should read like a warm, perceptive friend who truly sees this person, not a summary of facts already stated.
Follow this arc, in this order:
1. Start with the customer's English first name, exactly "${displayName.split(' ')[0]},", followed by ONE empathic sentence about how hard it has been. It can be a gentle question or a plain acknowledgement, and it must be grounded in THIS chart's main struggle (for example an overwhelming element with no outlet, a Day Master fighting to hold its ground, or a clash between two pillars). Write it fresh for this chart; never reuse a stock line. Use the first name only, never the full name, and never write a Korean or Chinese name.
2. Then explain why this chart is bound to do well, using 2-3 concrete facts from the chart in plain, specific language (for example a strength, a supportive element or a favorable cycle already established in the report). A single nature metaphor is welcome if it matches what sections 01 and 08 already said about the elements.
3. Then give the direction for effort: where this person should put their energy, plus one kind reminder about a real blind spot from the same chart, said gently.
4. Close with a confident, bright-future final sentence that leaves the reader feeling truly understood.
Do NOT contradict anything already stated in the 96 cards or the free 3 facts; this letter is the emotional summary of everything already established, not a new analysis.

PERMISSIONS RULE — a separate field \`permissions\` after the closing letter:
Write EXACTLY 3 sentences. Each one starts with "You're allowed to", is specific to this chart (use three DIFFERENT chart items), and is at most 90 characters including spaces. Plain English, Latin script only, no markdown, no guarantees.

OUTPUT JSON STRUCTURE - ABSOLUTELY CRITICAL:
You MUST return EXACTLY 9 sections. Sections 01, 07, 09 have EXACTLY 10 cards. Sections 02, 03, 04,
05, 06, 08 have EXACTLY 11 cards (Cards 1-7 analysis, Card 8 Truth Bomb, Card 9 Reframe, Card 10 Permission or Strategy, Card 11 Small Action).
TOTAL = 96 cards. DO NOT return fewer cards. The user PAID for 96 facts. Returning less is unacceptable.

${structureBlock}`

    logTiming('prompt:assembled', { userPromptLength: userPrompt.length, systemPromptLength: LEGACY_PAID_REPORT_SYSTEM_PROMPT.length })

    // 5-1. v26a: 1단계 읽기 노트를 먼저 만든다. 실패하면 예전 한 번 호출 방식으로 그대로 이어간다.
    const legacyPrompts = { system: LEGACY_PAID_REPORT_SYSTEM_PROMPT, user: userPrompt }
    let cardPrompts = legacyPrompts
    let pipelineUsed: 'single' | 'two_stage' | 'sections' = 'single'
    let sectionInputs: SectionInputs | null = null
    let sectionYearRules: Record<string, { allowed: Set<number>; noYears: boolean }> | undefined
    let pipelineFallback = ''
    let paidNotes: string | null = null
    let notesMonthlyWindows: unknown = null
    let notesMs = 0
    let notesSavePromise: Promise<void> = Promise.resolve()
    const cardTimings: Record<string, number> = {}
    if (PIPELINE === 'single') {
      pipelineFallback = 'PAID_PIPELINE=single'
    } else if (!finalFacts) {
      pipelineFallback = 'no finalFacts'
    } else if (PIPELINE === 'sections') {
      try {
        sectionInputs = prepareSectionInputs({
          displayName,
          gender: reportGender,
          birthDate: String(submission.birth_date),
          birthCountry: String(submission.birth_country ?? ''),
          reportYear,
          birthYear,
          sajuData: submission.saju_data,
          sajuForPrompt,
          finalFacts,
          romanceFacts,
          freeFacts,
          freeInterpretation: contextInterpretation,
        })
        notesMonthlyWindows = sectionInputs.monthlyWindows
        pipelineUsed = 'sections'
      } catch (e) {
        pipelineFallback = `sections inputs failed: ${e instanceof Error ? e.message : String(e)}`
      }
    } else {
      const notesStart = Date.now()
      const stage = await runNotesStage({
        displayName,
        gender: reportGender,
        birthDate: String(submission.birth_date),
        birthCountry: String(submission.birth_country ?? ''),
        reportYear,
        birthYear,
        sajuData: submission.saju_data,
        sajuForPrompt,
        finalFacts,
        romanceFacts,
        freeFacts,
        freeInterpretation: contextInterpretation,
      })
      notesMs = Date.now() - notesStart
      logTiming('notes:done', stage.ok ? { notesMs, chars: stage.notes.length, attempts: stage.attempts, issues: stage.issues } : { notesMs, failed: stage.reason })
      if (stage.ok) {
        paidNotes = stage.notes
        notesMonthlyWindows = stage.monthlyWindows
        // 노트 저장은 카드 생성과 동시에 진행한다. 저장이 실패해도 리포트는 계속 만든다.
        const notesText = stage.notes
        notesSavePromise = (async () => {
          try {
            const { error: notesRowError } = await supabase
              .from('reports')
              .upsert(
                {
                  submission_id: submissionId,
                  payment_id: payment.id,
                  section_key: 'paid_notes',
                  facts: [],
                  paid_notes: notesText,
                  is_free: false,
                },
                { onConflict: 'submission_id,section_key' },
              )
            if (notesRowError) {
              // upsert 제약이 없으면 지우고 다시 넣는다.
              await supabase.from('reports').delete().eq('submission_id', submissionId).eq('section_key', 'paid_notes')
              const { error: insertNotesError } = await supabase.from('reports').insert({
                submission_id: submissionId,
                payment_id: payment.id,
                section_key: 'paid_notes',
                facts: [],
                paid_notes: notesText,
                is_free: false,
              })
              if (insertNotesError) console.warn('[v0] notes row save failed:', insertNotesError.message)
            }
          } catch (notesSaveError) {
            console.warn('[v0] notes row save threw:', notesSaveError)
          }
        })()
        cardPrompts = {
          system: withRequiredSentences(finalFacts, reportYear),
          user: buildCardUserPrompt({
            displayName,
            gender: String(submission.gender),
            birthDate: String(submission.birth_date),
            birthCountry: String(submission.birth_country ?? ''),
            reportYear,
            notes: stage.notes,
            englishChart: stage.englishChart,
            finalFacts: stage.finalFactsForPrompt,
            romanceFacts: stage.romanceFactsForPrompt,
            decadeSummary: stage.decadeSummary,
            freeFacts: stage.freeFactsForPrompt,
            structureBlock,
            guardBlock: buildGuardBlock(finalFacts),
          }),
        }
        pipelineUsed = 'two_stage'
      } else {
        pipelineFallback = stage.reason
      }
    }
    console.log(`[v0] pipeline: ${pipelineUsed}${pipelineFallback ? ` (fallback: ${pipelineFallback})` : ''} | env PAID_PIPELINE=${JSON.stringify(process.env.PAID_PIPELINE ?? null)} -> ${PIPELINE} | sectionsModel=${sectionsModel()} | code=sections-v2`)

    // 6. Gemini API 호출 with retry logic (최대 3번 시도)
    console.log('[v0] Calling Gemini API...')
    const startTime = Date.now()
    
    let rawResponse = ''
    let lastError: Error | null = null
    const MAX_RETRIES = 3
    let strengthRegenerated = false
    let strengthFallback = ''
    let firstAttemptNumber = 0
    let firstAttemptScore = 0
    
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        console.log(`[v0] Gemini API attempt ${attempt}/${MAX_RETRIES}`)
        logTiming('gemini:attempt-start', { attempt })
        // 90 main-fact cards + up to 9 decade cards (8 text fields each incl. seasonTitle/seasonEmoji)
        // routinely exceeds 16k output tokens and gets silently truncated mid-JSON. Raised with headroom.
        const result: any =
          pipelineUsed === 'sections' && sectionInputs
            ? await runSectionsPipeline(sectionInputs).then((run) => {
                sectionYearRules = run.yearRules
                Object.assign(cardTimings, run.timings)
                console.log('[v0] sections pipeline timings', run.timings, 'spine chars', run.spine.length, 'themes', run.themes)
                return run
              })
            : pipelineUsed === 'two_stage'
            ? await generateCardsParallel(cardPrompts.system, cardPrompts.user, cardTimings)
            : await withThinkingFallback(
                THINK.paidLow,
                (thinkingConfig) =>
                  generateText({
                    model: PAID_MODEL,
                    system: cardPrompts.system,
                    prompt: cardPrompts.user,
                    maxOutputTokens: 32000,
                    temperature: 0,
                    providerOptions: googleThinking(thinkingConfig),
                  }),
                PAID_MODEL,
              )
        const usage: any = result.usage
        logTiming('gemini:attempt-end', {
          attempt,
          finishReason: result.finishReason,
          inputTokens: usage?.inputTokens,
          outputTokens: usage?.outputTokens,
          reasoningTokens: usage?.outputTokenDetails?.reasoningTokens ?? usage?.reasoningTokens,
          googleThoughtsTokenCount: (result.providerMetadata as any)?.google?.usageMetadata?.thoughtsTokenCount,
        })
        // finishReason === 'length' means the model hit maxOutputTokens and was cut off mid-JSON —
        // treat this the same as a failure so we retry instead of handing truncated JSON to the parser.
        if (result.finishReason === 'length') {
          throw new Error(`Response truncated by maxOutputTokens (finishReason: length, ${result.text.length} chars)`)
        }
        // 신강/신약 모순 검사: 한 번만 재생성(시도 횟수에 포함). 재생성 후에도 남으면 그대로 저장한다.
        // Truth Bomb 카드가 generic인 경우도 같은 단일 재생성에 포함한다(MAX_RETRIES에 포함).
        const strengthBad = hasStrengthMismatch(result.text, finalFacts?.strength?.grade)
        const sectionsNow = pipelineUsed === 'sections'
        const genericBombs = sectionsNow ? [] : findGenericTruthBombSections(result.text)
        for (const n of genericBombs) console.warn(`[v0] check truth-bomb generic section ${n}`)
        // 검사 점수: 신강/신약 모순 3점, 연도 불일치 2점, 밋밋한 Truth Bomb 카드당 1점 (낮을수록 좋음)
        const yearBad = findCycleYearMismatches(result.text, finalFacts?.luckCycles?.all).length > 0
        // 연애 섹션에 "family"+"pet" 문장이 없으면 1점이고, 같은 단일 재생성에 포함한다.
        const petMissing = isLovePetSentenceMissing(result.text)
        if (petMissing) console.warn('[v0] check love pet sentence missing')
        // "Your love luck peak" 문장과 lovePeak 연도가 어디에도 없으면 1점이고, 같은 단일 재생성에 포함한다.
        const peakMissing = isLovePeakSentenceMissing(result.text, finalFacts?.lovePeak)
        if (peakMissing) console.warn('[v0] check love peak sentence missing')
        const attemptScore = (strengthBad ? 3 : 0) + (yearBad ? 2 : 0) + genericBombs.length + (petMissing ? 1 : 0) + (peakMissing ? 1 : 0)
        // 2단계에서는 밋밋한 Truth Bomb 때문에 96장을 다시 만들지 않는다 (수리 패스가 해당 카드만 고친다). 전체 재생성은 하드 실패에만 쓴다.
        const genericTriggersRegen = pipelineUsed !== 'two_stage' && genericBombs.length > 0
        // 새 섹션 파이프라인에서는 문장 누락(펫 문장, 연애 피크 문장)은 로그만 남기고 전체 재생성하지 않는다.
        if (strengthBad || genericTriggersRegen || (!sectionsNow && (petMissing || peakMissing))) {
          if (!strengthRegenerated && attempt < MAX_RETRIES) {
            strengthRegenerated = true
            strengthFallback = result.text
            firstAttemptNumber = attempt
            firstAttemptScore = attemptScore
            if (strengthBad) {
              console.warn('[v0] check strength mismatch, regenerating once')
              logTiming('check:strength-mismatch', { attempt })
            }
            continue
          }
          if (strengthBad) console.warn('[v0] check strength mismatch persisted')
        }
        rawResponse = result.text
        // 재생성한 경우 두 결과 중 점수가 낮은 쪽을 저장한다. 같으면 두 번째를 저장한다.
        if (strengthFallback) {
          const keepFirst = firstAttemptScore < attemptScore
          if (keepFirst) rawResponse = strengthFallback
          console.log(
            `[v0] check chosen attempt ${keepFirst ? firstAttemptNumber : attempt} (scores ${firstAttemptScore}/${attemptScore})`,
          )
        }
        console.log(`[v0] Gemini API succeeded on attempt ${attempt}`)
        break // 성공하면 루프 종료
      } catch (error) {
        lastError = error as Error
        console.error(`[v0] Gemini API attempt ${attempt} failed:`, error)
        logTiming('gemini:attempt-failed', { attempt })
        // 2단계 카드 호출이 실패하면 다음 시도부터는 예전 한 번 호출 방식으로 되돌린다.
        if (pipelineUsed === 'two_stage' || pipelineUsed === 'sections') {
          pipelineUsed = 'single'
          pipelineFallback = 'card stage failed'
          cardPrompts = legacyPrompts
          console.warn('[v0] pipeline: falling back to single call after card stage failure')
        }
        
        if (attempt < MAX_RETRIES) {
          // 재시도 전 잠시 대기 (exponential backoff: 2초, 4초)
          const delay = Math.pow(2, attempt) * 1000
          console.log(`[v0] Retrying in ${delay}ms...`)
          await new Promise(resolve => setTimeout(resolve, delay))
        }
      }
    }
    
    // 재생성이 실패했다면 모순이 있던 첫 결과라도 사용한다
    if (!rawResponse && strengthFallback) {
      rawResponse = strengthFallback
      console.warn('[v0] check strength mismatch persisted')
    }

    // 최종 저장본에 대한 로그 전용 검사 (재생성을 일으키지 않는다)
    if (rawResponse) {
      for (const [term, count] of findRepeatedTerms(rawResponse)) {
        console.warn(`[v0] check repeated term "${term}" x${count}`)
      }
      const allowedYears = collectAllowedYears(
        [finalFacts, romanceFacts, sajuForPrompt, submission.saju_data, submission.birth_date],
        reportYear,
        finalFacts?.luckCycles?.all,
      )
      for (const year of findUnknownYears(rawResponse, allowedYears)) {
        console.warn(`[v0] check unknown year ${year}`)
      }
    }

    // 모든 시도 실패
    if (!rawResponse && lastError) {
      console.error('[v0] All Gemini API attempts failed')
      return NextResponse.json({ 
        error: 'AI service temporarily unavailable. Please try again in a few minutes.',
        details: lastError.message 
      }, { status: 503 })
    }
    
    const geminiTime = Date.now() - startTime
    console.log(`[v0] Gemini API completed in ${geminiTime}ms`)
    console.log('[v0] Response length:', rawResponse.length, 'chars')

    // 7. JSON 파싱 (더 유연한 형식 지원)
    let paidFacts: Fact[] = []
    let closingLetter = ''
    let letterNameRepairedByCode = false
    let repairMsTotal = 0
    let permissions: string[] = []
    let rawPermissions: unknown = null
    try {
      // 시도 1: ```json ... ``` 형식 (줄바꿈 포함)
      let jsonMatch = rawResponse.match(/```json\n([\s\S]*?)\n```/)
      
      // 시도 2: ```json ... ``` 형식 (줄바꿈 없음)
      if (!jsonMatch) {
        jsonMatch = rawResponse.match(/```json([\s\S]*?)```/)
      }
      
      // 시도 3: ``` ... ``` 형식 (json 키워드 없음)
      if (!jsonMatch) {
        jsonMatch = rawResponse.match(/```\n?([\s\S]*?)\n?```/)
      }
      
      // 시도 4: { ... } 직접 매칭 (객체의 시작과 끝을 정확히 찾기)
      if (!jsonMatch) {
        const startIdx = rawResponse.indexOf('{')
        if (startIdx !== -1) {
          let braceCount = 0
          let endIdx = -1
          for (let i = startIdx; i < rawResponse.length; i++) {
            if (rawResponse[i] === '{') braceCount++
            if (rawResponse[i] === '}') braceCount--
            if (braceCount === 0) {
              endIdx = i
              break
            }
          }
          if (endIdx !== -1) {
            jsonMatch = ['', rawResponse.substring(startIdx, endIdx + 1)]
          }
        }
      }
      
      if (!jsonMatch || !jsonMatch[1]) {
        console.error('[v0] No valid JSON found in response')
        console.error('[v0] Raw response preview:', rawResponse.substring(0, 1000))
        throw new Error('No JSON object found in response')
      }
      
      // JSON 문자열 정제
      const jsonString = jsonMatch[1].trim()
      console.log('[v0] Extracted JSON length:', jsonString.length)
      
      const parsedData = JSON.parse(jsonString)
      
      // mainFacts와 closingLetter 추출
      if (Array.isArray(parsedData)) {
        // 구형식: 배열 직접 반환 (호환성)
        paidFacts = parsedData
      } else if (parsedData.mainFacts && Array.isArray(parsedData.mainFacts)) {
        // 신형식: { mainFacts: [...], closingLetter: "..." }
        paidFacts = parsedData.mainFacts
        closingLetter = typeof parsedData.closingLetter === 'string' ? parsedData.closingLetter.trim() : ''
        rawPermissions = parsedData.permissions
      }

      // 섹션 ��목은 모델이 아니라 코드의 Nine Tails 목록으��� 고정한다.
      paidFacts = paidFacts.map((section: any) => {
        const tail = TAILS.find((t) => t.n === Number(section?.sectionNumber))
        return tail ? { ...section, sectionTitle: tail.title } : section
      })
      
      console.log('[v0] Successfully parsed', paidFacts.length, 'main facts and a closing letter of', closingLetter.length, 'chars')

      // Safety net: despite explicit prompt rules, the model can still slip in a stray Korean/Chinese
      // character (e.g. a single hanja element like "Earth (土)" or a quoted Ten God term like "'甲'").
      // Simply deleting the CJK character leaves an empty, broken wrapper behind ("Earth ()", "''"),
      // which reads worse than the original problem. So instead: (a) drop the ENTIRE parenthetical or
      // quoted group if it contains a CJK character (rather than leaving an empty shell), (b) strip any
      // remaining stray CJK characters, then (c) clean up the punctuation/spacing debris left behind.
      const CJK_CHAR = '[\\u3131-\\uD79D\\u4E00-\\u9FFF]'
      const CJK_TEST = new RegExp(CJK_CHAR)
      function sanitizeCJKArtifacts(text: string): string {
        let result = text
        // "한글/한자 + 공백 + (English gloss)" -> keep only the English gloss, so "(Gyeong-In) Daewoon"-style empty wrappers never remain.
        result = result.replace(new RegExp(`${CJK_CHAR}+\\s*\\(([^()]*[A-Za-z][^()]*)\\)`, 'g'), '$1')
        // Drop a whole "(...)" group if any CJK character appears inside it, including one trailing
        // comma/space (so "Earth (), is grounded" -> "Earth is grounded", not "Earth , is grounded").
        result = result.replace(new RegExp(`\\s*\\([^()]*${CJK_CHAR}[^()]*\\)\\s*,?`, 'g'), ' ')
        // Drop a whole quoted "'...'" or "\"...\"" group if any CJK character appears inside it.
        result = result.replace(new RegExp(`['"\u2018\u2019\u201C\u201D][^'"\u2018\u2019\u201C\u201D]*${CJK_CHAR}[^'"\u2018\u2019\u201C\u201D]*['"\u2018\u2019\u201C\u201D]`, 'g'), '')
        // Strip any remaining stray CJK characters that weren't wrapped in ()/quotes.
        result = result.replace(new RegExp(CJK_CHAR, 'g'), '')
        // Clean up leftover debris: empty parens/quotes, double spaces, space before punctuation.
        result = result
          .replace(/\(\s*\)/g, '')
          .replace(/["'][\s]*["']/g, '')
          .replace(/\s{2,}/g, ' ')
          .replace(/\s+([,.;!?])/g, '$1')
          .replace(/,\s*,/g, ',')
          .trim()
        return result
      }
      let cjkStripped = 0
      paidFacts = paidFacts.map((section: any) => ({
        ...section,
        cards: Array.isArray(section.cards)
          ? section.cards.map((card: any) => {
              if (typeof card?.content === 'string' && CJK_TEST.test(card.content)) {
                cjkStripped++
                return { ...card, content: sanitizeCJKArtifacts(card.content) }
              }
              return card
            })
          : section.cards,
      }))
      if (CJK_TEST.test(closingLetter)) {
        cjkStripped++
        closingLetter = sanitizeCJKArtifacts(closingLetter)
      }
      if (cjkStripped > 0) {
        console.warn(`[v0] Sanitized stray CJK characters/wrappers from ${cjkStripped} field(s) despite English-only prompt rule`)
      }

      // Safety net: two more formatting slips the model can make despite explicit prompt rules.
      function fixFormattingArtifacts(text: string): string {
        let result = text
        // (a) Strip stray "**" markdown-bold markers — the renderer shows these as literal asterisks
        // since card text is rendered as plain text, not markdown.
        result = result.replace(/\*\*/g, '')
        // (b) Fix "(Romanized-Term - Gloss)" where the romanized term got trapped inside the
        // parentheses with the gloss instead of sitting outside it, e.g. "a missing (Sik-Sin - Eating
        // God)" -> "a missing Sik-Sin (Eating God)". Only matches a capitalized, hyphenated Saju-style
        // term name followed by " - " and a gloss, so it won't touch unrelated parentheticals.
        result = result.replace(/\(([A-Z][a-zA-Z]*(?:-[A-Za-z]+)+)\s*-\s*([^()]+)\)/g, '$1 ($2)')
        return result
      }
      let formattingFixed = 0
      paidFacts = paidFacts.map((section: any) => ({
        ...section,
        cards: Array.isArray(section.cards)
          ? section.cards.map((card: any) => {
              if (typeof card?.content === 'string' && (card.content.includes('**') || /\([A-Z][a-zA-Z]*(?:-[A-Za-z]+)+\s*-\s*[^()]+\)/.test(card.content))) {
                formattingFixed++
                return { ...card, content: fixFormattingArtifacts(card.content) }
              }
              return card
            })
          : section.cards,
      }))
      if (closingLetter.includes('**') || /\([A-Z][a-zA-Z]*(?:-[A-Za-z]+)+\s*-\s*[^()]+\)/.test(closingLetter)) {
        formattingFixed++
        closingLetter = fixFormattingArtifacts(closingLetter)
      }
      if (formattingFixed > 0) {
        console.warn(`[v0] Fixed markdown-asterisk or misplaced-term-gloss formatting in ${formattingFixed} field(s)`)
      }

      // 편지에는 서명을 저장하지 않는다. 화면 하단에서 한 번만 그린다.
      closingLetter = stripGumihoSignature(closingLetter)
      permissions = normalizePermissions(rawPermissions).map((p) => {
        let text = CJK_TEST.test(p) ? sanitizeCJKArtifacts(p) : p
        if (text.includes('**')) text = fixFormattingArtifacts(text)
        return text.trim()
      })
      if (permissions.length !== 3) console.warn(`[v0] check permissions count ${permissions.length}`)

      // 수리 패스: 문제 카드(길이 초과, 반복 용어, Truth Bomb 중복, 같은 말)와 700자 넘는 편지만 AI 호출 한 번으로 다시 쓴다.
      const allowedRelations = collectAllowedRelations([
        finalFacts,
        romanceFacts,
        sajuForPrompt,
        submission.saju_data,
        notesMonthlyWindows,
        paidNotes,
      ])
      // 편지는 이름을 코드로 먼저 맞춘다. 이름이 이미 맞으면 그대로 둔다.
      const letterFirstNameEarly = displayName.split(' ')[0]
      const nameFix = ensureLetterFirstName(closingLetter, letterFirstNameEarly)
      if (nameFix.repaired) {
        console.warn('[v0] check letter name prepended by code')
        closingLetter = nameFix.text
      }
      letterNameRepairedByCode = nameFix.repaired
      const monthFacts = pipelineUsed === 'sections' ? buildMonthFacts(notesMonthlyWindows) : null
      const flaggedCards = findProblemCards(
        paidFacts as any[],
        [finalFacts?.lovePeak?.peak?.year, finalFacts?.lovePeak?.upcomingPeak?.year].filter((y) => y !== undefined && y !== null),
        { outsideTexts: [closingLetter, ...permissions], allowedRelations, sectionsMode: pipelineUsed === 'sections', yearRules: sectionYearRules, monthFacts },
      ).slice(0, REPAIR_MAX_CARDS)
      const closingTooLong = closingLetter.length > CLOSING_LETTER_MAX
      const closingPromise = closingLetter.match(PROMISE_PATTERN)?.[0] ?? null
      const longPermissions = permissions
        .map((text, i) => ({ text, i }))
        .filter((p) => p.text.length > PERMISSION_MAX_CHARS)
      if (flaggedCards.length > 0 || closingTooLong || closingPromise || longPermissions.length > 0) {
        const countKind = (kind: ProblemKind) => flaggedCards.filter((c) => c.problems.some((p) => p.kind === kind)).length
        console.log(
          `[v0] repair pass: flagged ${flaggedCards.length} cards (long ${countKind('long')}, repeated ${countKind('repeated')}, truth-bomb ${countKind('truth-bomb')}, duplicate ${countKind('duplicate')}, guard ${countKind('guard')}, promise ${countKind('promise')}, month ${countKind('month')})` +
            (closingTooLong || closingPromise ? ` + closing letter (${closingLetter.length} chars)` : ''),
        )
        const repairStart = Date.now()
        try {
          const rewrites = await repairProblemCards(
            flaggedCards,
            closingTooLong || closingPromise ? { text: closingLetter, tooLong: closingTooLong, promise: closingPromise } : null,
            finalFacts,
            longPermissions,
            pipelineUsed === 'sections' ? { limit: 380, sectionsMode: true, monthGuidance: monthFacts ? monthGuidance(monthFacts) : undefined } : {},
          )
          const cleanRewrite = (raw: string) => {
            let text = CJK_TEST.test(raw) ? sanitizeCJKArtifacts(raw) : raw
            if (text.includes('**') || /\([A-Z][a-zA-Z]*(?:-[A-Za-z]+)+\s*-\s*[^()]+\)/.test(text)) text = fixFormattingArtifacts(text)
            return text.trim()
          }
          for (const c of flaggedCards) {
            const raw = rewrites.get(String(c.index))
            if (!raw) continue
            let text = cleanRewrite(raw)
            if (!text) continue
            if (c.isTruthBomb && /^Truth Bomb:/i.test(c.text) && !/^Truth Bomb:/i.test(text)) text = `Truth Bomb: ${text}`
            const target = (paidFacts as any[])[c.sectionIdx]?.cards?.[c.cardIdx]
            if (target) (paidFacts as any[])[c.sectionIdx].cards[c.cardIdx] = { ...target, content: text }
          }
          const rewrittenLetter = rewrites.get('closing')
          if ((closingTooLong || closingPromise) && rewrittenLetter) {
            const text = cleanRewrite(rewrittenLetter)
            if (text && text.length <= CLOSING_LETTER_MAX && !PROMISE_PATTERN.test(text)) closingLetter = stripGumihoSignature(text)
          }
          for (const p of longPermissions) {
            const raw = rewrites.get(`permission-${p.i}`)
            if (!raw) continue
            const text = normalizePermissions([cleanRewrite(raw)])[0]
            if (text && text.length <= PERMISSION_MAX_CHARS) permissions[p.i] = text
          }
        } catch (repairError) {
          console.warn('[v0] repair pass failed, keeping original text:', repairError)
        }
        repairMsTotal += Date.now() - repairStart
        console.log(`[v0] repair pass done in ${Date.now() - repairStart} ms`)
      }

      // 편지가 여전히 900자를 넘거나 어색하게 끝나면 마지막 완결 문장에서 마무리한다(내용을 새로 붙이지 않는다).
      if (closingLetter) {
        const before = closingLetter.length
        closingLetter = finalizeClosingLetter(closingLetter)
        if (closingLetter.length !== before) console.warn(`[v0] Closing letter finalized: ${before} -> ${closingLetter.length} chars`)
      }

      // 편지 규칙을 코드로 확인한다. 하나라도 어기면 작은 수리 호출을 딱 한 번만 하고, 실패하면 원본을 유지한다.
      {
        const letterFirstName = displayName.split(' ')[0]
        const issue = findClosingLetterIssue(closingLetter, letterFirstName, letterNameRepairedByCode)
        if (issue) {
          console.log(`[v0] repair letter: ${issue}`)
          try {
            const truthBombs = (paidFacts as any[])
              .flatMap((s: any) => (Array.isArray(s?.cards) ? s.cards : []))
              .map((c: any) => String(c?.content ?? ''))
              .filter((t: string) => /^Truth Bomb:/i.test(t))
            let repaired = await repairClosingLetter(closingLetter, letterFirstName, issue, finalFacts, truthBombs)
            if (CJK_TEST.test(repaired)) repaired = sanitizeCJKArtifacts(repaired)
            if (repaired.includes('**')) repaired = fixFormattingArtifacts(repaired)
            repaired = finalizeClosingLetter(stripGumihoSignature(repaired))
            const stillBad = findClosingLetterIssue(repaired, letterFirstName)
            if (!stillBad) closingLetter = repaired
            else console.warn(`[v0] repair letter rejected (${stillBad}), keeping original`)
          } catch (letterRepairError) {
            console.warn('[v0] repair letter failed, keeping original:', letterRepairError)
          }
        }
        closingLetter = formatLetterParagraphs(closingLetter)
      }

    } catch (parseError) {
      console.error('[v0] Failed to parse Gemini response:', parseError)
      console.error('[v0] Raw response preview:', rawResponse.substring(0, 500))
      console.error('[v0] Raw response end:', rawResponse.substring(rawResponse.length - 500))
      return NextResponse.json({ error: 'Failed to parse AI response' }, { status: 500 })
    }

    {
      const allText = paidFacts
        .flatMap((s: any) => (Array.isArray(s?.cards) ? s.cards.map((c: any) => String(c?.content ?? '')) : []))
        .concat(closingLetter)
        .join('\n')
      const yearMismatches = findCycleYearMismatches(allText, finalFacts?.luckCycles?.all)
      if (yearMismatches.length > 0) {
        console.warn('[v0] check cycle-year mismatch', { found: yearMismatches, listed: finalFacts?.luckCycles?.all?.map((c: any) => c?.yearsActive) })
      }
    }

    logTiming('postprocess:done', { cards: paidFacts.reduce((n: number, s: any) => n + (Array.isArray(s?.cards) ? s.cards.length : 0), 0) })

    // hidden_cards 컬럼(레거시 이름)에 편지, 허락 ��장, 구슬 데이터를 함께 저장한다.
    const orb = finalFacts?.orb ?? null
    const hiddenCards =
      closingLetter || permissions.length > 0 || orb ? { closingLetter, permissions, orb } : undefined

    // 8. DB에 저장 (중복 방지: 기존 paid_full 있으면 upsert)
    const { data: existing } = await supabase
      .from('reports')
      .select('id')
      .eq('submission_id', submissionId)
      .eq('section_key', 'paid_full')
      .limit(1)
      .maybeSingle()

    let insertError
    if (existing?.id) {
      // 이미 존재하면 update
      const { error } = await supabase
        .from('reports')
        .update({
          facts: paidFacts,
          payment_id: payment.id,
          hidden_cards: hiddenCards,
        })
        .eq('id', existing.id)
      insertError = error
    } else {
      // 없으면 insert (hidden_cards 컬럼에 총평 편지를 저장 - 컬럼명은 레거시, 내용은 closingLetter)
      const { error } = await supabase
        .from('reports')
        .insert({
          submission_id: submissionId,
          payment_id: payment.id,
          section_key: 'paid_full',
          facts: paidFacts,
          ...(hiddenCards ? { hidden_cards: hiddenCards } : {}),
          is_free: false,
        })
      insertError = error
    }

    await notesSavePromise
    logTiming('db:upsert', { saveFailed: Boolean(insertError) })
    console.log('[v0] run summary', {
      notes_ms: notesMs,
      cards_ms: cardTimings,
      repair_ms: repairMsTotal,
      total_ms: Date.now() - t0,
      birth_country: String(submission.birth_country ?? ''),
      pipeline: pipelineUsed,
    })

    if (insertError) {
      console.error('[v0] Failed to save paid report:', insertError)
    }

    // submissions 테이블에 paid_report_url 저장
    // Always use the canonical production domain so "Find My Report" works reliably.
    // NEXT_PUBLIC_CANONICAL_URL must be set to https://my.sajume.com in Vercel env vars.
    const baseUrl = process.env.NEXT_PUBLIC_CANONICAL_URL ||
      process.env.NEXT_PUBLIC_BASE_URL ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000')
    const paidReportUrl = `${baseUrl}/report/${submissionId}/paid`

    const { error: urlUpdateError } = await supabase
      .from('submissions')
      .update({ paid_report_url: paidReportUrl })
      .eq('id', submissionId)

    if (urlUpdateError) {
      console.error('[v0] Failed to save paid_report_url:', urlUpdateError)
    }

    console.log(`[v0] Successfully generated ${paidFacts.length} paid facts`)

    return NextResponse.json({
      facts: paidFacts,
      closingLetter,
      permissions,
      orb,
      cached: false,
    })

  } catch (error) {
    // Keep route-level failures inside the handler response.
    console.error('[v0] Generate paid report error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  } finally {
    if (lockedSubmissionId) inFlightGenerations.delete(lockedSubmissionId)
  }
}
