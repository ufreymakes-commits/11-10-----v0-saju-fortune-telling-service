// 섹션 1·2용 "타고난 구조" 블록. 어떤 사주가 와도 같은 규칙으로 계산하고, 결과는 평이한 영어 문장으로 만든다.
// 사주 용어는 내부 근거(evidence)로만 쓰고, 카드에는 장면/일상 언어로만 풀게 한다(프롬프트에서 강제).

const HANJA_STEM_TO_KO: Record<string, string> = { 甲: '갑', 乙: '을', 丙: '병', 丁: '정', 戊: '무', 己: '기', 庚: '경', 辛: '신', 壬: '임', 癸: '계' }
const HANJA_BRANCH_TO_KO: Record<string, string> = { 子: '자', 丑: '축', 寅: '인', 卯: '묘', 辰: '진', 巳: '사', 午: '오', 未: '미', 申: '신', 酉: '유', 戌: '술', 亥: '해' }

// 일간 → 자연 풍경
const STEM_SCENE: Record<string, string> = {
  갑: 'a tall tree standing alone, reaching straight up',
  을: 'a vine or wildflower that bends around obstacles and still gets to the light',
  병: 'the midday sun, bright and warming everything it touches',
  정: 'a candle or lamp in a dark room, small but it lights up the people near it',
  무: 'a big mountain, steady and slow to move',
  기: 'a stretch of farmland or garden soil, quietly growing what others plant in it',
  경: 'raw iron or an axe, hard and straight, needs to be shaped by pressure',
  신: 'a polished jewel, delicate, easily scratched, noticed for its shine',
  임: 'a wide ocean or big river, deep and moving, hard to contain',
  계: 'soft rain or a spring of water, gentle, seeping into everything',
}
// 태어난 달의 지지 → 계절 (달 지지가 일간의 환경)
const MONTH_SEASON: Record<string, string> = {
  인: 'early spring, things just starting to grow', 묘: 'full spring, everything growing', 진: 'late spring, damp and turning toward summer',
  사: 'early summer, heat rising', 오: 'midsummer, the hottest and brightest time', 미: 'late summer, hot and dry',
  신: 'early autumn, the first cool and the harvest starting', 유: 'full autumn, crisp and clear', 술: 'late autumn, dry and heading toward winter',
  해: 'early winter, cold settling in', 자: 'midwinter, the coldest and stillest time', 축: 'late winter, frozen ground waiting for spring',
}
const EL_KO_TO_EN: Record<string, string> = { 목: 'wood', 화: 'fire', 토: 'earth', 금: 'metal', 수: 'water' }
const EL_MEANING: Record<string, { lots: string; lack: string }> = {
  wood: { lots: 'a strong drive to start, grow and stretch into new things', lack: 'trouble starting new things and stretching toward growth; ideas stay inside' },
  fire: { lots: 'lots of warmth, visible expression, passion that shows on the face', lack: 'a muted spark; enthusiasm and showing yourself take effort' },
  earth: { lots: 'stubborn steadiness, a strong need for stability and a habit of carrying everyone', lack: 'little grounding; hard to settle, easy to feel unmoored' },
  metal: { lots: 'sharp judgment, high standards, a habit of cutting things off cleanly', lack: 'trouble drawing firm lines and finishing or cutting things off' },
  water: { lots: 'deep thinking, adaptability and a rich inner world that can overthink', lack: 'little flow or reflection; running without pausing to think' },
}
// 십성 그룹 → 일상 의미
const GROUP_MEANING: Record<string, { lots: string; lack: string }> = {
  비겁: { lots: 'a strong sense of self, rivalry with peers, a habit of sharing or splitting what you have', lack: 'weak sense of "me versus them", easily led by others' },
  식상: { lots: 'a need to express, make, talk and create; talent that wants an outlet', lack: 'trouble putting feelings and talents into words or output; keeps them inside' },
  재성: { lots: 'practical, money-minded, drawn to concrete results', lack: 'money and practical results do not come naturally and need deliberate effort' },
  관성: { lots: 'lots of rules, duty and pressure from outside; feels watched or judged', lack: 'little outside structure; resists rules, bosses and being told what to do, and has to build discipline from inside' },
  인성: { lots: 'lots of support, learning and protection; thinks a lot before acting', lack: 'little backing or shelter; learned to rely on yourself early' },
}
const GROUP_EN: Record<string, string> = { 비겁: 'self and peers', 식상: 'expression and talent', 재성: 'money and practical results', 관성: 'rules and outside pressure', 인성: 'support and learning' }
const GROUP_NEED: Record<string, string> = { 비겁: 'standing up for yourself and good allies', 식상: 'an outlet to express and create', 재성: 'practical, concrete results', 관성: 'structure, rules and responsibility', 인성: 'learning, mentors and protection' }
const SINGLE_EN: Record<string, string> = { 비견: 'a peer who matches you', 겁재: 'a rival who competes with you', 식신: 'easy, relaxed self-expression', 상관: 'sharp, rebellious self-expression', 편재: 'big, irregular money chances', 정재: 'steady earned income', 편관: 'tough pressure from outside', 정관: 'orderly rules and recognition', 편인: 'unconventional learning', 정인: 'caring support and formal learning' }
const JOHU_PLAIN: Record<string, string> = {
  조열: 'the chart runs hot and dry, so cooling and moisture (calm, rest, water, quiet) are what it needs most',
  한습: 'the chart runs cold and damp, so warmth (movement, sunlight, company, action) is what it needs most',
}

