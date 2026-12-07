// 섹션 2용 가족·유년기 블록. 어떤 사주가 와도 같은 규칙으로 계산하고, 결과는 "분위기·경향" 수준의 평이한 영어로 만든다.
// 규칙(전문가 3인 답변의 공통분모):
//  - 부모궁은 월주 우선, 연주는 조상·가문·초기 환경의 보조. 아버지=재성 그룹, 어머니=인성 그룹(성별 무관). 형제=비겁 그룹(성별·수 구분 안 함).
//  - 일지가 걸린 형충해는 1차로 본인·배우자 자리. 같은 두 지지의 해·원진은 하나의 마찰로 묶는다.
//  - 유년기: 원국(연·월주) + 첫 대운. 물질(재성)·돌봄(인성)·규율(관성)·표현(식상)·또래(비겁)를 따로 평가. 재성이 강하다고 부유했다고 단정하지 않는다.
//  - 사건(이혼·사망·계모·조모·형제 수·학대 등)은 만들지 않는다. 경험한 "관계의 질감"까지만.
import { group, type Group } from './expert-core'

const HANJA_STEM: Record<string, string> = { 甲: '갑', 乙: '을', 丙: '병', 丁: '정', 戊: '무', 己: '기', 庚: '경', 辛: '신', 壬: '임', 癸: '계' }
const HANJA_BRANCH: Record<string, string> = { 子: '자', 丑: '축', 寅: '인', 卯: '묘', 辰: '진', 巳: '사', 午: '오', 未: '미', 申: '신', 酉: '유', 戌: '술', 亥: '해' }
const ko = (x: string, m: Record<string, string>) => m[x] ?? x

// 지장간: 본기 → 중기 → 여기
const HID: Record<string, string[]> = {
  자: ['계', '임'], 축: ['기', '신', '계'], 인: ['갑', '병', '무'], 묘: ['을', '갑'], 진: ['무', '계', '을'], 사: ['병', '경', '무'],
  오: ['정', '기', '병'], 미: ['기', '을', '정'], 신: ['경', '임', '무'], 유: ['신', '경'], 술: ['무', '정', '신'], 해: ['임', '갑', '무'],
}
const HID_W = [1, 0.5, 0.3]
const STEM_OF_EL: Record<string, string> = { wood: '갑', fire: '병', earth: '무', metal: '경', water: '임' }

// 지지 관계표
const pairKey = (a: string, b: string) => [a, b].sort().join('')
const mkSet = (s: string) => new Set(s.split(' ').map((p) => pairKey(p[0], p[1])))
const HAP6 = mkSet('자축 인해 묘술 진유 사신 오미')
const CHUNG = mkSet('자오 축미 인신 묘유 진술 사해')
const HAE = mkSet('자미 축오 인사 묘진 신해 유술')
const WONJIN = mkSet('자미 축오 인유 묘신 진해 사술')
const HYEONG = mkSet('인사 사신 인신 축술 술미 축미 자묘')
const SAMHAP: Array<{ set: string[]; center: string; el: string }> = [
  { set: ['신', '자', '진'], center: '자', el: 'water' },
  { set: ['해', '묘', '미'], center: '묘', el: 'wood' },
  { set: ['인', '오', '술'], center: '오', el: 'fire' },
  { set: ['사', '유', '축'], center: '유', el: 'metal' },
]

type Seat = '연' | '월' | '일' | '시'
const SEAT_PLAIN: Record<Seat, string> = {
  연: 'the family-background and early-home seat',
  월: 'the parents and growing-up seat',
  일: 'the closest-relationship and inner-self seat',
  시: 'the later-life and what-you-produce seat',
}

export interface FamilyChildhood {
  parents: {
    fatherSide: { presence: string; style: string | null }
    motherSide: { presence: string; style: string | null }
    pattern: string[]
    how: string
  }
  siblings: { theme: string; lines: string[] }
  childhood: {
    startsLabel: string
    firstStage: StageBlock | null
    laterStage: StageBlock | null
    howToRead: string
  }
}
interface StageBlock {
  axes: Record<'material' | 'care' | 'discipline' | 'expression' | 'peers', { level: 'strong' | 'moderate' | 'light'; plain: string }>
  interactions: string[]
  summary: string
}

const level = (v: number): 'strong' | 'moderate' | 'light' => (v >= 30 ? 'strong' : v >= 15 ? 'moderate' : 'light')

