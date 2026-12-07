// lib/saju/career.ts
// 커리어 계산기 (결정론적). AI 는 이 결과를 문장으로 옮기기만 한다.
//
// 읽는 순서 (자평진전 격국론):
//   Q1 그릇   : 월령의 격 = 겉으로 보이는 사회적 역할                       [표 A]
//   Q2 쥐는 힘: 일간 강약 3단 × 관성 상태 5종 = 조직을 쥐나, 짓눌리나       [표 D]  ← 무료 사실 2는 여기까지만 쓴다
//   Q3 중재자 : 성격(成格) 패턴 = 어떻게 일하나 / 패격·결여 = 어디서 마모되나 [표 B, C]
//   Q4 궁위   : 월주=겉 이미지, 일지=실제 무기, 시주=도구·결과물, 연주=출발점  [표 E]
//   + 업종·직업 예시, 증명 방식, 신살 색채, 원국 관계 신호
//   + 타이밍  : 중재자(상신)가 들어오는 때 = 열림, 압박 별만 들어오는 때 = 압박
//
// buildCareerV31 = 전체 계산 (한글 포함, 테스트·내부용)
// buildCareerFacts = 프롬프트용 영어 전용 요약 (한글 제거, 월별 배열 축소)

import { tenGod, group, POSITION_WEIGHT, type Group } from './expert-core'
import { yearGanzi, relationsOf } from './romance'

export const GROUPS: Group[] = ['비겁', '식상', '재성', '관성', '인성']
export const ELEMS = ['목', '화', '토', '금', '수'] as const
type El = (typeof ELEMS)[number]
export const STEM_EL: Record<string, El> = { 갑: '목', 을: '목', 병: '화', 정: '화', 무: '토', 기: '토', 경: '금', 신: '금', 임: '수', 계: '수' }
export const EL_EN: Record<El, string> = { 목: 'Wood', 화: 'Fire', 토: 'Earth', 금: 'Metal', 수: 'Water' }
// 본기 → 중기 → 여기 (expert-core 와 같은 순서)
export const HID: Record<string, string[]> = { 자: ['계', '임'], 축: ['기', '신', '계'], 인: ['갑', '병', '무'], 묘: ['을', '갑'], 진: ['무', '계', '을'], 사: ['병', '경', '무'], 오: ['정', '기', '병'], 미: ['기', '을', '정'], 신: ['경', '임', '무'], 유: ['신', '경'], 술: ['무', '정', '신'], 해: ['임', '갑', '무'] }
export const MAIN = (b: string) => HID[b][0]
export const GOD_EN: Record<string, string> = { 비견: 'Shoulder to Shoulder', 겁재: 'Rob Wealth', 식신: 'Eating God', 상관: 'Hurting Officer', 편재: 'Indirect Wealth', 정재: 'Direct Wealth', 편관: 'Seven Killings', 정관: 'Direct Officer', 편인: 'Indirect Seal', 정인: 'Direct Seal' }
export const GROUP_EN: Record<Group, string> = { 비겁: 'Peer', 식상: 'Output', 재성: 'Wealth', 관성: 'Officer', 인성: 'Resource' }

export const THRESHOLDS = {
  hiddenShare: 0.25,      // 지장간(중기·여기)은 자리 가중치의 25%만 반영
  formatGap: 20,          // A-B ≥ 20 독립형, ≤ -20 조직형, 그 사이 하이브리드 (만점 100: 일간 20 제외)
  prominent: 12,          // 이 점수 이상이거나 천간에 드러나면 "두드러진 십성"
  officerStrong: 25,
  credentialHigh: 25, credentialMid: 10,
  monthsAhead: 18, yearsAhead: 6,
  extremePeer: 60,        // 전문가 점수(만점 100) 기준 비겁 60 이상이면 '비겁 과다' 모드
}

// ---------------------------------------------------------------------------------------------
// 0. 십성별 가중 점수 (expert-core 의 자리 가중치 + 지장간 일부)
// ---------------------------------------------------------------------------------------------
const pairKey = (a: Group, b: Group) => [a, b].sort((x, y) => GROUPS.indexOf(x) - GROUPS.indexOf(y)).join('+')

type Pillars = { 연: [string, string]; 월: [string, string]; 일: [string, string]; 시: [string, string] | null }
export function pillarsOf(saju: any): Pillars {
  const k = (p: any) => (p?.fullNameKorean && p.fullNameKorean.length >= 2 ? ([p.fullNameKorean[0], p.fullNameKorean[1]] as [string, string]) : null)
  return { 연: k(saju.yearPillar)!, 월: k(saju.monthPillar)!, 일: k(saju.dayPillar)!, 시: k(saju.hourPillar) }
}

export interface GodScore { god: string; group: Group; score: number; visibleOnStem: boolean; positions: string[] }

export function godScores(saju: any): Record<string, GodScore> {
  const p = pillarsOf(saju)
  const dm = p.일[0]
  const out: Record<string, GodScore> = {}
  const add = (ch: string, w: number, pos: string, stem: boolean) => {
    const g = tenGod(dm, ch)
    out[g] ??= { god: g, group: group(dm, ch), score: 0, visibleOnStem: false, positions: [] }
    out[g].score += w
    if (stem) out[g].visibleOnStem = true
    if (!out[g].positions.includes(pos)) out[g].positions.push(pos)
  }
  const slots: Array<[string, string | null, number, boolean]> = [
    ['연간', p.연[0], POSITION_WEIGHT.연간, true], ['월간', p.월[0], POSITION_WEIGHT.월간, true], ['시간', p.시?.[0] ?? null, POSITION_WEIGHT.시간, true],
  ]
  for (const [pos, ch, w, stem] of slots) if (ch) add(ch, w, pos, stem)
  const brs: Array<[string, string | null, number]> = [['연지', p.연[1], POSITION_WEIGHT.연지], ['월지', p.월[1], POSITION_WEIGHT.월지], ['일지', p.일[1], POSITION_WEIGHT.일지], ['시지', p.시?.[1] ?? null, POSITION_WEIGHT.시지]]
  for (const [pos, b, w] of brs) {
    if (!b) continue
    HID[b].forEach((h, i) => add(h, i === 0 ? w : w * THRESHOLDS.hiddenShare, i === 0 ? pos : `${pos}(hidden)`, false))
  }
  for (const v of Object.values(out)) v.score = Math.round(v.score * 10) / 10
  return out
}
const sumOf = (s: Record<string, GodScore>, gods: string[]) => gods.reduce((n, g) => n + (s[g]?.score ?? 0), 0)

// ---------------------------------------------------------------------------------------------
// ① 일하는 형태
// ---------------------------------------------------------------------------------------------
const PERSONA: Record<string, { name: string; line: string }> = {
  'Independent+Strong': { name: 'The Self-Made Operator', line: 'Being managed feels physically draining; does best owning the whole result.' },
  'Independent+Weak': { name: 'The Sensitive Specialist', line: 'Dislikes control but should not carry full business risk alone; best as a high-skill freelancer or remote specialist with clear limits.' },
  'Hybrid+Strong': { name: 'The Autonomous Professional', line: 'Wants a structure to stand on and full say over their own territory inside it.' },
  'Hybrid+Weak': { name: 'The Protected Specialist', line: 'Shines as a specialist inside a stable team that guards their focus.' },
  'Organizational+Strong': { name: 'The Power Player', line: 'Climbs a structure to command it; uses the organisation as leverage.' },
  'Organizational+Weak': { name: 'The Trusted Backbone', line: 'Feels safest and performs best with clear rules and steady support.' },
}

export function workFormat(s: Record<string, GodScore>, strong: boolean) {
  const A = sumOf(s, ['비견', '겁재', '식신', '상관', '편재'])
  // 편관(칠살)은 신약에게는 압박(조직의 보호가 필요)이지만, 신강에게는 휘두르는 권력이다.
  // 그래서 신강이면 B 에서 편관을 뺀다 (사주아이: 신강 + 월지 편관 = "통제력을 무기로 삼는 독립적 리더").
  const B = sumOf(s, strong ? ['정관', '정재'] : ['편관', '정관', '정재'])
  const commandsPressure = strong && (s['편관']?.score ?? 0) >= 20
  const gap = Math.round((A - B) * 10) / 10
  const format = gap >= THRESHOLDS.formatGap ? 'Independent' : gap <= -THRESHOLDS.formatGap ? 'Organizational' : 'Hybrid'
  const officerMain = (s['편관']?.positions.some((p) => !p.includes('hidden')) ? 1 : 0) + (s['정관']?.positions.some((p) => !p.includes('hidden')) ? 1 : 0)
  const officerScore = sumOf(s, ['편관', '정관'])
  const officer =
    officerScore === 0 ? 'none' : officerMain === 0 ? 'hidden-only' : s['편관'] && s['정관'] ? 'mixed' : officerScore >= THRESHOLDS.officerStrong ? 'strong' : 'light'
  const OFFICER_EN: Record<string, string> = {
    none: 'No Officer star at all: rank, rules and hierarchy do not come naturally; a chain of command feels suffocating.',
    'hidden-only': 'Officer star only hidden inside branches: no visible rule-structure; hierarchy feels foreign, authority is something they build for themselves.',
    mixed: 'Both Officer stars present: pulled between wanting rank and resenting control; picky about which boss they accept.',
    strong: 'Strong Officer: duty, rules and rank are natural motivators.',
    light: 'Light Officer: accepts structure when it is fair and clearly earned.',
  }
  const key = `${format}+${strong ? 'Strong' : 'Weak'}`
  return { A: Math.round(A), B: Math.round(B), gap, format, commandsPressure, strength: strong ? 'Strong' : 'Weak', officer, officerNote: OFFICER_EN[officer], persona: PERSONA[key] }
}

