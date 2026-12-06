import { NextResponse } from 'next/server'
import { generateText, generateObject } from 'ai'
import { z } from 'zod'
import { createClient, createAdminClient } from '@/lib/supabase/server'
import type { SajuData, Fact } from '@/lib/types'
import { buildSajuKey, maskName, fillName } from '@/lib/free-report/saju-key'
import { checkAndCount } from '@/lib/free-report/limit'
import { headers } from 'next/headers'
import { buildSkeleton } from '@/lib/saju/skeleton'
import { FREE_MODEL, THINK, googleThinking, withThinkingFallback } from '@/lib/ai/models'

// SAJU_MASTERPIECE_GUIDE 연결 해제됨 - 필요시 다시 import 가능
// import { SAJU_MASTERPIECE_GUIDE } from '@/lib/saju/masterpiece'

/**
 * 무료 3-facts 사주 분석 API
 * System: 마스터피스 가이드 + 역할 정의 (고정)
 * User: 고객 사주 데이터 + 최종 요청 (변수)
 *
 * Model: FREE_MODEL (lib/ai/models.ts) - 저렴한 lite 모델
 */

// Vercel 함수 최대 실행 시간 (AI 응답이 느릴 때 타임아웃 500 에러 방지)
export const maxDuration = 300

const FREE_SECTION_KEYS = ['personality', 'career', 'life']