const AXIS_PLAIN = {
  material: {
    strong: 'the practical and material side of the household (money, daily needs, getting things done) was a big, visible part of the atmosphere; that says nothing about being rich or poor',
    moderate: 'the practical and material side was present but not the main theme of the home',
    light: 'the practical and material side was not the loudest theme; money talk or practical planning was less in front of the child',
  },
  care: {
    strong: 'protection, teaching and care were a strong theme: someone tended to guide, explain and shelter the child; it does not guarantee closeness',
    moderate: 'care and guidance were there in a steady but moderate way',
    light: 'care and guidance were lighter, so the child tended to learn to manage things alone earlier',
  },
  discipline: {
    strong: 'rules, expectations and responsibility were strong, so the child tended to feel watched or held to a standard',
    moderate: 'some rules and expectations shaped the home without dominating it',
    light: 'few outside rules pressed on the child; structure had to come from inside',
  },
  expression: {
    strong: 'there was a lot of room (or need) for self-expression, play, talking and making things',
    moderate: 'self-expression had some room to grow',
    light: 'self-expression had less room; feelings and talents tended to stay inside',
  },
  peers: {
    strong: 'peers, rivals, friends or shared resources loomed large; learning to share, compete and hold your own space',
    moderate: 'friends and peers mattered in a normal way',
    light: 'peer rivalry was not a main theme; the child tended to move more independently',
  },
}

function groupScores(dm: string, stem: string | null, branch: string | null): Record<Group, number> {
  const s: Record<Group, number> = { 비겁: 0, 식상: 0, 재성: 0, 관성: 0, 인성: 0 }
  if (stem) s[group(dm, stem)] += 1
  if (branch) (HID[branch] ?? []).forEach((h, i) => { s[group(dm, h)] += HID_W[i] ?? 0.3 })
  return s
}

function branchInteractions(daeBranch: string, natal: Record<Seat, string>): string[] {
  const found: Array<{ key: string; text: string }> = []
  const seats = Object.keys(natal) as Seat[]
  for (const seat of seats) {
    const nb = natal[seat]
    if (!nb || nb === daeBranch) continue
    const k = pairKey(daeBranch, nb)
    const where = SEAT_PLAIN[seat]
    if (HAP6.has(k)) found.push({ key: `hap-${seat}`, text: `This stretch of life fits comfortably with ${where}: a sense of ease, belonging or being held` })
    if (CHUNG.has(k)) found.push({ key: `chung-${seat}`, text: `This stretch of life pushes against ${where}: change, moving, switching or a sudden shift in atmosphere` })
    // 해·원진은 같은 두 지지에서 나오므로 하나의 마찰로 묶는다
    if (HAE.has(k) || WONJIN.has(k)) found.push({ key: `fric-${seat}`, text: `This stretch of life rubs against ${where}: a quiet distance or sensitivity rather than a clear break` })
    if (HYEONG.has(k)) found.push({ key: `hyeong-${seat}`, text: `This stretch of life creates tension with ${where}: friction, pressure or sharp words more than separation` })
  }
  // 삼합/반합 (대운 지지가 원국 지지와 함께 한 오행으로 모이는 경우)
  const natalSet = new Set(seats.map((s) => natal[s]))
  for (const t of SAMHAP) {
    if (!t.set.includes(daeBranch)) continue
    const others = t.set.filter((x) => x !== daeBranch)
    const have = others.filter((o) => natalSet.has(o))
    if (have.length === 2) found.push({ key: `samhap-${t.el}`, text: `FULL_GROUP:${t.el}` })
    else if (have.length === 1 && (daeBranch === t.center || have[0] === t.center)) found.push({ key: `banhap-${t.el}`, text: `HALF_GROUP:${t.el}` })
  }
  const seen = new Set<string>()
  return found.filter((f) => (seen.has(f.key) ? false : (seen.add(f.key), true))).map((f) => f.text)
}