// ---------------------------------------------------------------------------------------------
// ② 기본 성향: 두드러진 십성의 조합
// ---------------------------------------------------------------------------------------------
// 네 곳 공통 의미표 (공통 분모 #2)
export const TEN_GOD_WORK: Record<string, { style: string; roles: string }> = {
  비견: { style: 'self-directed, own pace, equal partnerships', roles: 'self-employment, freelance, independent expertise' },
  겁재: { style: 'competitive drive, network-driven, takes risks', roles: 'sales, trading, competition-based income' },
  식신: { style: 'steady hands-on output, craft, patient skill', roles: 'technical skills, production, food, hands-on craft' },
  상관: { style: 'sharp expression, original ideas, challenges rules', roles: 'content, design, planning, creator and critic roles' },
  편재: { style: 'reads opportunity and flow, deal-maker, wide reach', roles: 'business, sales, trade, investment, fast money flow' },
  정재: { style: 'careful, reliable, manages resources precisely', roles: 'stable income, corporate roles, financial management' },
  편관: { style: 'thrives under pressure and challenge, decisive', roles: 'competitive or pressure roles, crisis handling, enforcement' },
  정관: { style: 'orderly, responsible, reputation-minded', roles: 'organisations, government, law, administration' },
  편인: { style: 'unconventional insight, niche knowledge, intuition', roles: 'strategy, analysis, psychology, specialist niches' },
  정인: { style: 'learns deeply, collects credentials, protective', roles: 'education, research, counselling, certification-based careers' },
}

// 그룹 조합표: 키는 GROUPS 순서로 정렬한 "A+B". 같은 그룹 2개 = 그 그룹 과다.
const REL_NOTE: Record<string, string> = {
  '식상+관성': 'output star clashes with an Officer star: spots what is broken in the rules and redesigns it (reformer, process improver, critic), with friction toward bosses',
  '관성+비겁': 'an Officer star clashes with the self or peers: fights over rank and control; needs a role with its own authority',
  '재성+비겁': 'Wealth clashes with the self or peers: disputes over money and control; keep finances and decision rights clearly separate',
  '재성+인성': 'Wealth clashes with Resource: pulled between earning now and studying more',
  '식상+인성': 'Output clashes with Resource: new ideas fight old knowledge; overthinking can block delivery',
  '관성+재성': 'Wealth and Officer collide: results and rank are tied together; office politics around money',
  '식상+재성': 'Output and Wealth collide: monetising ideas is bumpy; pricing and contracts need care',
  '관성+인성': 'Officer and Resource collide: credentials versus hierarchy tension',
  '비겁+인성': 'Resource and self collide: independence versus dependence on support',
  '비겁+식상': 'self and output collide: restless with own work, frequent reinvention',
}
const SAME_NOTE: Record<Group, string> = {
  인성: 'two Resource stars clash: knowledge turf and internal politics wear them out in one long post; a specialist lane fits better than managing people',
  관성: 'two Officer stars clash: conflicting duties and bosses; one clear reporting line matters',
  재성: 'two Wealth stars clash: money sources compete; avoid running too many income streams at once',
  식상: 'two Output stars clash: projects compete for energy',
  비겁: 'peer stars clash: sharp decisiveness and turf control, with rivalry toward colleagues or partners (shares, partnerships)',
}
export function relationSignals(saju: any) {
  const p = pillarsOf(saju)
  const dm = p.일[0]
  const raw: string[] = [...(saju.jijiChung ?? []), ...(saju.cheongganChung ?? []), ...(saju.hyeong ?? []), ...(saju.pa ?? []), ...(saju.hae ?? []), ...(saju.wonjin ?? [])]
  const out: any[] = []
  for (const r of raw) {
    const parts = [...r.matchAll(/(연|월|일|시)(간|지)(.)/g)].map((m) => ({ pos: m[1] + m[2], ch: m[3], stem: m[2] === '간' }))
    if (parts.length < 2) continue
    const info = parts.slice(0, 2).map((x) => {
      if (x.pos === '일간') return { pos: x.pos, god: 'self', group: '비겁' as Group }
      const ch = x.stem ? x.ch : MAIN(x.ch)
      return { pos: x.pos, god: tenGod(dm, ch), group: group(dm, ch) }
    })
    const [a, b] = info
    const key = pairKey(a.group, b.group)
    const note = a.group === b.group ? SAME_NOTE[a.group] : REL_NOTE[key] ?? REL_NOTE[[b.group, a.group].join('+')]
    if (!note) continue
    const type = /충/.test(r) ? 'clash' : /형/.test(r) ? 'penalty' : /파/.test(r) ? 'break' : /원진/.test(r) ? 'resentment' : 'harm'
    out.push({ relation: r, type, between: `${a.god === 'self' ? 'Day Master' : GOD_EN[a.god]} (${a.pos}) vs ${b.god === 'self' ? 'Day Master' : GOD_EN[b.god]} (${b.pos})`, touchesCareerPalace: [a.pos, b.pos].includes('월지'), workMeaning: note })
  }
  const EL_KO: Record<string, El> = { 목: '목', 화: '화', 토: '토', 금: '금', 수: '수' }
  const dmEl = STEM_EL[dm]
  const HAP_NOTE: Record<Group, string> = {
    비겁: 'self-power is amplified: stubborn drive and stamina to push projects through alone',
    식상: 'output is amplified: ideas and skills want a public outlet',
    재성: 'wealth is amplified: strong instinct for money and deals',
    관성: 'structure is amplified: pulled toward titles, rules and responsibility',
    인성: 'resource is amplified: deep focus, learning and credentials feed the self, sometimes overheating it',
  }
  for (const r of [...(saju.jijiBanghap ?? []), ...(saju.jijiSamhap ?? []), ...(saju.jijiYughap ?? []), ...(saju.cheongganHap ?? [])] as string[]) {
    const el = r.match(/→(.)/)?.[1]
    if (!el || !EL_KO[el]) continue
    const g = GROUPS[(ELEMS.indexOf(EL_KO[el]) - ELEMS.indexOf(dmEl) + 5) % 5]
    const kind = /방합/.test(r) ? 'directional combination' : /삼합/.test(r) ? 'triple combination' : /육합/.test(r) ? 'branch combination' : 'stem combination'
    const withSelf = r.includes('일간')
    out.push({ relation: r, type: kind, between: `${EL_EN[EL_KO[el]]} (${GROUP_EN[g]}) formed`, touchesCareerPalace: r.includes('월지'),
      workMeaning: withSelf && g !== '비겁' ? `the Day Master binds itself to this energy (${GROUP_EN[g]}): it becomes a personal obsession and tool` : HAP_NOTE[g] })
  }
  // 직업궁(월지)을 건드리는 관계를 앞에
  return out.sort((x, y) => Number(y.touchesCareerPalace) - Number(x.touchesCareerPalace))
}

// ---------------------------------------------------------------------------------------------
// ③ 업종: 재성 오행 + 용신·희신 오행 → 상위 2개 오행 × 역할(최강 십성 그룹)
// ---------------------------------------------------------------------------------------------
export const INDUSTRY: Record<El, { field: string; byRole: Record<Group, string[]> }> = {
  목: { field: 'planning, development, education and content', byRole: {
    비겁: ['independent planner or consultant', 'own studio, academy or content label', 'freelance coach or writer'],
    식상: ['strategy or business planner', 'product or service development (R&D)', 'learning-content or brand creator'],
    재성: ['new-business or growth developer', 'edtech or education business', 'startup support or accelerator', 'wellness or lifestyle business'],
    관성: ['planning or HR/organisational development lead', 'project or programme director', 'education administration'],
    인성: ['R&D researcher or developer', 'teacher, lecturer or trainer', 'counsellor or coach', 'facilitator or mentor'] } },
  화: { field: 'media, marketing, beauty and hospitality', byRole: {
    비겁: ['personal brand or creator', 'freelance marketer', 'own beauty or lifestyle shop'],
    식상: ['marketing creative or content producer', 'presenter or performer', 'visual designer'],
    재성: ['brand or marketing business', 'beauty or hospitality business', 'event or entertainment producer'],
    관성: ['corporate communications manager', 'broadcast or media management', 'public relations office'],
    인성: ['PR or communications specialist', 'culture and media researcher', 'licensed beauty or aesthetics specialist'] } },
  토: { field: 'real estate, infrastructure, operations and systems', byRole: {
    비겁: ['property or asset owner-operator', 'independent business owner (own franchise or brand)', 'own café or food brand'],
    식상: ['systems or operations designer', 'interior or spatial designer', 'food product developer'],
    재성: ['real estate investment or development', 'asset or infrastructure management', 'health-food or daily-goods distribution', 'agri-food business'],
    관성: ['general manager or head of operations', 'construction or infrastructure project lead', 'public administration'],
    인성: ['licensed real estate, appraisal or property-law specialist', 'urban planning researcher', 'nutrition or food science'] } },
  금: { field: 'finance, law, technology and precision work', byRole: {
    비겁: ['independent finance or IT consultant', 'freelance developer', 'one-person precision studio'],
    식상: ['product or content planner for tech, finance or legal', 'R&D engineer or software developer', 'data visualisation and analytics', 'precision or jewellery designer'],
    재성: ['financial analyst or investment role', 'management or strategy consultant', 'personal-finance or investment advisor', 'fintech business'],
    관성: ['auditor, compliance or risk manager', 'quality control lead', 'legal administration'],
    인성: ['licensed accountant, tax or legal specialist', 'medical or lab specialist', 'certified data scientist'] } },
  수: { field: 'trade, distribution, travel, platforms and information', byRole: {
    비겁: ['independent trader or importer', 'freelance consultant for overseas markets', 'own online store'],
    식상: ['platform or e-commerce product planner', 'video or media content producer', 'travel or lifestyle content creator', 'UX writer or information designer'],
    재성: ['trade and sourcing manager', 'broker or intermediary (agency, matching, brokerage)', 'e-commerce or distribution business', 'deal sourcing and investment'],
    관성: ['logistics or supply-chain manager', 'customs or trade compliance', 'airline or shipping operations'],
    인성: ['researcher or analyst', 'translator or interpreter', 'UX researcher'] } },
}