export interface NatalProfile {
  landscape: { sceneOfDayMaster: string; season: string; dominantFeeling: string; summary: string } | null
  elementBalance: { shares: Record<string, number>; dominant: string[]; scarce: string[]; lines: string[] } | null
  tenGodBalance: { shares: Record<string, number>; dominant: string[]; scarce: string[]; lines: string[]; missingSingles: string[] } | null
  structure: { selfStrength: string; whatTheChartNeeds: string; climate: string | null; whatToCarryOnCards: string } | null
}

const pct = (x: number, tot: number) => (tot > 0 ? Math.round((x / tot) * 100) : 0)

export function buildNatalProfile(saju: any): NatalProfile {
  const dmRaw = saju?.dayMaster ?? saju?.dayPillar?.stem ?? ''
  const dm = HANJA_STEM_TO_KO[dmRaw] ?? saju?.dayMasterKorean ?? dmRaw
  const mbRaw = saju?.monthPillar?.branch ?? ''
  const mb = HANJA_BRANCH_TO_KO[mbRaw] ?? mbRaw

  // 1) 풍경
  const scene = STEM_SCENE[dm]
  const season = MONTH_SEASON[mb]
  // 오행 분포(지장간 포함)
  const bal: Record<string, number> | undefined = saju?.elementBalanceWithHiddenStemsKorean
  let elementBalance: NatalProfile['elementBalance'] = null
  let dominantFeeling = ''
  if (bal) {
    const tot = Object.values(bal).reduce((a, b) => a + (Number(b) || 0), 0)
    const shares: Record<string, number> = {}
    for (const [k, v] of Object.entries(bal)) shares[EL_KO_TO_EN[k] ?? k] = pct(Number(v) || 0, tot)
    const dominant = Object.entries(shares).filter(([, v]) => v >= 28).map(([k]) => k)
    const scarce = Object.entries(shares).filter(([, v]) => v <= 7).map(([k]) => k)
    const lines = [
      ...dominant.map((e) => `Lots of ${e} (${shares[e]}%): ${EL_MEANING[e]?.lots ?? ''}`),
      ...scarce.map((e) => `Very little ${e} (${shares[e]}%): ${EL_MEANING[e]?.lack ?? ''}`),
    ]
    elementBalance = { shares, dominant, scarce, lines }
    dominantFeeling = dominant.map((e) => EL_MEANING[e]?.lots).filter(Boolean).join('; ')
  }
  const landscape = scene && season
    ? {
        sceneOfDayMaster: scene,
        season,
        dominantFeeling,
        summary: `Picture this person as ${scene}, born in ${season}.`,
      }
    : null

  // 2) 십성 그룹 과다/결핍
  const totals: Record<string, number> | undefined = saju?.expert?.totals
  let tenGodBalance: NatalProfile['tenGodBalance'] = null
  if (totals) {
    const tot = Object.values(totals).reduce((a, b) => a + (Number(b) || 0), 0)
    const shares: Record<string, number> = {}
    for (const [k, v] of Object.entries(totals)) shares[GROUP_EN[k] ?? k] = pct(Number(v) || 0, tot)
    const koOf = (en: string) => Object.keys(GROUP_EN).find((k) => GROUP_EN[k] === en) ?? en
    const dominant = Object.entries(shares).filter(([, v]) => v >= 30).map(([k]) => k)
    const scarce = Object.entries(shares).filter(([, v]) => v <= 5).map(([k]) => k)
    const lines = [
      ...dominant.map((g) => `Overflowing theme "${g}" (${shares[g]}%): ${GROUP_MEANING[koOf(g)]?.lots ?? ''}`),
      ...scarce.map((g) => `Weak or barely visible theme "${g}" (${shares[g]}%; may exist only faintly underneath, never say it is totally absent): ${GROUP_MEANING[koOf(g)]?.lack ?? ''}`),
    ]
    const missingSingles: string[] = (Array.isArray(saju?.tenGods?.missingIncludingHidden) ? saju.tenGods.missingIncludingHidden : []).map((x: string) => SINGLE_EN[x]).filter(Boolean)
    tenGodBalance = { shares, dominant, scarce, lines, missingSingles }
  }

  // 3) 구조 한 줄(신강약 + 필요한 것 + 기후)
  const ex = saju?.expert
  let structure: NatalProfile['structure'] = null
  if (ex) {
    const strong = !!ex.strong
    const needGroups: string[] = Array.isArray(ex.eokYong) ? ex.eokYong : []
    const needPlain = needGroups.map((g) => (GROUP_NEED[g] ?? g))
    const johu = ex.johu?.applicable ? JOHU_PLAIN[ex.johu.kind] ?? null : null
    structure = {
      selfStrength: strong
        ? 'Strong self: you have plenty of inner drive and opinion; trouble comes from too much of yourself, not too little.'
        : 'Gentle self: you read others and adapt easily; trouble comes from being pushed around or running low on energy.',
      whatTheChartNeeds: needPlain.length ? `What would balance this chart: ${needPlain.join(' and ')}.` : '',
      climate: johu,
      whatToCarryOnCards: 'Use this only as hidden evidence. Turn it into one concrete everyday scene, never name any of these terms in a card.',
    }
  }

  return { landscape, elementBalance, tenGodBalance, structure }
}