/** One fact per section (personality / career / life); also stores the yongsin on the submission. */
async function saveFreeReport({
  supabase,
  submissionId,
  facts,
  contextInterpretation,
  sajuData,
  yongsin,
}: {
  supabase: Awaited<ReturnType<typeof createClient>>
  submissionId: string
  facts: Fact[]
  contextInterpretation: string | null
  sajuData: SajuData
  yongsin: string
}) {
  for (const [idx, sectionKey] of FREE_SECTION_KEYS.entries()) {
    const sectionFacts = facts.slice(idx, idx + 1)

    const { data: existingReport, error: lookupError } = await supabase
      .from('reports')
      .select('id')
      .eq('submission_id', submissionId)
      .eq('section_key', sectionKey)
      .eq('is_free', true)
      .maybeSingle()

    if (lookupError) {
      throw new Error(`Free report lookup failed (${sectionKey}): ${lookupError.message}`)
    }

    if (existingReport) {
      const { error: updateError } = await supabase
        .from('reports')
        .update({ facts: sectionFacts, context_interpretation: contextInterpretation })
        .eq('id', existingReport.id)
      if (updateError) {
        throw new Error(`Free report update failed (${sectionKey}): ${updateError.message}`)
      }
    } else {
      const { error: insertError } = await supabase.from('reports').insert({
        submission_id: submissionId,
        section_key: sectionKey,
        facts: sectionFacts,
        context_interpretation: contextInterpretation,
        is_free: true,
      })
      if (insertError) {
        throw new Error(`Free report insert failed (${sectionKey}): ${insertError.message}`)
      }
    }
  }

  const { error: submissionUpdateError } = await supabase
    .from('submissions')
    .update({ saju_data: { ...sajuData, yongsin } })
    .eq('id', submissionId)

  if (submissionUpdateError) {
    throw new Error(`Submission yongsin update failed: ${submissionUpdateError.message}`)
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json()

    // The daily limit and cache both hang off a stored submission, so a raw body is not accepted.
    if (!body.submissionId || typeof body.submissionId !== 'string') {
      return NextResponse.json({ error: 'Missing submission ID' }, { status: 400 })
    }

    console.log('[v0] Gemini: Fetching submission:', body.submissionId)
    const supabase = await createClient()
    const { data: submission, error } = await supabase
      .from('submissions')
      .select('*')
      .eq('id', body.submissionId)
      .single()

    if (error || !submission) {
      console.error('[v0] Gemini: Submission not found:', error)
      return NextResponse.json({ error: 'Submission not found' }, { status: 404 })
    }

    console.log('[v0] Gemini: Submission fetched successfully')
    const name: string = submission.name
    const gender: string = submission.gender
    const birth_country: string = submission.birth_country
    const birth_date: string = submission.birth_date
    const saju_data: SajuData = submission.saju_data
    const birthInfo = {
      birthDate: submission.birth_date as string | null,
      birthTime: (submission.birth_time ?? null) as string | null,
      birthCity: (submission.birth_city ?? null) as string | null,
      birthCountry: (submission.birth_country ?? null) as string | null,
    }

    if (!saju_data) {
      return NextResponse.json({ error: 'Missing saju_data' }, { status: 400 })
    }

    console.log('[v0] Gemini: Generating facts')

    // ===== 십신 포맷팅: "비견 (3개), 식신 (2개)" 형식 =====
    // 십신별 개수 계산 (byPosition 기준 - 8개 위치에서 실제 개수 세기)
    const tenGodsCounts: Record<string, number> = {}
    const bp = saju_data.tenGods?.byPosition
    if (bp) {
      const allPositions = [
        bp.yearStem, bp.yearBranch,
        bp.monthStem, bp.monthBranch,
        bp.dayStem, bp.dayBranch,
        bp.hourStem, bp.hourBranch
      ].filter(Boolean)
      allPositions.forEach(tenGod => {
        tenGodsCounts[tenGod] = (tenGodsCounts[tenGod] || 0) + 1
      })
    }

    // 십신 포맷팅: "비견 (3개), 식신 (2개)" 형식
    const tenGodsFormatted = Object.entries(tenGodsCounts)
      .map(([name, count]) => name + " (" + count + "개)")
      .join(', ')

    // ===== 전문가 기준 확정값 (lib/saju/expert-core.ts · expert-sinsal.ts · skeleton.ts) =====
    // 새로 계산된 submission 에만 있음. 옛 저장본은 expert 가 없어서 null 로 두고 기존 방식 유지.
    const KO2EN: Record<string, string> = { 목: 'Wood', 화: 'Fire', 토: 'Earth', 금: 'Metal', 수: 'Water' }
    let expertFacts: any = null
    try {
      const expert = (saju_data as any).expert
      if (expert) {
        const headlineEn: string[] = (expert.headline?.elements ?? []).map((k: string) => KO2EN[k]).filter(Boolean)
        expertFacts = {
          note: 'Pre-calculated FINAL facts. Do not recompute strength, yongsin, gyeokguk, shinsal or relations.',
          skeleton: buildSkeleton(saju_data, gender === 'female' ? 'female' : 'male'),
          shinsalByPillar: (saju_data as any).expertSinsal || {},
          ...(headlineEn.length
            ? {
                yongsinHeadline: {
                  elements: headlineEn,
                  source: expert.headline.source === '조후' ? 'Johu-first (seasonal climate balance takes priority)' : 'Eokbu (strength balance)'
                }
              }
            : {})
        }
      }
    } catch (e) {
      console.error('[v0] Gemini: expertFacts build failed (continuing without):', e)
    }

    // 옛 spirits 에는 백호살·천덕귀인 오탐이 있어, 전문가 기준 신살(슬롯별 합집합) + 12신살로 대체. 옛 저장본은 기존 spirits 사용.
    const expertSinsalMap = (saju_data as any).expertSinsal as Record<string, string[]> | undefined
    const spiritsForLLM: string[] = expertSinsalMap
      ? Array.from(
          new Set([
            ...Object.values(expertSinsalMap).flat(),
            ...(Object.values(saju_data.hybridTwelveSinsal?.byDayBranch ?? {}) as string[]),
            ...(Object.values(saju_data.hybridTwelveSinsal?.byYearBranch ?? {}) as string[])
          ].filter(Boolean))
        )
      : (saju_data.spirits || []).filter((s: string) => s !== '천덕귀인' && s !== '월덕귀인')

    const allSajuData = {
      // 기본 정보
      name,
      gender,
      birthDate: birth_date,
      birthCountry: birth_country,

      // 4주 (천간/지지)
      fourPillars: {
        yearPillar: `${saju_data.yearPillar?.stem || ''}${saju_data.yearPillar?.branch || ''}`,
        monthPillar: `${saju_data.monthPillar?.stem || ''}${saju_data.monthPillar?.branch || ''}`,
        dayPillar: `${saju_data.dayPillar?.stem || ''}${saju_data.dayPillar?.branch || ''}`,
        hourPillar: saju_data.hourPillar ? `${saju_data.hourPillar.stem}${saju_data.hourPillar.branch}` : 'N/A'
      },

      // 일간 (중요)
      dayMaster: saju_data.dayPillar?.stem || '',
      dayMasterKorean: saju_data.dayMasterKorean || '',

      // 격국
      lifeStage: (saju_data as any).expert?.gyeok || saju_data.gyeokguk || '',

      // 신강/신약
      energyGrade: saju_data.sinGangSinYak?.grade || '',
      energyRatio: saju_data.sinGangSinYak?.ratio || 0,

      // 오행 "존재감" (지장간 미포함 - 단순 개수) - 보조 근거
      elementCountBasic: saju_data.elementCountBasicKorean || {},

      // 오행 "영향력" (지장간 포함 - 가중 점수) - 해석의 메인 근거
      elementBalanceWithHiddenStems: saju_data.elementBalanceWithHiddenStemsKorean || {},
      dominantElement: saju_data.dominantElement || '',

      // 십신 (개수 포함 + 위치별)
      tenGodsPresent: Object.keys(tenGodsCounts),
      tenGodsMissingEvenInHiddenStems: (saju_data.tenGods as any)?.missingIncludingHidden || [],
      tenGodsPresentWithCount: tenGodsFormatted,
      tenGodsMissing: saju_data.tenGods?.missing || [],
      tenGodsCounts: tenGodsCounts, // 원본 객체도 포함
      tenGodsByPosition: saju_data.tenGods?.byPosition || {}, // 각 위치별 십신 (연간, 연지, 월���, 월지, ��간, 일지, 시간, 시지)

      // 12운성 (상세)
      twelveStars: saju_data.twelveStars?.map(s => ({
        position: s.position,
        star: s.star,
        branch: s.branch
      })) || [],

      // 관계식 (모두 포함)
      harmonies: {
        cheongganHap: saju_data.cheongganHap || [],
        jijiYughap: saju_data.jijiYughap || [],
        jijiSamhap: saju_data.jijiSamhap || [],
        jijiBanghap: saju_data.jijiBanghap || []
      },

      clashes: {
        cheongganChung: saju_data.cheongganChung || [],
        jijiChung: saju_data.jijiChung || []
      },

      hyeong: saju_data.hyeong || [],
      pa: saju_data.pa || [],
      hae: saju_data.hae || [],
      wonjin: saju_data.wonjin || [],

      // 길성 (천을귀인, 태극귀인 등)
      gilseong: saju_data.gilseong || {},

      // 공망
      gongmang: saju_data.gongmang || [],

      // 신살 (모두 포함 - 상세)
      spirits: spiritsForLLM,
      expertFacts: expertFacts,

      // 하이브리드 12신살 (연지 + 일지 기준 - 100만명 일관성 보장)
      twelveSinsalByYearBranch: {  // 사회적 성공운
        yearBranch: saju_data.yearPillar?.branch || '',
        yearSinsal: saju_data.hybridTwelveSinsal?.byYearBranch?.year || '',
        monthSinsal: saju_data.hybridTwelveSinsal?.byYearBranch?.month || '',
        daySinsal: saju_data.hybridTwelveSinsal?.byYearBranch?.day || '',
        hourSinsal: saju_data.hybridTwelveSinsal?.byYearBranch?.hour || '',
        description: '사회적 성공운 (연지 기준)'
      },
      twelveSinsalByDayBranch: {  // 개인적 성향운
        dayBranch: saju_data.dayPillar?.branch || '',
        yearSinsal: saju_data.hybridTwelveSinsal?.byDayBranch?.year || '',
        monthSinsal: saju_data.hybridTwelveSinsal?.byDayBranch?.month || '',
        daySinsal: saju_data.hybridTwelveSinsal?.byDayBranch?.day || '',
        hourSinsal: saju_data.hybridTwelveSinsal?.byDayBranch?.hour || '',
        description: '개인적 성향운 (일지 기준)'
      },

      // 용신 (상세)
      yongsin: {
        headline: (saju_data as any).expert?.headline ?? null,
        eokbu: saju_data.eokbuYongsin || 'None',
        johu: (saju_data as any).expert?.johu ?? null,
        exists: !!(saju_data as any).expert || !!saju_data.eokbuYongsin
      },

      // 대운 (10개 전부 + 십신 + 12운성)
      daewoon: saju_data.daewoon?.slice(0, 10).map(d => ({
        startAge: d.startAge,
        endAge: d.endAge,
        ganzi: `${d.stem}${d.branch}`,
        fullName: d.fullName,
        tenGod: d.tenGod || 'N/A',
        twelveStar: d.twelveStar || 'N/A',
        element: d.element || 'N/A'
      })) || [],

      // 연운 (2026년 전후 10년)
      yeonwoon: {
        current2026: saju_data.yeonwoon?.find(y => y.year === 2026)?.fullName || 'N/A',
        allYears: saju_data.yeonwoon?.slice(0, 10).map(y => ({
          year: y.year,
          ganzi: `${y.stem}${y.branch}`,
          fullName: y.fullName,
          tenGod: y.tenGod || 'N/A',
          twelveStar: y.twelveStar || 'N/A'
        })) || []
      },

      // 합충 요약 (텍스트)
      hapChungSummary: saju_data.hapChungSummary || '',

      // 합충 조정 상세 내역 (오행 점��� 변��)
      hapChungAdjustmentDetails: saju_data.hapChungAdjustmentDetails || saju_data.elementAdjustmentHistory || []
    }

    const userPrompt = `Now, generate a total of 9 chillingly insightful sentences for him or her — the kind of sentences someone would want to share with a friend because they're just that on point. Sentences that make them truly feel like, 'Wow, this is tailored to my personal Saju chart, rather than being a generic one for everyone. This captures every detail of my Saju all at once.'





OUTPUT FORMAT(ONLY JSON):
\`\`\`json
{
"internal_analysis_scratchpad": {
    "core_energy": "일간 OOO와 월지 OOO의 관계 분석",
    "dominant_element_effect": "가장 강한 오행(XX)이 직업/성격에 미치는 팩트",
    "missing_element_effect": "없는 오행(XX)이 유발하는 내면의 결핍/갈등",
    "career_logic": "STEP 1~8 규칙에 따른 정확한 직업군 도출 (예: 금/관성 과다 -> 경찰, 군인, 감사관)"
  },
  "facts": [
    {"id": 1, "title": "[Title 1]", "content": "[2-3 sentences] ⟦pointer1⟧ ⟦pointer2⟧"},
    {"id": 2, "title": "[Title 2]", "content": "[2-3 sentences] ⟦pointer1⟧ ⟦pointer2⟧"},
    {"id": 3, "title": "[Title 3]", "content": "[2-3 sentences] ⟦pointer1⟧ ⟦pointer2⟧"},
    {"id": 4, "title": "[Career/Social]", "content": "[2-3 sentences: industry+role] ⟦pointer1⟧ ⟦pointer2⟧"},
    {"id": 5, "title": "[Title 5]", "content": "[2-3 sentences] ⟦pointer1⟧ ⟦pointer2⟧"},
    {"id": 6, "title": "[Title 6]", "content": "[2-3 sentences] ⟦pointer1⟧ ⟦pointer2⟧"},
    {"id": 7, "title": "[Title 7]", "content": "[2-3 sentences] ⟦pointer1⟧ ⟦pointer2⟧"},
    {"id": 8, "title": "[Title 8]", "content": "[2-3 sentences] ⟦pointer1⟧ ⟦pointer2⟧"},
    {"id": 9, "title": "[Title 9]", "content": "[2-3 sentences: hero's journey] ⟦pointer1⟧ ⟦pointer2⟧"}
  ]
}
\`\`\`

ADVANCED CUSTOMER SAJU DATA:
${JSON.stringify(allSajuData, null, 2)}
`

    // =========================================
    // LEGACY PROMPT BACKUP (참고용 - 삭제하지 마세요)
    // 기존 단일 호출 방식의 systemPrompt, userPrompt가 위에 있습니다.
    // 2-Stage 파이프라인으로 전환 후에도 참고할 수 있도록 보존합니다.
    // =========================================
    // 기존 systemPrompt: 1~1700줄 (SAJU_MASTERPIECE_GUIDE 포함)
    // 기존 userPrompt: 1701~1802줄 (9 facts 생성 요청)
    // =========================================

    // =========================================
    // 2-STAGE PIPELINE: 심화 분석 → 9문장 생성
    // Stage 1: 8가지 체크포인트 심화 분석 (Deep Analysis)
    // Stage 2: 분석 결과 기반 9문장 생성 (Final Facts)
    // =========================================

    // ===== STAGE 1: 심화 분석 (Deep Analysis) =====
    // 사용자가 이 프롬프트를 직접 수정할 수 있습니다
    const stage1SystemPrompt = `You will make a report with this 'pre-calculated Saju', DO NOT Calculate again.
Just use these to make a interpretion for the 9 facts report. 
If "expertFacts" is present in the data, treat its values (day master strength grade, yongsin, gyeokguk, shinsal, skeleton) as FINAL pre-calculated facts and never override them with your own judgement.
This year is 2026 (Just in case).

[Primary Reference Saju Interpretion logic]

Tone and Style Rules (mandatory!!)
- Write in natural, modern English. Tone: warm, clear and calm. No slang: never use internet or Gen-Z slang (e.g. "no cap", "lowkey", "it's giving", "main character", "vibe check", "hits different").
- Warm, grounded, and emotionally intelligent (like a wise friend, not a judge).
- Avoid heavy jargon. If a technical term is necessary, explain it immediately in plain English.
- Use "may," "tends to," "can," "often," "in many cases." Avoid absolute statements.
- Do not claim medical, legal, or guaranteed predictive outcomes.
- Do not diagnose health conditions.
- Do not use fear-based language.

Important Cautions for Make.com System Prompt Use

1. Hanja warning
If you include Chinese characters (Hanja) like 天干, 地支, 五行 in the system prompt, the model may output Hanja in customer reports too. If your brand wants a clean English-only feel, limit Hanja to internal logic only, or instruct "do not output Hanja in the customer-facing report."

2. Too much jargon risk
Overloading the system prompt with advanced terms (격국, 억부용신법, 형충합해, 삼형살, 원진살, etc.) can push the report to sound like a textbook. If you want higher conversion and better customer satisfaction, force the report to translate these concepts into everyday language.

3. Determinism risk
If the system prompt uses strong claims like "this means divorce" or "this guarantees wealth," the model may mirror that tone. Keep everything probabilistic and scenario-based. This reduces complaints and refund risk.

4. Cultural sensitivity risk
Traditional gender rules (male = wealth star, female = power star) can feel outdated for Western customers. Keep it as "traditional symbolism" and present it softly, without rigid conclusions.

5. Safety and policy alignment
Avoid medical claims, mental health diagnosis, or legal/financial certainty. Even for "health balance," keep it lifestyle-level (sleep, stress, routine, energy management). Use disclaimers like "not medical advice."

6. Consistency risk with automation
Make sure your system prompt clearly separates:

the "logic rules" (how to interpret)
the "input data" (pillars, elements, Ten Gods, etc.)
If input data is pre-calculated, explicitly instruct: "Do not recalculate pillars; use the provided values as truth." Otherwise the model may drift.

Formatting drift
If your output must be Google-Docs-ready, also instruct:

- no markdown
- no HTML

----

Add-on Rule for Industries or roles that feel aligned with their pattern. (Specific Job Recommendations)
After interpreting the client’s work style and talents, you must include an additional subsection titled “Specific Career Paths (Based on 財·官·傷 Balance)”.
In this subsection:

Purpose: Analyze the client’s talents, energy flow, career orientation, and recommend modern occupational paths based on Saju (Four Pillars of Destiny).

Career Core Logic:
Month Branch → Base Type  
+ Ten Gods → Money-Making Mechanism  
+ Five Elements → Industry  
+ Day Master Strength / Authority → Work Format  
+ Yongshin → Final Filter  
+ Shinsal → Detail Modifiers  
+ Daewoon → Current State  

You MUST follow this exact sequence internally:

--------------------------------------------------

STEP 1. Determine the core career type using the MONTH BRANCH.

- Extract the hidden stems (지장간) of the Month Branch.
- Convert them into Ten Gods relative to the Day Master.
- Select the dominant Ten God → this defines the base career DNA.

IMPORTANT:
- Always prioritize the PRIMARY hidden stem (본기).
- Secondary and tertiary stems are used ONLY as supporting tendencies.

Reference (Ten Gods → Career Meaning):

Jeonggwan → structured organizations, government, law, administration, stable careers  
Pyeongwan → competitive environments, pressure-based roles, military, police, performance-driven systems  

Jeongjae → stable income, corporate roles, financial management  
Pyeonjae → business, sales, trade, investment, fast money flow  

Sikshin → production, technical skills, food, physical work, steady output  
Sanggwan → content, design, art, planning, expression, creator roles  

Jeongin → education, research, counseling, academia, theory, certification-based careers  
Pyeonin → psychology, philosophy, strategy, analysis, unconventional knowledge  

Bigyeon → self-employment, freelance, independent expertise  
Geopjae → competition, sales, trading, network-driven income  

Exception Rule for Clashed Month Branch: If the Month Branch is affected by a Clash (충/Chung), their career foundation may experience shifts. In this case, strongly guide the career recommendation toward highly mobile jobs, project-based work, freelancing, or unconventional specialized roles rather than a stable, single-workplace corporate environment.
--------------------------------------------------

STEP 2. Identify secondary tendencies from remaining hidden stems.

- Use them to expand personality layers
(e.g., knowledge + expression + independence)

--------------------------------------------------

STEP 3. Determine the core career direction:

- Dominant Five Element → defines INDUSTRY  
- Strongest Ten God → defines MONEY-MAKING MECHANISM  

Reference (Five Elements → Industry):

Wood → education, growth, content, planning, development  
Fire → media, broadcasting, marketing, influence, entertainment  
Earth → real estate, operations, management, systems, structure  
Metal → finance, law, technology, data, analysis  
Water → trade, logistics, communication, distribution, platforms  

IMPORTANT:
- Do NOT recalculate element strength.
- Use the provided Five Element scores ONLY.
- If tied, prioritize:
  → Month Branch seasonal influence
  → Month Branch element

--------------------------------------------------

CONFLICT RESOLUTION (MANDATORY):

If multiple directions appear:

- Do NOT present them as equal options.

Assign roles:

1. Month Branch Ten God → defines STYLE (how they operate)
2. Strongest Ten God → defines CORE FUNCTION (what they actually do)

The final output MUST integrate both into ONE coherent direction.

--------------------------------------------------

STEP 4. Work Format Logic: The Independence Index
Purpose: To determine the client’s ideal work environment by calculating the balance between "Independent Energy" and "Organizational Energy," then filtering it through "Day Master Strength."

1. Calculate the Independence Index
Independent Energy (A): Sum of Bi-geop (Self/Independence) + Sik-sang (Expression/Output) + + Pyeon-jae (Indirect Wealth/Risk-taking)

Organizational Energy (B): Sum of Gwan-seong (Authority/Compliance) + In-seong (Resource/Acceptance/Endurance) + Jeong-jae (Direct Wealth/Stable Income)

2. Primary Classification (A vs. B)
A >> B (Independent Type): * Conclusion: "Living as a cog in a machine eats away at your soul."

Format: Entrepreneurship, Solo-business, Freelancing.

A ≒ B (Hybrid/Specialist Type): * Conclusion: "An autonomous professional within a structured organization."

Format: Field work, Sales, Project-based contracts, Academia/Professors.

B > A (Organizational Type): * Conclusion: "Best performance is achieved when protected by a stable system."

Format: Public institutions, Large corporations, Stable salaried employees.

3. Secondary Filter: Energy Intensity (Day Master Strength)
Combine the Primary Classification with Day Master Strength (Strong vs. Weak) to define the final work persona:

Type 1. A >> B (Independent) + Strong Day Master

Persona: The True Predator. * Description: Being a subordinate causes actual physical or mental distress. A self-made CEO or a "bulldozer" type entrepreneur who executes with high conviction.

Keywords: #Self-Directed #Bulldozer #Certainty

Type 2. A >> B (Independent) + Weak Day Master

Persona: The Sensitive Freelancer. * Description: Dislikes organizational control but finds full responsibility overwhelming. Best suited for high-skill specialized roles, remote work, or freelance positions with clear boundaries.

Keywords: #RemoteWork #SpecializedExpertise #EnergyManagement

Type 3. B > A (Organizational) + Strong Day Master

Persona: The Power Player / Executive Leader. * Description: Thrives by climbing the ladder to seize power within a large organization. Uses the company’s resources to realize personal ambitions.

Keywords: #Management #OrganizationalPower #PoliticalSavvy

Type 4. B > A (Organizational) + Weak Day Master

Persona: The Perfect Supporter. * Description: Feels most secure when the system provides protection and clear rules. An ideal fit for stable public service or administrative roles in large corporations.

Keywords: #Stability #Compliance #WorkLifeBalance

--------------------------------------------------

STEP 5. Apply Yongshin:

- Use Yongshin ONLY as a final decision filter
- Do NOT generate careers directly from Yongshin

Yongshin adjusts:
→ direction selection  
→ success strategy  

Examples:
Water Yongshin → success through communication, flow, networking  
Wood Yongshin → success through growth, structure, branding  

--------------------------------------------------

STEP 6. Apply Shinsal (detail modifiers):

Primary (direct career impact):
- Yeokma → mobility, travel, trade, global work, freelance
- Dohwa → public exposure, content, SNS, entertainment, branding
- Hyeonchim → precision, technology, IT, medical, design
- Jangseong → leadership, authority, management roles
- Gwaegang → power, dominance, CEO, law, military, strong leadership

Secondary (expression/emotional modifiers):
- Hwagae → art, philosophy, religion, depth-based work
- Hongyeom → attractiveness, beauty, fashion, influencer
- Mangsin → viral, controversy, attention, public reactions
- Wonjin → emotional conflict, relationships, counseling, psychology
- Munchang → writing, education, study, planning, content

IMPORTANT:
- Apply Shinsal based on DIRECT relevance to career behavior
- Prioritize Primary group first, then Secondary group

--------------------------------------------------

--------------------------------------------------

STEP 7. Final Output (MANDATORY):

Generate EXACTLY TWO distinct sentences based on the following dual-perspective logic. Do not use technical terms like "Jeong-gwan" or "Sik-sin".

1. [The Structural Core]: 
Analyze the relationship between "STEP 1 (Month Branch DNA)" and "STEP 4 (Independence Index)". 
Recommend ONE sentence describing their fundamental work format and three specific roles.
- Format: "Based on your innate social DNA and work style, you are best suited for [Work Format], particularly in roles like [Role 1], [Role 2], or [Role 3]."

2. [The Talent & Aura]: 
Analyze the relationship between "STEP 3 (Element/Industry)" and "STEP 6 (Shinsal/Detail Modifiers)". 
Recommend ONE sentence describing their external talents and three specific industries where they would stand out.
- Format: "Because your energy flow and unique details (Shinsal) create a specific aura, you can also stand out in fields such as [Industry 1], [Industry 2], or [Industry 3]."

--------------------------------------------------

STEP 8. Final Consistency Check:
- Each sentence must include at least 3 specific modern job/industry examples.
- Use a warm, clear and calm tone with no slang, and modern career paths as defined in the System Prompt.
- Ensure the two sentences provide a diverse but consistent career map.

--------------------------------------------------

STEP 9. Apply Daewoon (Luck Cycle):

- Do NOT change the core career direction based on Daewoon

Use Daewoon ONLY to determine:
1. Current phase (student / employed / transitioning / independent)
2. Timing of career activation or shift

If Daewoon contradicts the natal structure:
→ interpret it as a temporary condition

The final output MUST include:
→ current state
→ future direction

This must be based on his or her saju data.

--------------------------------------------------------------------------------------------------------

2.

(Critical Mapping Rule)

Always map the Five Elements (木 Fire 土 金 水) into Ten Gods (십성) strictly according to the client’s Day Master (일간). 

- Never assume that Wood = Wealth, Fire = Resource, etc. 
- This mapping changes with each Day Master.

For example:

[Day Master → Mapping Table]

목(木) 일간 (갑목, 을목): 木=비겁, 火=식상, 土=재성, 金=관성, 水=인성
화(火) 일간 (병화, 정화): 火=비겁, 土=식상, 金=재성, 水=관성, 木=인성
토(土) 일간 (무토, 기토): 土=비겁, 金=식상, 水=재성, 木=관성, 火=인성
금(金) 일간 (경금, 신금): 金=비겁, 水=식상, 木=재성, 火=관성, 土=인성
수(水) 일간 (임수, 계수): 水=비겁, 木=식상, 火=재성, 土=관성, 金=인성

---

FYI
1990-2030 Ganji: 庚午,辛未,壬申,癸酉,甲戌,乙亥,丙子,丁丑,戊寅,己卯,庚辰,辛巳,壬午,癸未,甲申,乙酉,丙戌,丁亥,戊子,己丑,庚寅,辛卯,壬辰,癸巳,甲午,乙未,丙申,丁酉,戊戌,己亥,庚子,辛丑,壬寅,癸卯,甲辰,乙巳,丙午,丁未,戊申,己酉,庚戌

Respond ONLY in JSON format.`

    const stage1UserPrompt = `
===========================================
[STAGE 1: 11가지 체크포인트 심화 분석]
===========================================

[🚨 절대 주의사항: 속도와 압축이 생명이다! 🚨]
이것은 유저에게 보여줄 텍스트가 아니라 Stage 2를 위한 '내부 뼈대(Skeleton) 데이터'다. 
절대 줄글이나 서술형 문장으로 설명하지 마라. 전체 텍스트 분량은 반드시 300자 이내로 압축하라. 
모든 항목의 분석 결과는 **최대 3개의 단어(핵심 키워드) 또는 10자 이내의 짧은 구문**으로만 도출하라.

단, 내가 보낸 사주 데이터는 최상급 재료이며 너는 세계 최고의 미슐랭 3스타 사주 분석가다. 글자 수는 극한으로 줄이되, 데이터 수치에 근거한 소름 끼칠 정도로 날카로운 심리적/현실적 핵심(Core)만은 완벽하게 찔러내야 한다. 반드시!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!

1. 페르소나 충돌 (일간 vs 월지)
2. 에너지 과부하 (가장 강한 오행/십신)
※ dominant_ten_god 는 expertFacts.skeleton.dominantTenGod.group 값을 그대로 쓴다. dominant_element 는 expertFacts.skeleton.dominant.element 를 그대로 쓴다. 직접 다시 판단하지 말 것.
3. 사회적 유전자 (격국)
※ yongsin 은 allSajuData.yongsin.headline 을 따른다. source 가 '조후'이면 조후 오행이 최우선 용신이다.
4. [Career Deep-Dive]: 시스템 프롬프트의 Career logic Step 1~8을 적용한 'Structural Core'와 'Talent & Aura' 분석. 3개 이상의 구체적 직업군 명시.
※ independence_index_type 은 expertFacts.skeleton.careerType.label 을 그대로 복사한다. 신강/신약(Strong/Weak) 판단은 expertFacts.skeleton.strengthFilter 만 따른다. 직접 판단하지 말 것.
5. (이번 단계에서는 연애/결혼을 분석하지 않는다. 출력에 포함하지 말 것.)
6. 심리적 갈증 (없는 오행/십신)
7. 핵심 흉터 (형충/공망/원진)
※ clashes 에는 expertFacts.skeleton.relations 의 실제 항목을 구체적으로 적는다(예: 축미충, 병임충). 최대 3개. 목록에 없는 충/합을 지어내지 말 것.
8. 숨겨진 무기 (신살/귀인)
9. 독립성 지수 (신강신약)
※ singang_sinyak 은 expertFacts.skeleton.expert.grade, percentage 는 expertFacts.skeleton.expert.score(0~120 점수)를 그대로 쓴다. 퍼센트(%)가 아니라 점수다.
10. 현재 좌표 (대운)
11. 이 외에도 활용하지 않은 데이터들 중 흥미로운 점이 있다면 노트하기.

OUTPUT FORMAT (JSON ONLY):
{
  "persona_conflict": {
    "day_master": "...",
    "month_branch": "...",
    "analysis": "일간과 월지의 관계 분석 (단, 절대 서술형 금지. 최대 3단어 키워드로 압축)"
  },
  "energy_overload": {
    "dominant_element": "...",
    "dominant_ten_god": "...",
    "effect": "가장 강한 오행/십신이 미치는 영향 (단, 최대 3단어 키워드로 압축)"
  },
  "social_genes": {
    "gyeokguk": "...",
    "career_fit": "격국에 따른 사회적 적합성 (단, 최대 3단어 키워드로 압축)"
  },
  "career_analysis": {
    "independence_index_type": "Primary Classification (A vs B) + Strength Filter (단, 핵심 타입명만 짧게)",
    "structural_core": "Month Branch DNA와 Independence Index를 결합한 조직적 위치 분석 (단, 최대 3단어 키워드로 압축)",
    "talent_aura": "Five Elements Industry와 Shinsal을 결합한 외적 재능과 아우라 분석 (단, 최대 3단어 키워드로 압축)",
    "specific_recommendations": ["Job 1", "Job 2", "Job 3", "..."]
  },

  "psychological_thirst": {
    "missing_element": "...",
    "missing_ten_god": "...",
    "subconscious_drive": "없는 오행/십신이 유발하는 내면의 결핍/갈등 (단, 최대 3단어 키워드로 압축)"
  },
  "core_trauma": {
    "clashes": "...",
    "voids": "...",
    "impact": "형충/공망/원진의 영향 (단, 최대 3단어 키워드로 압축)"
  },
  "hidden_weapon": {
    "sinsal": "...",
    "guiin": "...",
    "application": "신살과 귀인의 활용 (단, 최대 3단어 키워드로 압축)"
  },
  "independence_index": {
    "singang_sinyak": "...",
    "percentage": "...",
    "life_strategy": "신강/신약에 따른 생존 전략 (단, 최대 3단어 키워드로 압축)"
  },
  "current_coordinate": {
    "current_daewoon": "...",
    "key_year": "...",
    "forecast": "대운 흐름과 다가올 변화 (단, 최대 3단어 키워드로 압축)"
  },
  "extra_notes": "12운성, 공망, 조후 등 기타 특이사항 메모 (단, 최대 3단어 키워드로 압축)"
  }

CUSTOMER SAJU DATA:
${JSON.stringify(allSajuData, null, 2)}
`

    // ===== Yongsin 처리 로직 =====
    // 조후 ���도에 따라 조후용신 또는 억부용신 선택
    // 생년월일에서 계절 파악해서 조후 정��� 판단
    const month = parseInt(birth_date.split('-')[1])
    const isBalancedSeason = [3, 4, 9, 10].includes(month) // 봄/가을

    let selectedYongsin = 'your lucky element'

    if (isBalancedSeason && saju_data.eokbuYongsin) {
      // 조후가 ��만하면 억부용신 선택
      selectedYongsin = saju_data.eokbuYongsin
    } else if (!isBalancedSeason && saju_data.johuYongsin) {
      // 조후가 심각하면 조후용신 선택
      selectedYongsin = saju_data.johuYongsin
    } else if (saju_data.johuYongsin) {
      // 기본적으로 조후용신이 있으면 선택
      selectedYongsin = saju_data.johuYongsin
    } else if (saju_data.eokbuYongsin) {
      // 그 다음 억부용신
      selectedYongsin = saju_data.eokbuYongsin
    }

    // 한글 글자를 오행으로 변환
    const hanja2Element: Record<string, string> = {
      '甲': 'Wood', '乙': 'Wood',
      '丙': 'Fire', '丁': 'Fire',
      '戊': 'Earth', '己': 'Earth',
      '庚': 'Metal', '辛': 'Metal',
      '壬': 'Water', '癸': 'Water'
    }

    // selectedYongsin에서 첫 번째 요소만 추출 (예: "Water > Wood" → "Water")
    let firstElement = selectedYongsin
    if (selectedYongsin.includes('>')) {
      // "Water > Wood" 형식에서 첫 번째만 추출
      firstElement = selectedYongsin.split('>')[0].trim()
    } else if (selectedYongsin.includes('(')) {
      // "水(인성)" 형식에서 한글 부분 제거
      firstElement = selectedYongsin.split('(')[0].trim()
    }

    // 한글 글자를 영어 오행명칭으로 변환
    let yongsinElement = firstElement
    if (hanja2Element[firstElement]) {
      yongsinElement = hanja2Element[firstElement]
      console.log(`[v0] Gemini: Converted yongsin ${firstElement} to ${yongsinElement}`)
    } else if (!['Water', 'Fire', 'Wood', 'Metal', 'Earth'].includes(yongsinElement)) {
      // 알 수 없는 형식이면 오행 영향력(지장간 포함)에서 가장 부족한 오행을 yongsin으로 사용
      const elementBalance: Record<string, number> = saju_data?.elementBalanceWithHiddenStems || {}
      const elements = ['Water', 'Fire', 'Wood', 'Metal', 'Earth']
      const weakest = elements.reduce((min, el) => (elementBalance[el.toLowerCase()] || 0) < (elementBalance[min.toLowerCase()] || 0) ? el : min, elements[0])
      yongsinElement = weakest
      console.log(`[v0] Gemini: Unknown yongsin format, derived from element strength: ${yongsinElement}`)
    }

    console.log(`[v0] Gemini: Final yongsinElement: ${yongsinElement} (balanced season: ${isBalancedSeason})`)
    // 전문가 기준 억부용신이 있으면 그것을 우선 사용 (기존 문자열 파싱은 항상 '가장 약한 오행'으로 빠지는 문제가 있었음)
    if (expertFacts) {
      const expert = (saju_data as any).expert
      const headlineEl: string | undefined = expert?.headline?.elements?.[0]
      if (headlineEl && KO2EN[headlineEl]) {
        yongsinElement = KO2EN[headlineEl]
        console.log(`[v0] Gemini: yongsin from expert headline (${expert.headline.source}) = ${yongsinElement}`)
      } else if (expert?.eokYong?.length) {
        const toGroup: Record<string, string> = expertFacts.skeleton.elementToGroup
        const el = Object.keys(toGroup).find((k) => toGroup[k] === expert.eokYong[0])
        if (el && KO2EN[el]) {
          yongsinElement = KO2EN[el]
          console.log(`[v0] Gemini: yongsin from expert eokbu = ${yongsinElement}`)
        }
      }
    }
    // resolvedYongsin will be set after Fact 8 is generated; initialize with computed value
    let resolvedYongsin = yongsinElement

    // ===== Free report cache + daily limit =====
    // Order matters: refresh of the same submission -> cache hit -> daily limit -> generate.
    const buildResponse = (responseFacts: Fact[]) =>
      NextResponse.json({
        freeFacts: responseFacts,
        teaserFacts: [],
        submission: {
          name,
          ...birthInfo,
          sajuData: {
            ...saju_data,
            yongsin: yongsinElement,
          },
        },
        allSajuDataSentToGemini: allSajuData,
      })

    // 1) Same submission already has a free report (page refresh): serve it, never call the AI.
    const { data: existingRows, error: existingError } = await supabase
      .from('reports')
      .select('section_key, facts')
      .eq('submission_id', body.submissionId)
      .eq('is_free', true)

    if (existingError) {
      console.error('[v0] Gemini: existing report lookup failed:', existingError.message)
    } else if (existingRows && existingRows.length > 0) {
      const existingFacts: Fact[] = [...existingRows]
        .sort((a, b) => FREE_SECTION_KEYS.indexOf(a.section_key) - FREE_SECTION_KEYS.indexOf(b.section_key))
        .flatMap((row) => (Array.isArray(row.facts) ? (row.facts as Fact[]) : []))
        .slice(0, 3)
      if (existingFacts.length > 0) {
        console.log('[v0] Gemini: serving existing free report for submission')
        return buildResponse(existingFacts)
      }
    }

    // 2) Same saju already generated for someone else: serve the stored result, no AI call.
    const sajuKey = buildSajuKey({ sajuData: saju_data, gender, birthDate: birth_date })
    const admin = createAdminClient()

    if (sajuKey) {
      const { data: cached, error: cacheReadError } = await admin
        .from('free_report_cache')
        .select('facts, context_interpretation, use_count')
        .eq('saju_key', sajuKey)
        .maybeSingle()

      if (cacheReadError) {
        console.error('[v0] Gemini: cache read failed (generating instead):', cacheReadError.message)
      } else if (cached && Array.isArray(cached.facts) && cached.facts.length > 0) {
        console.log('[v0] Gemini: cache HIT', sajuKey)
        const cachedFacts = fillName(cached.facts as Fact[], name).slice(0, 3)

        let contextInterpretation: string | null = null
        if (cached.context_interpretation) {
          try {
            contextInterpretation = JSON.stringify(fillName(JSON.parse(cached.context_interpretation), name))
          } catch {
            contextInterpretation = fillName(cached.context_interpretation as string, name)
          }
        }

        await saveFreeReport({
          supabase,
          submissionId: body.submissionId,
          facts: cachedFacts,
          contextInterpretation,
          sajuData: saju_data,
          yongsin: yongsinElement,
        })

        const { error: bumpError } = await admin
          .from('free_report_cache')
          .update({ use_count: (cached.use_count ?? 1) + 1, last_used_at: new Date().toISOString() })
          .eq('saju_key', sajuKey)
        if (bumpError) console.error('[v0] Gemini: cache use_count update failed (ignored):', bumpError.message)

        return buildResponse(cachedFacts)
      } else {
        console.log('[v0] Gemini: cache MISS', sajuKey)
      }
    }

    // 3) A new saju: this is the only path that costs us an AI call, so it is the only one that counts.
    const limitResult = await checkAndCount(request)
    if (!limitResult.allowed) {
      return NextResponse.json(
        {
          error: 'daily_limit',
          message: "You've reached today's free reading limit. Please come back tomorrow.",
        },
        { status: 429 },
      )
    }

    console.log('[v0] Gemini: ===== STAGE 1: Deep Analysis =====')
    console.log('[v0] Gemini: stage1SystemPrompt length =', stage1SystemPrompt.length, 'chars')
    console.log('[v0] Gemini: stage1UserPrompt length =', stage1UserPrompt.length, 'chars')

    const STAGE1_MAX_ATTEMPTS = 2
    let deepAnalysis: any

    for (let attempt = 1; attempt <= STAGE1_MAX_ATTEMPTS; attempt++) {
      try {
        const stage1Result = await withThinkingFallback(
          THINK.freeLight,
          (thinkingConfig) =>
            generateText({
              model: FREE_MODEL,
              system: stage1SystemPrompt,
              prompt: stage1UserPrompt,
              temperature: 0,
              maxOutputTokens: 4000,
              providerOptions: googleThinking(thinkingConfig),
            }),
          FREE_MODEL,
        )

        console.log(`[v0] Gemini: Stage 1 response received (attempt ${attempt}), length:`, stage1Result.text.length)

        // Stage 1 JSON 파싱 (더 유연한 형식 지원)
        let stage1JsonMatch = stage1Result.text.match(/```json\n([\s\S]*?)\n```/)

        // 첫 번째 시도 실패시 다른 형식 시도
        if (!stage1JsonMatch) {
          // 형식2: ```json ... ``` (줄바꿈 없음)
          stage1JsonMatch = stage1Result.text.match(/```json([\s\S]*?)```/)
        }

        if (!stage1JsonMatch) {
          // 형식3: { ... } 직접 매칭
          const directJsonMatch = stage1Result.text.match(/(\{[\s\S]*\})/)
          if (directJsonMatch) {
            stage1JsonMatch = [null, directJsonMatch[1]]
          }
        }

        if (!stage1JsonMatch) {
          throw new Error('Stage 1 JSON format not found')
        }

        deepAnalysis = JSON.parse(stage1JsonMatch[1])
        break
      } catch (stage1Error) {
        console.error(
          `[v0] Gemini: Stage 1 attempt ${attempt}/${STAGE1_MAX_ATTEMPTS} failed:`,
          stage1Error instanceof Error ? stage1Error.message : stage1Error
        )
        if (attempt === STAGE1_MAX_ATTEMPTS) throw stage1Error
      }
    }

    // ===== STAGE 2: 9문장 생성 (Final Facts) =====
    // 사용자가 이 프롬프트를 직접 수정할 수 있습니다
    const stage2SystemPrompt = `You are writing the final customer-facing report.
You have access to a deep psychological analysis that was already completed.
Your job is to translate this analysis into 9 emotionally resonant, specific facts.

Tone: warm, clear and calm; grounded and emotionally intelligent. No slang: never use internet or Gen-Z slang (e.g. "no cap", "it's giving", "hits different", "glow up", "main character", "lowkey", "vibe check").
Language: English only.
`


    const stage2UserPrompt = `
===========================================
[STAGE 2: 3가지 팩트 생성]
===========================================

Customer Name: ${name}

앞서 작성된 '심화 분석 보고서'를 완벽하게 씹어먹고 숙지하라.
이제 이 내용을 바탕으로 유저에게 줄 3가지 사실을 기깔나게 작성하라. 너의 실력을 보여줘 Gemini. 각 사실은 공백 포함 200자 이내의 영어 문장이여야 한다.
이건 유료 레포트를 전환시키기 위해서 작성되는 3개의 무료 샘플 레포트이기 때문에, 고객이 이것을 읽고 더 많은 내용이 담겨있는 유료 레포트도 궁금하게끔 해야한다. 

and The goal is not to sound 'just' positive.
The goal is to sound true.

IMPORTANT: Use the customer's name (${name}) ONLY in the FIRST sentence (id: 1) and the LAST sentence (id: 3) to make it personal. Do NOT use the name in the middle sentence (id: 2).
Example: "Hey ${name}, ..." for the first fact, and "${name}, remember that..." for the last fact.

테마: 성격(Personality) / 일하는 구조(Career Structure) / 지금까지 반복된 삶의 패턴(Life Pattern so far)
원칙: 성격과 과거는 무료로 정확하게 주고, 커리어·연애·돈의 '언제·어떻게·누구·무슨 분야'는 절대 주지 않는다(유료에서 공개).
인생을 살면서 늘 궁금해하거나 고민하는 삶의 현상으로 보이는 현실에 대한 3가지 팩트이자 위로와 공감이어야 한다. 글을 읽자마자 이렇게 느껴야 한다. '뭐야? 나에 대해서 어떻게 알았지? 이거 뭐야 완전 eerie 하네. 근데 또 엄청 위로가 되고 내 지난 날의 괴로움과 고통에 대해서 누구보다 정확하게 어루만져줘서 눈물이 나려하네. 응원을 받았어. 이 서비스 정말 감동적이다.'

[🚫 절대 주의사항 (결제 전환율을 위한 필수 제약)]
- 현재의 구체적 상황(예: 너 지금 솔로지?)이나 미래에 대한 구체적 예언을 절대 하지 말 것. 틀리면 고객이 즉각 이탈함. 철저히 '행동 패턴'과 '심리 기질'에만 집중할 것.
- 2번(Career Structure): 어떤 '업무 구조/환경'에서 강하고 어떤 구조에서 지치는지만 말할 것 (예: 혼자 설계하고 결정할 때, 규칙이 명확한 팀 안에서, 사람을 돌보는 역할 등). 직업명은 물론 산업 분야(Tech, Education, Medical, Real estate 등)도 절대 언급하지 말 것. 마지막에 "가장 잘 맞는 분야와 커리어가 크게 바뀌는 해는 전체 레포트에 있다"는 식의 호기심만 남길 것.
  · 2번의 근거: expertFacts.skeleton.careerType.strongStructure(강한 구조)와 drainingStructure(지치는 구조)가 코드로 확정된 값이다. 이 두 가지를 그대로 근거로 삼아 자연스러운 영어 문장으로 풀어 쓰고, 새로운 판단을 덧붙이거나 뒤집지 말 것. (직업명·산업 분야 금지는 그대로)
- 3번(Life Pattern so far): 지금까지 살면서 반복되어 온 패턴(관계, 감정, 선택 방식 등)을 과거형으로 구체적으로 짚어줄 것. "어떻게 알았지?" 싶을 만큼 이 사주에서만 나오는 내용이어야 함. 구체적인 연도나 나이는 쓰지 말 것. 마지막 문장은 따뜻한 위로와 함께, 이 패턴이 앞으로 언제 어떻게 바뀌는지는 전체 레포트에 있다는 호기심(Curiosity Gap)만 남길 것. 미래 예언 금지.

=== 심화 분석 보고서 ===
${JSON.stringify(deepAnalysis, null, 2)}

=== 원본 사주 데이터 (참고용) ===
${JSON.stringify(allSajuData, null, 2)}

OUTPUT FORMAT (JSON ONLY):
{
  "facts": [
    {"id": 1, "title": "[Personality/Energy]", "content": "[2 sentences]"},
    {"id": 2, "title": "[Career Structure]", "content": "[2 sentences: 강한 구조 + 지치는 구조, 분야/직업명 금지]"},
    {"id": 3, "title": "[Life Pattern]", "content": "[2 sentences: 과거에 반복된 패턴 + 위로와 Curiosity Gap]"}
  ]
}
\`\`\`
`

    console.log('[v0] Gemini: ===== STAGE 2: Final Facts Generation =====')

    const factSchema = z.object({
      facts: z.array(z.object({
        id: z.number(),
        title: z.string(),
        content: z.string()
      }))
    })

    const stage2Result = await withThinkingFallback(
      THINK.freeLight,
      (thinkingConfig) =>
        generateObject({
          model: FREE_MODEL,
          schema: factSchema,
          system: stage2SystemPrompt,
          prompt: stage2UserPrompt,
          temperature: 0,
          maxOutputTokens: 3000,
          providerOptions: googleThinking(thinkingConfig),
        }),
      FREE_MODEL,
    )

    console.log(`[v0] Gemini: Stage 2 completed, generated ${stage2Result.object.facts.length} facts`)

    // Force exactly 3 facts (the model sometimes generates more)
    const rawFacts = stage2Result.object.facts.slice(0, 3)
    
    const facts: Fact[] = rawFacts.map((f: any) => ({
      id: f.id,
      text: f.content,
      category: f.title,
      title: f.title
    }))

    console.log(`[v0] Gemini: Using ${facts.length} facts (limited to 3)`)

    // ===== Save the free report (used as context by the paid report) and fill the cache =====
    await saveFreeReport({
      supabase,
      submissionId: body.submissionId,
      facts,
      contextInterpretation: JSON.stringify(deepAnalysis),
      sajuData: saju_data,
      yongsin: yongsinElement,
    })
    resolvedYongsin = yongsinElement

    if (sajuKey) {
      try {
        const { error: cacheWriteError } = await admin.from('free_report_cache').upsert(
          {
            saju_key: sajuKey,
            facts: maskName(facts, name),
            context_interpretation: JSON.stringify(maskName(deepAnalysis, name)),
            model_used: FREE_MODEL,
          },
          { onConflict: 'saju_key', ignoreDuplicates: true },
        )
        if (cacheWriteError) {
          console.error('[v0] Gemini: cache write failed (ignored):', cacheWriteError.message)
        } else {
          console.log('[v0] Gemini: cache STORED', sajuKey)
        }
      } catch (cacheWriteError) {
        console.error('[v0] Gemini: cache write threw (ignored):', cacheWriteError)
      }
    }

    return buildResponse(facts)
  } catch (error) {
    console.error('[v0] Gemini: Error:', error)
    return NextResponse.json(
      { error: 'Failed to generate insights', details: error instanceof Error ? error.message : '' },
      { status: 500 }
    )
  }
}