const interleave = (groups: Group[], el: El) => {
  const out: Array<{ role: string; asA: string }> = []
  for (let i = 0; i < 2; i++) for (const g of groups) { const r = INDUSTRY[el].byRole[g][i]; if (r) out.push({ role: r, asA: GROUP_EN[g] }) }
  return out
}
export function industry(saju: any, s: Record<string, GodScore>, roleGroups: Group[], opts: { talentFirst?: boolean } = {}) {
  const dm = pillarsOf(saju).일[0]
  const dmEl = STEM_EL[dm]
  const elOfGroup = (g: Group): El => ELEMS[(ELEMS.indexOf(dmEl) + GROUPS.indexOf(g)) % 5]
  const e = saju.expert ?? {}
  const wealthEl = elOfGroup('재성')
  const wealthScore = sumOf(s, ['편재', '정재'])
  const score: Record<El, { pts: number; why: string[] }> = { 목: { pts: 0, why: [] }, 화: { pts: 0, why: [] }, 토: { pts: 0, why: [] }, 금: { pts: 0, why: [] }, 수: { pts: 0, why: [] } }
  const add = (el: El, pts: number, why: string) => { score[el].pts += pts; score[el].why.push(why) }
  // 사주아이: 돈이 흐르는 곳 = 재성 오행
  // 신강이면 재성이 쓸 수 있는 힘(+3), 신약이면 재성이 부담이라 한 단계 낮춘다(+2). 원국에 재성이 없으면 다시 -1.
  const wealthPts = (e.strong ? 3 : 2) - (wealthScore > 0 ? 0 : 1)
  add(wealthEl, wealthPts, wealthScore > 0 ? 'Wealth-star element (where money flows)' : 'Wealth-star element (absent in chart, opens with luck cycles)')
  // 청월당: 재성 + 희신 / 헤드라인 용신
  for (const k of (e.headline?.elements ?? []) as El[]) add(k, 2, 'headline Useful element')
  for (const g of (e.eokYong ?? []) as Group[]) add(elOfGroup(g), 2, 'strength-balance Useful element')
  for (const g of (e.eokHee ?? []) as Group[]) add(elOfGroup(g), 1, 'supporting element')
  // 과다하고 불리한 오행은 감점 (신강: 비겁·인성 / 신약: 관성·재성·식상 오행 중 이미 과한 것)
  // 신약이면 재성도 기신이다 (재중용비격처럼 재성이 과다하면 업종 1순위에서 빠져야 한다)
  // talentFirst(v3.1): 재능(식상)이 향하는 곳을 업종의 첫째로 읽는다. (신약 재성 감점은 11명 정답지가 지지하므로 유지)
  let talentGiven = false
  if (opts.talentFirst) {
    const out = Object.values(s).filter((x) => x.group === '식상').sort((a, b) => b.score - a.score)
    const outTot = out.reduce((n, x) => n + x.score, 0)
    const top = Object.values(s).sort((a, b) => b.score - a.score)[0]
    if (out[0] && outTot >= 25) talentGiven = true
    if (out[0] && outTot >= 25) add(elOfGroup('식상'), top?.group === '식상' ? 4 : 2, 'talent element (what their Output star points at)')
  }
  const bad: Group[] = e.strong ? ['비겁', '인성'] : ['관성', '식상', '재성']
  for (const g of bad) {
    const tot = Object.values(s).filter((x) => x.group === g).reduce((n, x) => n + x.score, 0)
    if (tot >= 30 && !(talentGiven && g === '식상')) add(elOfGroup(g), -2, 'already excessive in the chart')
  }
  // 동점이면: 대표 용신 > 억부 용신 > 희신 > 재성 순으로 앞에 둔다
  const rank = (why: string[]) => (why.includes('talent element (what their Output star points at)') ? 8 : 0) + (why.includes('headline Useful element') ? 4 : 0) + (why.includes('strength-balance Useful element') ? 2 : 0) + (why.includes('supporting element') ? 1 : 0)
  const ranked = (Object.entries(score) as [El, { pts: number; why: string[] }][]).filter(([, v]) => v.pts > 0).sort((a, b) => b[1].pts - a[1].pts || rank(b[1].why) - rank(a[1].why))
  const topEls = ranked.slice(0, 2)
  const wealthType = (s['편재']?.score ?? 0) >= (s['정재']?.score ?? 0)
    ? (s['편재'] ? 'Indirect Wealth leads: deal-based, irregular, larger money; sales, business, trading, investment, overseas reach' : null)
    : 'Direct Wealth leads: steady, accumulated money; salary, saving, managing finances, property over time'
  // 사주아이: 신강이라 인성이 기신이어도 일지 편인의 '전문 지식'은 감사·분석·특수 기술의 재료로 쓴다
  const personalSkill = Object.values(s)
    .filter((g) => (g.group === '인성' || g.group === '식상') && g.score >= 25 && g.positions.some((p) => /^(일지|시간|시지)$/.test(p)))
    .sort((a, b) => b.score - a.score)[0]
  const skillEl = personalSkill ? elOfGroup(personalSkill.group) : null
  const skillField = skillEl && score[skillEl].pts <= 0
    ? { element: EL_EN[skillEl], field: INDUSTRY[skillEl].field, because: [`${GOD_EN[personalSkill!.god]} sits in their own pillars (${personalSkill!.positions.filter((p) => !p.includes('hidden')).join(', ')}): the material of their specialist knowledge`],
        roles: interleave([personalSkill!.group, ...roleGroups.filter((g) => g !== personalSkill!.group)].slice(0, 2), skillEl).slice(0, 4) }
    : null
  const cnt: Record<string, number> = saju.elementCountBasicKorean ?? {}
  const totalChars = Object.values(cnt).reduce((a: number, b: any) => a + Number(b || 0), 0) || 8
  const baseEl = (ELEMS as readonly El[]).find((el) => (cnt[el] ?? 0) / totalChars >= 0.5)
  const baseField = baseEl && !topEls.some(([el]) => el === baseEl)
    ? { element: EL_EN[baseEl], field: INDUSTRY[baseEl].field, because: [`${cnt[baseEl]} of ${totalChars} characters are ${EL_EN[baseEl]}: the material they are built from (what they handle and own, not where they chase money)`],
        roles: interleave(roleGroups, baseEl).slice(0, 3) }
    : null
  return {
    skillField,
    baseField,
    wealthElement: EL_EN[wealthEl],
    wealthType,
    fields: topEls.map(([el, v]) => ({
      element: EL_EN[el], field: INDUSTRY[el].field, points: v.pts, because: v.why,
      roles: interleave(roleGroups, el).slice(0, 6),
    })),
    allScores: Object.fromEntries(ranked.map(([el, v]) => [EL_EN[el], v.pts])),
  }
}

// ---------------------------------------------------------------------------------------------
// ④ 증명 방식 (자격·전문성: 공통 분모 #4)
// ---------------------------------------------------------------------------------------------
export function proof(s: Record<string, GodScore>) {
  const seal = sumOf(s, ['정인', '편인'])
  const direct = (s['정인']?.score ?? 0) >= (s['편인']?.score ?? 0)
  const craft = s['식신']?.score ?? 0
  const level = seal >= THRESHOLDS.credentialHigh ? 'high' : seal >= THRESHOLDS.credentialMid ? 'medium' : 'low'
  const how =
    level === 'high' ? (direct ? 'formal credentials: a licence, degree or certification is the lever that turns talent into authority' : 'a rare niche skill: specialist knowledge few others hold, proven by depth rather than a title')
      : level === 'medium' ? 'one sharp certified skill on top of practical experience'
        : 'portfolio and results: proof by what they have shipped, not by titles'
  return { resourceScore: Math.round(seal), level, how, handsOnCraft: craft >= 10 ? 'hands-on craft skill (Eating God) is a second proof: show the work itself' : null }
}

// ---------------------------------------------------------------------------------------------
// ⑤ 신살 보정 (공통 분모 #3)
// ---------------------------------------------------------------------------------------------
export const SINSAL_MOD: Record<string, string> = {
  현침살: 'precision work: medical, IT, design, editing, detail-heavy craft',
  역마살: 'mobility: travel, trade, overseas markets, field work, remote or global roles',
  도화살: 'public visibility: content, social media, branding, client-facing roles',
  년살: 'public visibility and charm: client-facing, presentation',
  화개살: 'depth and solitude: art, research, philosophy, focused study',
  장성살: 'leadership: management, authority, leading a team',
  괴강: 'strong command: executive, law, crisis leadership',
  문창귀인: 'writing and study: education, research, content',
  학당귀인: 'learning: academia, teaching, certification',
  홍염살: 'attractiveness: beauty, fashion, personal brand',
  천을귀인: 'helpers appear: mentors and introductions open doors',
  양인살: 'blade star: leads from the front, competitive edge, crisis command',
  재고귀인: 'wealth vault: holding and growing heavy assets (property, infrastructure, long-term holdings)',
}
export function sinsalMods(saju: any) {
  const names = new Set<string>([
    ...(Object.values(saju.expertSinsal ?? {}).flat() as string[]),
    ...(Object.values(saju.hybridTwelveSinsal?.byDayBranch ?? {}) as string[]),
    ...(Object.values(saju.hybridTwelveSinsal?.byYearBranch ?? {}) as string[]),
  ])
  return Object.entries(SINSAL_MOD).filter(([n]) => names.has(n)).map(([n, v]) => ({ sinsal: n, modifier: v }))
}

