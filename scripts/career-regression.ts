// 커리어 계산기 회귀 테스트: 13명의 요약을 출력한다. 엔진을 고친 뒤 결과가 의도대로만 바뀌었는지 눈으로 확인하는 용도.
// 실행: npx tsx --tsconfig tsconfig.json scripts/career-regression.ts   (luxon 필요)
import { calculateSaju } from '@/lib/saju-calculator'
import { refreshDecadeFortune } from '@/lib/saju/paid-context'
import { buildCareerV31, buildCareerFacts, buildCareerStructure } from '@/lib/saju/career'

const P: [string, string, 'male' | 'female', string, string][] = [
  ['1996-05-22', '03:30 PM', 'female', '박유리', '2026-12-06'], ['1983-05-13', '02:10 PM', 'female', '김여름', '2026-08-20'],
  ['1989-04-28', '02:10 PM', 'female', '김유진', '2026-12-06'], ['1983-01-10', '08:10 PM', 'male', '박민철', '2026-12-06'],
  ['1983-02-01', '08:10 AM', 'male', '이진명', '2026-09-01'], ['1983-02-22', '02:10 PM', 'female', '최모연', '2026-09-01'],
  ['1990-11-03', '11:40 PM', 'male', '이희서', '2026-09-01'], ['1990-02-04', '11:45 AM', 'male', '이무진', '2026-09-01'],
  ['1990-11-03', '03:20 PM', 'male', '이민수', '2026-09-01'], ['1983-06-13', '08:10 PM', 'male', '박유남', '2026-09-01'],
  ['1986-10-16', '08:10 PM', 'male', '이인기', '2026-09-01'], ['1988-11-10', '04:00 PM', 'male', '이용진', '2026-12-06'],
  ['1993-06-13', '05:00 PM', 'female', '박유진', '2026-12-06'],
]
const CJK = /[ᄀ-ᇿ㄰-㆏가-힯㐀-䶿一-鿿]/
for (const [d, t, g, name, today] of P) {
  let s: any = calculateSaju({ name: 'x', birthDate: d, birthTime: t, gender: g, birthCountry: 'KR', birthCity: 'Seoul', timezone: 'Asia/Seoul', longitude: 126.978, latitude: 37.5665 } as any)
  s = refreshDecadeFortune(s, g, +d.slice(0, 4))
  const now = new Date(today + 'T12:00:00+09:00')
  const c: any = buildCareerV31(s, now)
  const f: any = buildCareerFacts(s, now)
  const st = buildCareerStructure(s)
  console.log(`## ${name} [${c.q1_vessel.gyeok}] ${c.q2_grip.band}.${c.q2_grip.officerState} | ${st.label}`)
  console.log('  관계:', c.q2_grip.relation.ko, '| 방법:', c.q3_formed.map((p: any) => p.id).join(',') || '-', '| 마모:', c.q3_wear.map((p: any) => p.id).join(',') || '-')
  console.log('  분야:', c.industry.fields.map((x: any) => x.element).join(','), '| 최고해:', c.timing.bestCareerYear, '| 열림:', c.timing.windows.opening.join(','))
  const json = JSON.stringify(f)
  console.log(`  영어 요약 ${json.length}자, 한글 ${CJK.test(json) ? '있음 ✗' : '없음 ✓'}`)
}