export function buildFamilyChildhood(saju: any): FamilyChildhood | null {
  const dm = ko(saju?.dayMaster ?? saju?.dayPillar?.stem ?? '', HANJA_STEM)
  if (!dm || !'갑을병정무기경신임계'.includes(dm)) return null
  const P = {
    연: { s: ko(saju?.yearPillar?.stem, HANJA_STEM), b: ko(saju?.yearPillar?.branch, HANJA_BRANCH) },
    월: { s: ko(saju?.monthPillar?.stem, HANJA_STEM), b: ko(saju?.monthPillar?.branch, HANJA_BRANCH) },
    일: { s: dm, b: ko(saju?.dayPillar?.branch, HANJA_BRANCH) },
    시: { s: ko(saju?.hourPillar?.stem, HANJA_STEM), b: ko(saju?.hourPillar?.branch, HANJA_BRANCH) },
  }
  const natalBranch: Record<Seat, string> = { 연: P.연.b, 월: P.월.b, 일: P.일.b, 시: P.시.b }
  const totals: Record<string, number> | undefined = saju?.expert?.totals
  const tot = totals ? Object.values(totals).reduce((a, b) => a + (Number(b) || 0), 0) : 0
  const natalShare = (g: Group) => (tot > 0 ? ((Number(totals?.[g]) || 0) / tot) * 100 : 0)

  // ── 부모궁
  const parentPresence = (g: Group) => {
    const stems = [P.연.s, P.월.s].filter((x) => x && group(dm, x) === g).length
    const mains = [P.연.b, P.월.b].filter((x) => x && HID[x] && group(dm, HID[x][0]) === g).length
    const hidden = [P.연.b, P.월.b].some((x) => x && (HID[x] ?? []).some((h) => group(dm, h) === g))
    if (stems > 0 && mains > 0) return 'prominent: clearly visible in the family-background part of the chart'
    if (stems > 0 || mains > 0) return 'clear: visible in the family-background part of the chart'
    if (hidden) return 'faint: only quietly present underneath'
    return 'not visible in the family-background seats (they may still be vivid elsewhere in life)'
  }
  const fatherKinds = [P.연.s, P.월.s].filter((x) => x && group(dm, x) === '재성')
  const motherKinds = [P.연.s, P.월.s].filter((x) => x && group(dm, x) === '인성')
  const sameYY = (x: string) => '갑을병정무기경신임계'.indexOf(dm) % 2 === '갑을병정무기경신임계'.indexOf(x) % 2
  // 일간과 같은 음양이면 편재/편인, 다르면 정재/정인
  const fixedFather = fatherKinds.length
    ? (() => {
        const hasPian = fatherKinds.some((k) => sameYY(k)), hasJeong = fatherKinds.some((k) => !sameYY(k))
        return hasPian && hasJeong
          ? 'a presence with both a steady side and an active, changeable side'
          : hasPian
            ? 'an outgoing, practical, changeable presence (a role that tends to be active outside the home)'
            : 'a steady, responsible, settled presence'
      })()
    : null
  const fixedMother = motherKinds.length
    ? (() => {
        const hasPian = motherKinds.some((k) => sameYY(k)), hasJeong = motherKinds.some((k) => !sameYY(k))
        return hasPian && hasJeong
          ? 'care that mixes principled protection with a more unconventional, selective side'
          : hasPian
            ? 'warmth that is selective or unconventional rather than routine'
            : 'traditional, principled, protective care'
      })()
    : null

  const pattern: string[] = []
  const sw = natalShare('재성'), si = natalShare('인성'), sg = natalShare('관성'), sb = natalShare('비겁'), ss = natalShare('식상')
  const isPair = (a: string, b: string, g1: Group, g2: Group) => (group(dm, a) === g1 && group(dm, b) === g2) || (group(dm, a) === g2 && group(dm, b) === g1)
  if (P.연.s && P.월.s && isPair(P.연.s, P.월.s, '재성', '인성')) pattern.push('Practical matters and emotional care sit side by side and pull on each other: a home where money and daily reality sometimes came before emotional talk (a mood, not an event)')
  else if (sw >= 25 && sw > si) pattern.push('A practical, results-first atmosphere tends to outweigh the soft, emotional one')
  else if (si >= 30 && si > sw) pattern.push('Values, learning and protection tend to outweigh the purely practical side of the home')
  if (sg >= 25) pattern.push('Expectations, rules or the feeling of being measured were a strong undertone')
  if (si <= 10) pattern.push('Little ready-made shelter shows in the chart, so the child tended to learn self-reliance early')
  if (!pattern.length) pattern.push('The family atmosphere reads as fairly quiet and balanced; do not force drama')

  // ── 형제·또래(비겁)
  const peerSeats: string[] = []
  if (P.월.s && group(dm, P.월.s) === '비겁') peerSeats.push('the parents and growing-up seat')
  if (P.연.s && group(dm, P.연.s) === '비겁') peerSeats.push('the family-background seat')
  if (HID[P.월.b] && group(dm, HID[P.월.b][0]) === '비겁') peerSeats.push('the parents and growing-up seat (underneath)')
  if (HID[P.일.b] && group(dm, HID[P.일.b][0]) === '비겁') peerSeats.push('the closest-relationship seat')
  if (P.시.s && group(dm, P.시.s) === '비겁') peerSeats.push('the later-life seat')
  const sibLines: string[] = []
  if (sb >= 30) sibLines.push('Peers and rivals are a big theme of this chart: sharing space, attention or resources, and competing or cooperating with people at your own level')
  else if (sb >= 15) sibLines.push('Peers, siblings or close friends matter in a normal, moderate way')
  else sibLines.push('Peer rivalry is a light theme; this person tends to move more independently')
  if (peerSeats.length) sibLines.push(`That peer energy sits in: ${peerSeats.join('; ')}`)
  if (peerSeats.includes('the closest-relationship seat')) sibLines.push('So the sharing-and-competing theme often shows up in close relationships as well as with siblings')

  // ── 유년기 4축
  const dae: any[] = Array.isArray(saju?.daewoon) ? saju.daewoon : []
  const makeStage = (d: any): StageBlock | null => {
    if (!d?.stem || !d?.branch) return null
    const dsc = groupScores(dm, d.stem, d.branch)
    const dTot = Object.values(dsc).reduce((a, b) => a + b, 0) || 1
    const dShare = (g: Group) => (dsc[g] / dTot) * 100
    const inter = branchInteractions(d.branch, natalBranch)
    // 삼합/반합이 만든 오행이 어떤 축을 키우는지
    const boost: Partial<Record<Group, number>> = {}
    const lines: string[] = []
    for (const t of inter) {
      const m = /^(FULL|HALF)_GROUP:(\w+)$/.exec(t)
      if (m) {
        const g = group(dm, STEM_OF_EL[m[2]])
        boost[g] = (boost[g] ?? 0) + (m[1] === 'FULL' ? 15 : 8)
        const axisWord = ({ 재성: 'the practical and material side', 인성: 'care and guidance', 관성: 'rules and responsibility', 식상: 'self-expression', 비겁: 'peers and shared resources' } as Record<Group, string>)[g]
        lines.push(`This stretch of life gathers ${m[1] === 'FULL' ? 'fully' : 'partly'} around ${axisWord}, which strengthens that theme`)
      } else lines.push(t)
    }
    const score = (g: Group) => 0.7 * natalShare(g) + 0.3 * dShare(g) + (boost[g] ?? 0)
    const mk = (g: Group, key: keyof typeof AXIS_PLAIN) => {
      const lv = level(score(g))
      return { level: lv, plain: AXIS_PLAIN[key][lv] }
    }
    const axes = { material: mk('재성', 'material'), care: mk('인성', 'care'), discipline: mk('관성', 'discipline'), expression: mk('식상', 'expression'), peers: mk('비겁', 'peers') }
    const mat = axes.material.level, care = axes.care.level
    const summary =
      mat !== 'light' && care === 'light' ? 'Practically supported, but emotional care and talk were thinner than the practical side'
      : mat === 'light' && care !== 'light' ? 'Guidance and care were easier to find than practical or material ease'
      : mat !== 'light' && care !== 'light' ? 'Both the practical side and the caring side were present; say what was plentiful, not only what was missing'
      : 'Neither the practical nor the caring side was a loud theme; this child likely leaned on inner resources and friends'
    return { axes, interactions: lines, summary }
  }
  const start = Number(dae[0]?.startAge)
  const startsLabel = !isFinite(start) ? 'unknown' : start <= 3 ? 'very early in childhood' : start <= 6 ? 'around early school age' : start <= 9 ? 'a bit later in childhood' : 'around the start of the teens'
  const firstStage = makeStage(dae[0])
  const laterStage = makeStage(dae[1])

  return {
    parents: {
      fatherSide: { presence: parentPresence('재성'), style: fixedFather },
      motherSide: { presence: parentPresence('인성'), style: fixedMother },
      pattern,
      how: 'Say only the atmosphere and the felt relationship quality. NEVER state a parent\'s death, divorce, remarriage, illness, affair, job, wealth, or that a stepparent, grandparent or other relative raised the child. Never say how many siblings or their gender.',
    },
    siblings: { theme: sb >= 30 ? 'strong peer-and-sharing theme' : sb >= 15 ? 'moderate' : 'light', lines: sibLines },
    childhood: {
      startsLabel,
      firstStage,
      laterStage,
      howToRead: 'Before the first stretch begins, read only the family-background part of the chart (parents.*). From the first stretch on, read the family background plus firstStage. laterStage is a short mention at most (the teens), never the focus. Material, care, discipline, expression and peers are SEPARATE axes: never turn "strong material" into "rich family" or "light care" into "unloved".',
    },
  }
}