// ---------------------------------------------------------------------------------------------
// ⑥ 타이밍: 대운(천간+지지) → 세운 → 월운
// ---------------------------------------------------------------------------------------------

export function natalOf(p: Pillars) {
  return {
    stems: { 연간: p.연[0], 월간: p.월[0], 일간: p.일[0], ...(p.시 ? { 시간: p.시[0] } : {}) } as Record<string, string>,
    branches: { 연지: p.연[1], 월지: p.월[1], 일지: p.일[1], ...(p.시 ? { 시지: p.시[1] } : {}) } as Record<string, string>,
  }
}

type Line = { ko: string; en: string }
const T = { present: 8, notable: 15, heavy: 40, peerFlood: 60 } // 십성 점수 기준 (자리 가중치 합 120, 지장간 25%)

// ---------------------------------------------------------------------------------------------
// 공통 측정값
// ---------------------------------------------------------------------------------------------
function measure(saju: any) {
  const s = godScores(saju)
  const g = (god: string) => s[god]?.score ?? 0
  const gt: Record<Group, number> = { 비겁: 0, 식상: 0, 재성: 0, 관성: 0, 인성: 0 }
  for (const x of Object.values(s)) gt[x.group] += x.score
  const onMain = (god: string) => !!s[god]?.positions.some((p) => !p.includes('hidden'))
  const e = saju.expert ?? {}
  const support: number = e.support ?? 0
  const band: 'strong' | 'midWeak' | 'weak' = support >= 60 ? 'strong' : support >= 45 ? 'midWeak' : 'weak'
  const strong = band === 'strong'
  const sinsal = new Set<string>([
    ...(Object.values(saju.expertSinsal ?? {}).flat() as string[]),
    ...(Object.values(saju.hybridTwelveSinsal?.byDayBranch ?? {}) as string[]),
    ...(Object.values(saju.hybridTwelveSinsal?.byYearBranch ?? {}) as string[]),
  ])
  return { s, g, gt, onMain, e, support, band, strong, sinsal }
}
type M = ReturnType<typeof measure>

// ---------------------------------------------------------------------------------------------
// 표 A. Q1 그릇 (격)
// ---------------------------------------------------------------------------------------------
const VESSEL: Record<string, Line> = {
  정관격: { ko: '조직의 기둥, 반듯한 간판을 단 사람', en: 'looks like a pillar of an organisation: upright, trusted, wears the title well' },
  편관격: { ko: '위기와 난제를 떠안는 해결사', en: 'the one handed the crises and hard problems' },
  정재격: { ko: '견적·자원·일정을 계산하는 치밀한 기획가', en: 'a meticulous planner who costs out resources, budgets and timelines' },
  편재격: { ko: '판을 벌리고 거래의 흐름을 읽는 사람', en: 'reads deals and opens up new playing fields' },
  식신격: { ko: '손기술로 꾸준히 만들어내는 장인', en: 'a maker who produces steadily with real skill' },
  상관격: { ko: '틀을 깨는 혁신가, 말과 기획의 사람', en: 'a rule-breaking innovator who works through words and ideas' },
  정인격: { ko: '자격과 학문으로 신뢰받는 사람', en: 'trusted for credentials, learning and sound judgement' },
  편인격: { ko: '남이 못 보는 것을 보는 니치 전문가', en: 'a niche expert who sees what others miss' },
  비견격: { ko: '맨손으로 자기 자리를 세운 자수성가 실무자', en: 'a self-made practitioner who built their own footing' },
  겁재격: { ko: '칼자루를 쥐고 승부하는 사람', en: 'a competitor who plays to win and holds the blade' },
}
function vessel(m: M) {
  const gyeok: string = (m.e.gyeok ?? '').replace('(본기)', '')
  const v = VESSEL[gyeok] ?? { ko: '자기 방식이 뚜렷한 사람', en: 'someone with a clear way of their own' }
  const outlier = m.e.outlier ? { ko: '외격 의심 (내격으로 읽음)', en: 'possible special structure; read as a normal chart' } : null
  return { gyeok, ...v, outlier }
}

// ---------------------------------------------------------------------------------------------
// 표 D. Q2 쥐는 힘: 강약 3단 × 관성 상태 5종 = 15칸
// ---------------------------------------------------------------------------------------------
type OfficerState = 'none' | 'hidden' | 'fit' | 'heavy' | 'mixed' | 'channeled'
function officerState(m: M, fmt: any): OfficerState {
  const off = m.gt['관성']
  if (off === 0) return 'none'
  if (!m.onMain('편관') && !m.onMain('정관')) return 'hidden'
  const mixed = m.onMain('편관') && m.onMain('정관')
  // 무거운 관성이라도 인성이 그 무게를 받아낼 만큼 크면(인성 ≥ 관성의 3/4) 짓눌리지 않고 '간판'으로 쓴다 (관인·살인상생).
  // 관살혼잡이어도 인성이 충분하면 풀린다. 단 신약(<45)은 인성이 있어도 관성 무게를 다 못 받는다.
  if ((off >= T.heavy || m.e.eokName === '관살태과격') && m.gt['인성'] >= off * 0.75 && m.band !== 'weak') return 'channeled'
  if (off >= T.heavy || m.e.eokName === '관살태과격') return 'heavy'
  if (mixed) return 'mixed'
  // 관성이 보이긴 하지만 나·표현(A)이 조직 신호(B)를 크게 넘으면 '숨은 관성'처럼 읽는다
  return fmt.gap >= 20 ? 'hidden' : 'fit'
}
const GRID: Record<string, Line> = {
  'strong.none': { ko: '조직의 부품이 아니라, 내 판을 직접 운영하는 자리', en: 'not a cog in anyone’s machine: runs their own board' },
  'strong.hidden': { ko: '조직의 부품이 아니라, 내 판을 직접 운영하는 자리 (위계는 낯설고 권한은 스스로 만든다)', en: 'not a cog in anyone’s machine: runs their own board; authority is something they build themselves' },
  'strong.channeled': { ko: '간판 있는 조직을 빌려 쓰되, 그 안에서 내 영역과 결재권은 확보하는 자리', en: 'borrows an established organisation’s name, keeping a territory and sign-off of their own inside it' },
  'midWeak.channeled': { ko: '간판 있는 조직을 빌려 쓰되, 그 안에서 내 영역과 결재권은 확보하는 자리', en: 'borrows an established organisation’s name, keeping a territory and sign-off of their own inside it' },
  'strong.fit': { ko: '조직을 발판 삼아 올라가 판을 쥐는 자리', en: 'uses an organisation as a launch pad and climbs to take control of it' },
  'strong.heavy': { ko: '큰 조직의 무게를 칼자루로 쥐는 자리: 압박이 곧 권력', en: 'holds the weight of a big structure like a blade: pressure becomes power' },
  'strong.mixed': { ko: '상사를 가려 받는다: 보고 라인 하나에, 실권이 있는 자리', en: 'picks their bosses: one reporting line and real authority' },
  'midWeak.none': { ko: '규칙이 느슨한 곳에서 내 방식으로 일하는 전문가', en: 'a specialist working their own way where rules are loose' },
  'midWeak.hidden': { ko: '간판 있는 조직을 빌려 쓰되, 그 안에서 내 영역과 결재권은 확보하는 자리', en: 'borrows an established organisation’s name, keeping a territory and sign-off of their own inside it' },
  'midWeak.fit': { ko: '공정한 구조 안의 전문가 트랙', en: 'an expert track inside a fair structure' },
  'midWeak.heavy': { ko: '조직 안에 있더라도 결재와 간섭에 묶이지 않는 나만의 독자 영역을 쥐는 자리', en: 'even inside an organisation, a territory of their own not tied to endless sign-offs and interference' },
  'midWeak.mixed': { ko: '간판은 빌리되 보고 라인이 하나인 독자 영역', en: 'borrows the name, but with one reporting line and a territory of their own' },
  'weak.none': { ko: '통제는 싫지만 위험을 혼자 다 지지 않는, 경계가 분명한 독립 전문가', en: 'free of control without carrying every risk alone: an independent specialist with clear boundaries' },
  'weak.hidden': { ko: '작은 팀이나 전문가 그룹 안에서 보호받으며 자기 몫을 하는 전문가', en: 'a protected specialist inside a small team or expert group' },
  'weak.fit': { ko: '시스템이 갖춰진 조직 안에서 보호받으며 실력을 쌓는 자리', en: 'inside a well-built system that protects them while their expertise grows' },
  'weak.heavy': { ko: '조직 안에 있더라도 결재와 간섭에 묶이지 않는 독자 영역 (라이선스·프로젝트 단위)', en: 'even inside an organisation, a territory of their own through a licence or self-contained projects' },
  'weak.mixed': { ko: '간판과 무대는 빌려 쓰되, 그 안에서 독립 영역(프로젝트·계약·라이선스)을 확보하는 자리', en: 'uses an organisation’s name and stage, but secures an independent territory inside it (projects, contracts, a licence)' },
}

// ---------------------------------------------------------------------------------------------
// 표 B. Q3 성격(成格) 패턴: 중재자가 있을 때 = 어떻게 일하나
// 표 C. Q3 패격·결여: 중재자가 없거나 깨졌을 때 = 어디서 마모되나
// ---------------------------------------------------------------------------------------------
interface Pattern {
  id: string; ko: string; en: string
  kind: 'formed' | 'broken' | 'absent'
  seat?: Line; avoid?: Line; relation?: Line
  roles?: Group[]        // 업종 표에서 쓸 역할 그룹
  mediator?: Group[]     // 이 사람에게 '열림'을 주는 별 (타이밍)
  pressure?: Group[]     // 중재자 없이 오면 압박인 별 (타이밍)
  stars: string[]        // 근거 십성 (Q4 궁위 표시용)
}

function patterns(m: M, rels: any[]): Pattern[] {
  const { g, gt, strong, band, sinsal, onMain } = m
  const out: Pattern[] = []
  const P = (p: Pattern) => out.push(p)
  const seal = gt['인성'], off = gt['관성'], wealth = gt['재성'], output = gt['식상'], peer = gt['비겁']
  const clashBetween = (a: string, b: string) => rels.some((r) => r.between?.includes(GOD_EN[a]) && r.between?.includes(GOD_EN[b]) && ['clash', 'penalty', 'break'].includes(r.type))

  // --- 성격 ---
  if (g('편관') >= T.notable && seal >= T.notable)
    P({ id: '살인상생', kind: 'formed', ko: '압박을 전문성으로 흡수하는 위기·리스크 전문가 (살인상생)', en: 'absorbs pressure with expertise: a crisis and risk specialist who stays cool when others burn out',
      seat: { ko: '남들이 기피하는 난제와 위기를 수습하는 해결사 자리', en: 'the troubleshooter who takes on the hard cases others avoid' },
      roles: ['인성', '관성'], mediator: strong ? [] : ['인성'], pressure: strong ? [] : ['관성'], stars: ['편관', '편인', '정인'] })
  else if (g('정관') >= T.notable && seal >= T.notable && !strong)
    P({ id: '관인상생', kind: 'formed', ko: '자격·직함·공적 신뢰로 올라가는 사람 (관인상생)', en: 'rises through credentials, titles and formal trust',
      seat: { ko: '자격·전문성으로 대체 불가능해지는 전문직 자리', en: 'a licensed or expert seat where their knowledge makes them irreplaceable' },
      roles: ['인성', '관성'], mediator: ['인성'], pressure: ['관성'], stars: ['정관', '정인', '편인'] })
  if (g('편관') >= T.notable && g('식신') >= 10 && band !== 'weak')
    P({ id: '식신제살', kind: 'formed', ko: '기술로 압박을 다스리는 해결사 (식신제살)', en: 'handles pressure with craft: calm skill in a crisis',
      seat: { ko: '위기 상황에서 기술로 판을 정리하는 실무 해결사', en: 'the hands-on fixer who settles crises with skill' },
      roles: ['식상', '관성'], mediator: ['식상'], stars: ['편관', '식신'] })
  if (strong && sinsal.has('양인살') && g('편관') >= T.notable)
    P({ id: '양인가살', kind: 'formed', ko: '칼자루를 쥔 지휘자 (양인가살)', en: 'commands from the front: the blade and the authority together',
      relation: { ko: '조직의 부품이 아니라, 칼자루를 쥐고 판을 직접 지휘하는 자리 (전문직·사업형 리더)', en: 'not a cog in anyone’s machine: holds the blade and runs the board, as a professional or business-minded leader' },
      seat: { ko: '총괄·결재권자 (직접 판을 지휘)', en: 'the person who signs off and runs the whole operation' },
      avoid: { ko: '위아래 눈치만 보는 애매한 중간관리자', en: 'vague middle-management squeezed from above and below' },
      roles: ['관성', '비겁'], mediator: ['관성'], stars: ['편관', '겁재'] })
  if (strong && sinsal.has('괴강'))
    P({ id: '괴강', kind: 'formed', ko: '결재를 직접 쥐어야 하는 우두머리 기질 (괴강)', en: 'a born commander who must hold the final sign-off',
      seat: { ko: '총괄·결재권자 (직접 판을 지휘)', en: 'the person who signs off and runs the whole operation' },
      avoid: { ko: '위아래 눈치만 보는 애매한 중간관리자', en: 'vague middle-management squeezed from above and below' },
      roles: ['관성'], stars: [] })
  if (strong && wealth >= T.notable && off >= T.notable)
    P({ id: '재생관', kind: 'formed', ko: '성과가 곧 직위가 되는 사람 (재생관)', en: 'results turn directly into rank',
      seat: { ko: '숫자·예산·실적을 쥐고 직위로 바꾸는 자리', en: 'the seat that owns numbers, budget and results, and turns them into rank' },
      roles: ['재성', '관성'], mediator: ['관성', '재성'], stars: ['정재', '편재', '정관', '편관'] })
  if (!strong && wealth >= T.notable && off >= T.notable)
    P({ id: '재관', kind: 'formed', ko: '숫자와 규칙을 함께 다루는 핵심 기획가', en: 'a core planner who handles both numbers and rules',
      seat: { ko: '숫자·예산·일정을 쥐는 핵심 기획 자리', en: 'the core planning seat that holds budget, numbers and timelines' },
      roles: ['재성', '관성'], stars: ['정재', '편재', '정관'] })
  if (g('식신') >= 10 && wealth >= T.notable && (band !== 'weak' || g('식신') >= 25))
    P({ id: '식신생재', kind: 'formed', ko: '기술·제품을 꾸준히 돈으로 바꾸는 사람 (식신생재)', en: 'turns a craft or product into steady money',
      seat: { ko: '자기 손으로 만든 결과물을 직접 파는 자리', en: 'a seat where they sell what they make themselves' },
      roles: ['식상', '재성'], mediator: ['식상', '재성'], stars: ['식신', '정재', '편재'] })
  if (g('상관') >= 10 && wealth >= T.notable && (band !== 'weak' || g('상관') >= 25))
    P({ id: '상관생재', kind: 'formed', ko: '아이디어와 말을 바로 돈으로 바꾸는 사람 (상관생재)', en: 'turns ideas and words straight into money',
      seat: { ko: '기획부터 마침표까지 전권을 쥐는 프로젝트 오너', en: 'owner of a project from first plan to final delivery' },
      roles: ['식상', '재성'], mediator: ['식상', '재성'], stars: ['상관', '편재', '정재'] })
  if (g('상관') >= 10 && seal >= T.notable)
    P({ id: '상관패인', kind: 'formed', ko: '날카로운 재능을 자격·학문으로 다듬은 전문가 (상관패인)', en: 'a sharp talent refined by credentials and study',
      seat: { ko: '기획부터 마침표까지 전권을 쥐는 프로젝트 오너', en: 'owner of a project from first plan to final delivery' },
      roles: ['식상', '인성'], mediator: ['인성'], stars: ['상관', '정인', '편인'] })
  if (strong && seal >= T.heavy)
    P({ id: '인중용재', kind: 'formed', ko: '생각과 지식이 넘쳐, 현장·실무로 빼낼 때 빛나는 사람 (인중용재)', en: 'so much knowledge that they shine only when it is pushed into real-world execution',
      seat: { ko: '자격·전문성으로 대체 불가능해지는 전문직 자리', en: 'a licensed or expert seat where their knowledge makes them irreplaceable' },
      avoid: { ko: '준비와 검토만 끝없이 반복하는 자리', en: 'roles that are all preparation and review, never delivery' },
      roles: ['인성', '재성'], mediator: ['재성', '식상'], pressure: ['인성'], stars: ['정인', '편인'] })
  if (strong && peer >= T.peerFlood)
    P({ id: '비겁과다', kind: 'formed', ko: '내 힘이 꽉 차서, 출구(표현·결과물)가 열릴 때 판이 커지는 사람', en: 'packed with self-power; the career opens when an outlet (output, launch) opens',
      relation: { ko: '조직의 부품이 아니라, 내 판을 직접 운영하는 자리', en: 'not a cog in anyone’s machine: runs their own board' },
      seat: { ko: '결정권이 100% 내게 있는, 내 이름을 건 독립 전문직·브랜드', en: 'an independent practice or brand under their own name, with 100% of the decisions' },
      roles: ['비겁', seal >= T.notable ? '인성' : '식상'], mediator: ['식상', '재성'], pressure: ['관성'], stars: ['비견', '겁재'] })
  else if (strong && peer >= T.heavy)
    P({ id: '비겁용관', kind: 'formed', ko: '경쟁과 고집을 규칙·권한으로 정리할 때 서는 리더', en: 'a leader once their drive is channelled through clear authority',
      seat: { ko: '자기 영역의 결재권을 쥔 실무 리더', en: 'a hands-on lead who holds the sign-off over their own area' },
      roles: ['비겁', '관성'], mediator: ['관성'], stars: ['비견', '겁재'] })
  if (!strong && wealth >= T.heavy)
    P({ id: '재중용비', kind: 'formed', ko: '일과 돈은 많은데, 팀·파트너가 있어야 감당하는 사람 (재다신약)', en: 'plenty of work and money on the table, carried best with a team or partner',
      seat: { ko: '숫자·예산·일정을 쥐는 핵심 기획 자리', en: 'the core planning seat that holds budget, numbers and timelines' },
      avoid: { ko: '몸으로 버티는 현장 노동, 감정 노동이 큰 영업', en: 'stamina-draining field work and emotional-labour sales' },
      roles: ['재성', '비겁'], mediator: ['비겁', '인성'], pressure: ['재성'], stars: ['정재', '편재'] })

  // --- 패격 ---
  if (g('상관') >= 10 && g('정관') >= T.present && (clashBetween('상관', '정관') || (onMain('상관') && onMain('정관')))) {
    const tamed = seal >= T.notable // 상관패인: 인성이 상관을 눌러 규칙과의 충돌이 '틀을 바꾸는 힘'이 된다
    P({ id: tamed ? '상관견관_패인' : '상관견관', kind: tamed ? 'formed' : 'broken',
      ko: tamed ? '틀과 부딪히는 재능을 전문성으로 다듬어, 규칙을 바꾸는 쪽에 서는 사람' : '틀을 깨는 혁신가: 상사·규칙과 정면으로 부딪힘 (상관견관)',
      en: tamed ? 'a rule-challenging talent, disciplined by expertise into someone who changes the rules' : 'an innovator who collides head-on with bosses and rules',
      relation: { ko: '조직의 간판과 무대는 빌려 쓰되, 그 안에서 내 독립 영역(프로젝트·계약·라이선스)을 철저히 확보하는 자리', en: 'uses an organisation’s name and stage, but firmly secures an independent territory inside it (projects, contracts, a licence)' },
      seat: { ko: '기획부터 마침표까지 전권을 쥐는 프로젝트 오너', en: 'owner of a project from first plan to final delivery' },
      avoid: tamed ? undefined : { ko: '줄서기와 사내 정치로 굴러가는 큰 조직', en: 'large organisations run on loyalty lines and office politics' },
      roles: ['식상'], mediator: ['인성', '재성'], stars: ['상관', '정관'] })
  }
  if (off >= T.heavy && seal < T.present && !strong)
    P({ id: '관살태과_무인', kind: 'broken', ko: '규율의 압박을 받아낼 완충(인성)이 없음', en: 'heavy rules and pressure with no buffer to absorb them',
      seat: { ko: '전문 라이선스·컨설팅·프로젝트 단위로 일하는 전문가 자리', en: 'a specialist working through a licence, consulting or self-contained projects' },
      avoid: { ko: '결재만 기다리는 일반 사무직, 상명하복 피라미드 조직', en: 'desk jobs that wait on approvals and rigid top-down pyramids' },
      roles: ['식상', '재성'], mediator: ['인성'], pressure: ['관성'], stars: ['정관', '편관'] })
  else if (off >= T.heavy && !strong && (band === 'weak' || seal < off * 0.75)) // 인성이 충분하면 짓눌림이 아니라 '간판'(channeled)
    P({ id: '관살태과', kind: 'broken', ko: '관성이 무거워 조직 생리는 잘 읽지만, 과도한 책임에 방전되기 쉬움', en: 'reads organisations instinctively, but heavy duty drains them',
      avoid: { ko: '줄서기와 파벌 싸움이 심한 큰 조직', en: 'large organisations run on factions and office politics' },
      mediator: ['인성'], pressure: ['관성'], stars: ['정관', '편관'] })
  if (onMain('편관') && onMain('정관') && off < T.heavy)
    P({ id: '관살혼잡', kind: 'broken', ko: '상사와 규칙이 여러 갈래라 보고 라인이 엉키기 쉬움', en: 'too many bosses and rule-sets pulling different ways',
      avoid: { ko: '보고 라인이 여러 개인 매트릭스 조직', en: 'matrix organisations with several reporting lines' }, stars: ['편관', '정관'] })
  if (g('편인') >= T.notable && g('식신') >= T.present && g('편인') > g('식신') * 1.5)
    P({ id: '편인도식', kind: 'broken', ko: '아이디어가 머릿속에서 막히기 쉬움: 마감과 외부 구조가 필요', en: 'ideas stall in the head; deadlines and outside structure set them free',
      avoid: { ko: '마감도 피드백도 없는 막연한 자리', en: 'open-ended roles with no deadlines or feedback' }, stars: ['편인', '식신'] })
  if (strong && peer >= T.heavy && wealth > 0)
    P({ id: '군겁쟁재', kind: 'broken', ko: '돈을 두고 동료·파트너와 다투기 쉬움 (군겁쟁재)', en: 'money tends to be contested by peers and partners',
      avoid: { ko: '동업·공동 지분·돈 거래가 얽힌 구조', en: 'partnerships, shared equity and lending between peers' }, stars: ['비견', '겁재'] })
  if (rels.some((r) => /politics|turf/i.test(r.workMeaning)))
    P({ id: '내부알력', kind: 'broken', ko: '같은 영역 안의 알력과 파벌에 지치기 쉬움', en: 'worn down by turf wars inside one domain',
      avoid: { ko: '줄서기와 파벌 싸움이 심한 큰 조직', en: 'large organisations run on factions and office politics' }, stars: [] })

  // --- 결여 ---
  if (output < 5) P({ id: '무식상', kind: 'absent', ko: '표현의 출구(식상)가 없음: 빈말·아부·자기 PR이 안 됨', en: 'no Output star: cannot do empty talk, flattery or self-promotion',
    avoid: { ko: '말로 사람을 홀리는 영업, 아부가 필요한 자리', en: 'charm-driven sales and roles that run on flattery' }, mediator: ['식상'], stars: [] })
  if (off === 0) P({ id: '무관', kind: 'absent', ko: '관성이 없음: 위계와 결재선이 몸에 맞지 않음', en: 'no Officer star: hierarchy and approval chains never fit',
    avoid: { ko: '결재 단계가 많은 관료제, 시키는 일만 하는 말단', en: 'layered bureaucracy and junior roles that only follow orders' }, stars: [] })
  else if (!onMain('편관') && !onMain('정관') && strong) P({ id: '관성숨음', kind: 'absent', ko: '관성이 지장간에만 숨어 있음: 위계가 낯섦', en: 'Officer only hidden: hierarchy feels foreign',
    avoid: { ko: '결재 단계가 많은 관료제, 시키는 일만 하는 말단', en: 'layered bureaucracy and junior roles that only follow orders' }, stars: [] })
  if (seal < 5 && off >= T.notable) P({ id: '무인성', kind: 'absent', ko: '인성이 없음: 수동적으로 버티는 구조를 견딜 장치가 없음', en: 'no Resource star: nothing to cushion passive waiting',
    avoid: { ko: '결재만 기다리는 일반 사무직', en: 'desk jobs that wait on approvals' }, mediator: ['인성'], stars: [] })
  if (peer < 8 && !strong) P({ id: '무비겁', kind: 'absent', ko: '비겁이 약함: 모든 위험을 혼자 지는 사업은 버거움', en: 'little Peer support: carrying a whole business alone is too heavy',
    avoid: { ko: '모든 위험을 혼자 지는 자본형 사업', en: 'capital-heavy businesses where they carry every risk alone' }, stars: [] })
  if (!strong && (band === 'weak' || peer + seal < 45) && !out.some((p) => p.avoid?.ko.includes('감정 노동')))
    P({ id: '신약체력', kind: 'absent', ko: '일간의 체력이 약해 몸과 감정을 갈아 넣는 일에 쉽게 소진됨', en: 'a lighter Day Master that burns out in stamina- and emotion-heavy work',
      avoid: { ko: '감정 노동이 큰 대면 서비스, 밀어붙이는 영업', en: 'emotional-labour service roles and pushy sales' }, stars: [] })
  // 상관견관_패인은 상관패인을 포함한다
  return out.some((p) => p.id === '상관견관_패인') ? out.filter((p) => p.id !== '상관패인') : out
}

// ---------------------------------------------------------------------------------------------
// 표 E. Q4 궁위: 겉(월주) / 실제 무기(일지) / 도구(시주) / 출발점(연주)
// ---------------------------------------------------------------------------------------------
const SEAT_ROLE: Record<string, Line> = {
  월간: { ko: '겉으로 보이는 직업 이미지', en: 'the outer professional image' }, 월지: { ko: '겉으로 보이는 직업 이미지 (직업궁)', en: 'the outer professional image (career palace)' },
  일지: { ko: '실제로 쓰는 무기', en: 'the weapon they actually use' },
  시간: { ko: '일하는 도구와 결과물', en: 'their working tools and output' }, 시지: { ko: '일하는 도구와 결과물', en: 'their working tools and output' },
  연간: { ko: '출발점의 재능, 숨은 출구', en: 'an early talent and hidden way out' }, 연지: { ko: '출발점의 재능, 숨은 출구', en: 'an early talent and hidden way out' },
}
function palaces(m: M, pats: Pattern[]) {
  const bp = (m as any).bp as Record<string, string>
  const KEY: Record<string, string> = { yearStem: '연간', yearBranch: '연지', monthStem: '월간', monthBranch: '월지', dayBranch: '일지', hourStem: '시간', hourBranch: '시지' }
  const key = new Set(pats.flatMap((p) => p.stars))
  const out: Array<{ position: string; star: string; meaning: Line; inPattern: boolean }> = []
  for (const [k, pos] of Object.entries(KEY)) {
    const god = bp?.[k]
    if (!god || god === '일간') continue
    const isOuter = pos.startsWith('월'), isWeapon = pos === '일지'
    if (isOuter || isWeapon || key.has(god)) out.push({ position: pos, star: GOD_EN[god] ?? god, meaning: SEAT_ROLE[pos], inPattern: key.has(god) })
  }
  // 겉(월주) vs 속(일지) 대비 문장: 사주아이의 "~처럼 보이지만 실제로는"
  const outer = out.find((x) => x.position === '월지') ?? out.find((x) => x.position === '월간')
  const inner = out.find((x) => x.position === '일지')
  const contrast = outer && inner && outer.star !== inner.star
    ? { ko: `겉(월주)은 ${outer.star}의 모습, 실제 무기(일지)는 ${inner.star}`, en: `outwardly ${outer.star} (month pillar); the real weapon is ${inner.star} (day branch)` }
    : null
  return { seats: out, contrast }
}

// ---------------------------------------------------------------------------------------------
// 표 F. 신살 색채 (판정은 바꾸지 않는다)
// ---------------------------------------------------------------------------------------------
const COLOR: Record<string, Line> = {
  괴강: { ko: '칼자루', en: 'the blade-holder' }, 양인살: { ko: '칼자루·승부사', en: 'blade and competitive edge' }, 백호살: { ko: '위기를 떠안는 해결사', en: 'the one who takes on the emergencies' },
  현침살: { ko: '결함을 귀신같이 잡아내는 정밀함', en: 'uncanny precision for spotting flaws' }, 학당귀인: { ko: '총명함', en: 'quick, scholarly mind' }, 문창귀인: { ko: '글과 기획의 재주', en: 'a gift for writing and planning' },
  역마살: { ko: '이동·해외·현장', en: 'mobility, travel and field work' }, 화개살: { ko: '깊이 파고드는 몰입', en: 'deep focus' }, 도화살: { ko: '사람을 끄는 노출', en: 'public pull' },
  홍염살: { ko: '감각적인 매력', en: 'magnetic style' }, 장성살: { ko: '앞에 서는 리더십', en: 'leadership presence' }, 천을귀인: { ko: '결정적 순간의 귀인', en: 'helpers at the decisive moment' }, 재고귀인: { ko: '큰 자산을 묶어 두는 금고', en: 'a vault for heavy assets' },
}

// ---------------------------------------------------------------------------------------------
// 타이밍: 중재자가 들어오면 '열림', 압박 별이 중재자 없이 들어오면 '압박'
// ---------------------------------------------------------------------------------------------
const STEMS10 = ['갑', '을', '병', '정', '무', '기', '경', '신', '임', '계']
const MONTH_BRANCHES = ['인', '묘', '진', '사', '오', '미', '신', '유', '술', '해', '자', '축']
const FIRST_MONTH_STEM: Record<string, string> = { 갑: '병', 기: '병', 을: '무', 경: '무', 병: '경', 신: '경', 정: '임', 임: '임', 무: '갑', 계: '갑' }
const THEME: Record<Group, string> = {
  관성: 'job, title, organisation', 재성: 'money and results', 식상: 'output, launch, change', 인성: 'credentials, documents, contracts', 비겁: 'peers, independence, shared ventures',
}

function timing(saju: any, today: Date, mediator: Group[], pressure: Group[], favorable: Group[], triggers: Group[], wealthHeavy: boolean) {
  const p = pillarsOf(saju)
  const dm = p.일[0]
  const natal = natalOf(p)
  const read = (stem: string, branch: string) => {
    const sG = group(dm, stem), bG = group(dm, MAIN(branch))
    const gs = [sG, bG]
    const med = gs.filter((x) => mediator.includes(x)).length
    const prs = gs.filter((x) => pressure.includes(x)).length
    const fav = gs.filter((x) => favorable.includes(x)).length
    const allRel = relationsOf(stem, branch, natal) as any[]
    const palace = allRel.filter((r) => String(r.with).includes('월지')).map((r) => ({ relation: r.en ?? r.label, polarity: r.polarity }))
    const dayBranchBad = allRel.some((r) => String(r.with).includes('일지') && r.polarity === 'bad')
    // 커리어 사건 = 커리어 별(관성·재성 또는 패턴이 정한 압박 별)이 '중재자와 함께' 올 때.
    // 중재자만 오면 회복·준비의 해, 압박 별만 오면 무리한 결정을 피할 해.
    const trig = gs.filter((x) => triggers.includes(x)).length
    let score = med + fav + (trig > 0 && med > 0 ? 2 : 0) + (trig > 0 && med === 0 && prs === 0 ? 1 : 0) - (med === 0 ? prs : 0)
    if (palace.some((r) => r.polarity === 'good')) score += 1
    return {
      stemGod: GOD_EN[tenGod(dm, stem)], branchGod: GOD_EN[tenGod(dm, MAIN(branch))], sG, bG,
      themes: [...new Set(gs)].map((x) => THEME[x]),
      opens: med > 0, pressured: prs > 0 && med === 0, careerPalace: palace, dayBranchBad, score,
      // 천간·지지 둘 다 중재자/트리거인 정도 (동점일 때 "해 전체가 커리어 별"인 해를 앞세운다)
      hits: gs.filter((x) => mediator.includes(x) || triggers.includes(x)).length,
    }
  }
  const decs: any[] = saju.decadeFortune?.decades ?? []
  const y0 = today.getFullYear()
  const cur = decs.find((d) => d.startYear <= y0 && y0 < d.endYear)
  const nxt = cur ? decs[decs.indexOf(cur) + 1] : null
  const dw = (d: any) => d && { pillar: d.ganziKorean, years: `${d.startYear}-${d.endYear - 1}`, ...read(d.ganziKorean[0], d.ganziKorean[1]) }
  const years = Array.from({ length: 6 }, (_, k) => { const y = y0 + k, gz = yearGanzi(y); return { year: y, pillar: gz, ...read(gz[0], gz[1]) } })
  const months = Array.from({ length: 18 }, (_, k) => {
    const d = new Date(today.getFullYear(), today.getMonth() + 1 + k, 15)
    const y = d.getFullYear(), mo = d.getMonth() + 1
    const sajuYear = mo === 1 ? y - 1 : y
    const idx = (mo - 2 + 12) % 12
    const stem = STEMS10[(STEMS10.indexOf(FIRST_MONTH_STEM[yearGanzi(sajuYear)[0]]) + idx) % 10]
    const branch = MONTH_BRANCHES[idx]
    const r = read(stem, branch)
    const yr = years.find((x) => x.year === sajuYear)
    const resonance = !!yr && r.opens && [r.sG, r.bG].some((x) => x === yr.sG || x === yr.bG)
    return { month: `${y}-${String(mo).padStart(2, '0')}`, pillar: stem + branch, ...r, score: r.score + (resonance ? 1 : 0) }
  })
  // 창: 점수가 (최고점-2) 이상인 달 중 가까운 3개. 사주아이는 '가까운 강한 달'을 고르되, 최고점 근처만 인정한다.
  const near = (pred: (x: any) => boolean, min: number) => {
    const hits = months.filter(pred)
    const top = Math.max(...hits.map((x) => x.score), min)
    const pool = hits.filter((x) => x.score >= Math.max(min, top - 2))
    return (pool.length ? pool : hits).slice(0, 3).map((x) => x.month)
  }
  // 올해(내년) 세운에 들어오는 비겁의 십성과 같은 십성이 월운에 오면 돈이 새는 달
  const peerGods = ['Shoulder to Shoulder', 'Rob Wealth']
  const yNext = years.find((y) => y.year === y0 + 1)
  const yearPeerGod = [yNext?.stemGod, yNext?.branchGod].find((g) => peerGods.includes(g as string)) as string | undefined
  const yPeer = null
  const has = (x: any, gp: Group) => x.sG === gp || x.bG === gp
  const strip = ({ sG, bG, ...rest }: any) => rest
  return {
    currentCycle: dw(cur) && strip(dw(cur)), nextCycle: dw(nxt) && strip(dw(nxt)),
    years: years.map(strip),
    // 동점이면 가까운 해. 단 올해가 4개월도 안 남았으면 동점일 때 내년을 앞세운다
    // 최고 해: 점수 → 천간·지지가 모두 커리어 별인 해 → (같으면) 가까운 해. 동점이 많아 앞선 해가 이기기만 하는 편향을 줄인다.
    bestCareerYear: [...years].sort((a, b) => b.score - a.score || b.hits - a.hits || (a.year === y0 && today.getMonth() >= 8 ? 1 : b.year === y0 && today.getMonth() >= 8 ? -1 : a.year - b.year))[0]?.year ?? null,
    // 그래도 같은 점수·같은 hits 로 묶이는 해들 (설명할 때 "2027 또는 2028"처럼 폭으로 말할 수 있게)
    bestCareerYearsTied: (() => { const top = [...years].sort((a, b) => b.score - a.score || b.hits - a.hits)[0]; return top ? years.filter((y) => y.score === top.score && y.hits === top.hits).map((y) => y.year) : [] })(),
    // '열리는 구간': 최고점과 1점 이내 차이인 해 전부 (단일 해 대신 구간으로 말할 수 있게)
    openingYears: (() => { const top = Math.max(...years.map((y) => y.score)); return top > 0 ? years.filter((y) => y.score >= top - 1).map((y) => y.year) : [] })(),
    cautionYears: years.filter((y) => y.careerPalace.some((r) => r.polarity === 'bad')).map((y) => ({ year: y.year, relations: y.careerPalace.filter((r) => r.polarity === 'bad').map((r) => r.relation) })),
    windows: {
      opening: near((x) => x.opens, 3),                 // 중재자가 오는 달: 이직·승진·권한·도약
      pressure: months.filter((x) => x.pressured).slice(0, 4).map((x) => x.month), // 압박 별만 오는 달: 무리한 결정 금지
      money: near((x) => has(x, '재성'), 2),
      credentials: near((x) => has(x, '인성'), 2),
      launch: near((x) => has(x, '식상'), 2),
      // 돈이 새는 달: 비겁이 들어오는데 원국에 재성이 무거울 때 (군겁쟁재·재다신약). 일지가 충·형 받는 달은 '내 자리가 흔들리는 달'
      moneyLeak: wealthHeavy ? months.filter((x) => x.opens !== undefined && (x.sG === yPeer || x.bG === yPeer ? false : false) || [x.stemGod, x.branchGod].some((g) => g === yearPeerGod && yearPeerGod)).slice(0, 3).map((x) => x.month) : [],
      dayBranchShake: months.filter((x) => x.dayBranchBad).slice(0, 4).map((x) => x.month),
      workplaceFriction: months.filter((x) => x.careerPalace.some((r: any) => r.polarity === 'bad')).map((x) => x.month),
    },
    months: months.map(strip),
    mediatorStars: mediator.map((x) => GROUP_EN[x]),
    pressureStars: pressure.map((x) => GROUP_EN[x]),
  }
}

// ---------------------------------------------------------------------------------------------
// 합본
// ---------------------------------------------------------------------------------------------
export function buildCareerV31(saju: any, today = new Date()) {
  const m = measure(saju)
  ;(m as any).bp = saju.tenGods?.byPosition ?? {}
  const fmt = workFormat(m.s, m.strong)
  const rels = relationSignals(saju)
  const pats = patterns(m, rels)
  const state = officerState(m, fmt)

  // Q2 관계 문장: 패턴이 관계를 직접 말하면(양인가살·비겁과다·상관견관) 그것이 우선, 아니면 15칸 표
  const override = pats.find((p) => p.relation)
  const relation: Line = override?.relation ?? GRID[`${m.band}.${state}`]

  // 앉을 자리·피할 자리: 패턴 순서대로, 중복 제거
  const uniq = (xs: Line[]) => xs.filter((x, i) => xs.findIndex((y) => y.ko === x.ko) === i)
  const seats = uniq(pats.filter((p) => p.seat).map((p) => p.seat!)).slice(0, 3)
  const avoid = uniq(pats.filter((p) => p.avoid).map((p) => p.avoid!)).slice(0, 3)

  // 업종 역할 그룹: 성격 패턴이 정한 역할 → 없으면 두드러진 십성
  let roleGroups = [...new Set(pats.filter((p) => p.kind === 'formed' || p.kind === 'broken').flatMap((p) => p.roles ?? []))].slice(0, 3) as Group[]
  if (!roleGroups.length) roleGroups = [...new Set(Object.values(m.s).sort((a, b) => b.score - a.score).slice(0, 2).map((x) => x.group))]
  const ind = industry(saju, m.s, roleGroups, { talentFirst: true })

  // 타이밍 별: 패턴의 중재자 → 없으면 억부 용신. 조후가 급하면 조후 오행도 유리
  const dmEl = STEM_EL[pillarsOf(saju).일[0]]
  const elGroup = (el: string) => GROUPS[(ELEMS.indexOf(el as any) - ELEMS.indexOf(dmEl as any) + 5) % 5]
  let mediator = [...new Set(pats.flatMap((p) => p.mediator ?? []))] as Group[]
  if (!mediator.length) mediator = (m.e.eokYong ?? []) as Group[]
  const pressure = [...new Set(pats.flatMap((p) => p.pressure ?? []))].filter((x) => !mediator.includes(x as Group)) as Group[]
  const johu = m.e.johu?.urgent ? ((m.e.headline?.elements ?? []) as string[]).map(elGroup) : []
  const triggers = [...new Set<Group>(['관성', '재성', ...pressure, ...(pats.some((p) => p.id === '비겁과다') ? (['식상'] as Group[]) : [])])]
  const favorable = [...new Set([...(m.e.eokYong ?? []), ...(m.e.eokHee ?? []), ...johu])] as Group[]

  const color = [...m.sinsal].filter((n) => COLOR[n]).map((n) => ({ sinsal: n, word: COLOR[n] }))
  const pal = palaces(m, pats)
  const v = vessel(m)

  return {
    note: 'FINAL code-computed career reading (v3.1). Read it in this order: vessel → grip → method/wear → outer vs inner → timing. Use the given lines; do not invent new judgements.',
    q1_vessel: v,
    q2_grip: { band: m.band, supportScore: m.support, officerState: state, workFormat: { A: fmt.A, B: fmt.B, format: fmt.format }, relation },
    q3_formed: pats.filter((p) => p.kind === 'formed').map(({ id, ko, en }) => ({ id, ko, en })),
    q3_wear: pats.filter((p) => p.kind !== 'formed').map(({ id, ko, en }) => ({ id, ko, en })),
    seats, avoid,
    q4_palaces: pal,
    color,
    prominentStars: Object.values(m.s).sort((a, b) => b.score - a.score).slice(0, 4).map((x) => ({ star: GOD_EN[x.god], score: x.score, positions: x.positions, ...TEN_GOD_WORK[x.god] })),
    relationSignals: rels,
    industry: ind,
    proof: proof(m.s),
    sinsalModifiers: sinsalMods(saju),
    timing: timing(saju, today, mediator, pressure, favorable, triggers, m.gt['재성'] >= T.heavy),
    summaryKo: `[그릇] ${v.ko} / [관계] ${relation.ko} / [방법] ${pats.filter((p) => p.kind === 'formed').map((p) => p.id).join(', ') || '-'} / [마모] ${pats.filter((p) => p.kind !== 'formed').map((p) => p.id).join(', ') || '-'} / [자리] ${seats.map((x) => x.ko).join(' · ')} / [피할 곳] ${avoid.map((x) => x.ko).join(' · ')}${pal.contrast ? ' / [겉·속] ' + pal.contrast.ko : ''}`,
  }
}

// ---------------------------------------------------------------------------------------------
// 프롬프트용 영어 전용 요약
// ---------------------------------------------------------------------------------------------
const POS_EN: Record<string, string> = { 연간: 'Year Stem', 연지: 'Year Branch', 월간: 'Month Stem', 월지: 'Month Branch', 일지: 'Day Branch', 시간: 'Hour Stem', 시지: 'Hour Branch' }
const posEn = (s: string) => s.replace(/(연간|연지|월간|월지|일지|시간|시지)/g, (m) => POS_EN[m]).replace('(hidden)', ' (hidden stem)')
const CJK_RE = /[ᄀ-ᇿ㄰-㆏가-힯㐀-䶿一-鿿豈-﫿]/
const dropCjk = (v: any): any => {
  if (typeof v === 'string') return CJK_RE.test(v) ? undefined : v
  if (Array.isArray(v)) return v.map(dropCjk).filter((x) => x !== undefined)
  if (v && typeof v === 'object') {
    const o: any = {}
    for (const [k, x] of Object.entries(v)) {
      if (CJK_RE.test(k) || /^(ko|summaryKo)$/.test(k)) continue
      const w = dropCjk(x)
      if (w !== undefined && !(Array.isArray(w) && w.length === 0)) o[k] = w
    }
    return o
  }
  return v
}

/** 영어 전용, 한글 없음. 프롬프트(finalFacts.career)와 무료 사실 2, 구미호가 같은 값을 쓴다. */
export function buildCareerFacts(saju: any, today = new Date()) {
  const c: any = buildCareerV31(saju, today)
  const t = c.timing
  const en = (l: any) => l?.en
  const facts = {
    note: 'FINAL code-computed career reading. Read in this order: vessel, grip, how they work, where it wears them down, seats, then fields, then timing. These are decided by code: do not add judgements, fields or job titles that are not listed here.',
    vessel: en(c.q1_vessel),
    grip: { strengthBand: c.q2_grip.band, officerState: c.q2_grip.officerState, relationToOrganisations: en(c.q2_grip.relation) },
    howTheyWork: c.q3_formed.map((p: any) => p.en),
    whereItWearsThemDown: c.q3_wear.map((p: any) => p.en),
    seatsThatFit: c.seats.map(en),
    seatsToAvoid: c.avoid.map(en),
    outerVersusInner: en(c.q4_palaces.contrast),
    palaces: c.q4_palaces.seats.map((x: any) => ({ position: POS_EN[x.position] ?? x.position, star: x.star, meaning: en(x.meaning) })),
    flavour: c.color.map((x: any) => en(x.word)),
    standoutStars: c.prominentStars.map((x: any) => ({ star: x.star, positions: (x.positions as string[]).map(posEn), style: x.style, roles: x.roles })),
    proof: { level: c.proof.level, how: c.proof.how, handsOnCraft: c.proof.handsOnCraft },
    fields: {
      baseField: c.industry.baseField, skillField: c.industry.skillField, wealthType: c.industry.wealthType,
      ranked: c.industry.fields.map((f: any, i: number) => ({ rank: i + 1, field: f.field, roles: f.roles.map((r: any) => r.role) })),
    },
    relationsInChart: (c.relationSignals as any[]).slice(0, 5),
    timing: {
      currentCycle: t.currentCycle && { years: t.currentCycle.years, opens: t.currentCycle.opens, pressured: t.currentCycle.pressured, themes: t.currentCycle.themes },
      nextCycle: t.nextCycle && { years: t.nextCycle.years, opens: t.nextCycle.opens, pressured: t.nextCycle.pressured, themes: t.nextCycle.themes },
      years: t.years.map((y: any) => ({ year: y.year, score: y.score, opens: y.opens, pressured: y.pressured, themes: y.themes })),
      bestCareerYear: t.bestCareerYear,
      openingYears: (t.openingYears ?? []).map((y: any) => (typeof y === 'number' ? y : y.year)),
      cautionYears: t.cautionYears,
      windows: t.windows,
      openingStars: t.mediatorStars, pressureStars: t.pressureStars,
    },
  }
  return dropCjk(facts)
}

/** 무료 사실 2용: 직업명·분야·연도 없이 "일하는 구조"만. Q2(쥐는 힘)와 마모 한 줄까지. */
export function buildCareerStructure(saju: any) {
  const c: any = buildCareerV31(saju, new Date())
  const state: OfficerState = c.q2_grip.officerState
  const format = state === 'none' || state === 'hidden' ? 'Independent' : state === 'fit' ? 'Organizational' : 'Hybrid'
  const strength = c.q2_grip.band === 'strong' ? 'Strong' : 'Weak'
  return {
    format, strength, label: `${format} + ${strength} Day Master`,
    strongStructure: c.q2_grip.relation.en as string,
    drainingStructure: (c.avoid[0]?.en ?? null) as string | null,
    officerState: state,
    fields: (c.industry.fields as any[]).map((f) => ({ field: f.field as string, roles: (f.roles as any[]).map((r) => r.role as string) })),
  }
}
