// 유료 리포트 새 파이프라인 (PAID_PIPELINE=sections): 뼈대 1회 + 섹션 작성 3회(병렬, 각 3섹션) + 코드 조립.
// 섹션마다 "고객이 궁금해하는 질문 목록"에 답하는 한 덩어리 글을 쓰고, 번호 붙은 카드 문장만 코드가 잘라 카드 JSON으로 만든다.
// 이 파일은 기존 파이프라인(paid-notes.ts / route.ts)을 건드리지 않는다. 스위치가 꺼져 있으면 아무 데서도 호출되지 않는다.
import { generateText } from 'ai'
import { sectionsModel, thinkingOptionsFor, thinkingConfigsFor, outputBudgetFor } from '@/lib/ai/models'
import { TAILS } from './tails'
import { stripCjkDeep } from './gumiho-context'

// ---------------------------------------------------------------------------------------------
// 섹션별 "고객이 궁금해하고, 대답 듣고 싶어하는 질문" (사용자가 직접 쓴 원문. 요약·생략 금지)
// ---------------------------------------------------------------------------------------------
export const SECTION_QUESTIONS: Record<number, string> = {
  1: `나라는 사람, 내 사주를 한 장면으로 표현하면 무엇인가요? 내 캐릭터는 무엇이고, 내 캐릭터 주위의 내 주위환경이 이루어져있는 사주 그림은 마치 어떤 모습인가요? 이 모습으로 인해 내가 삶을 살아오면서 마주했을 당연하게 관심이 가고 누려왔던 것들, 그리고 자주 마음대로 안풀리고 답답해했을 것은 무엇인가요? 수 많은 사람들 중, 나만의 특징이 될만한 내 기질의 본바탕에 대해서 알려주세요.`,
  2: `과거로 돌아가봅시다. 어렸을 적 내 시절, 나는 어떤 환경에 놓인 어떤 아이였을까요? 부모님과는 어떤 분위기의 집이었고, 형제자매가 있든 외동이든 또래와는 어떤 관계였을까요? 내게 넘치는 것과 모자란 것은 무엇이었을까요? 그걸 어떻게 채웠을까요? 구체적인 연도가 있다면, 학업이나 재능 등 표기할만한 내 어린 시절의 삶이 있을까요? 어린 시절 내가 힘들어했을 점도 있나요? 혹은 어딘가에 몰두하고 있었을까요?`,
  3: `내 지금에 대해서 얘기해보죠. 지금 내 나이, 전체 인생에서 나는 어떤 대운의 시기에 속해있나요? 이 대운의 시기가 내 인생에서 의미하는 것은 구체적으로 어떤 시기이죠? 내가 버텨온 힘과 내 매력은 뭘까요? 나라는 사람이 되고 싶은 성격과 실제 성격의 차이가 있을까요? 바뀌는 방법도 있을까요? 칭찬해주실 점도 있나요? 쓴소리 해주실 점도 있나요? 내 삶에 축복으로 누리고 있는 것이 있을까요? 아니면 내가 끊고 싶어도 잘 안끊어지는 마음의 습관이나 병도 있을까요?`,
  4: `나는 커리어에 대해서 요즘 고민이 많아요. 나에게 타고나게 맞는 일이 있다면 구체적으로 알려주세요. 과거에 커리어 적으로 나에게 인상깊었던 연도가 있으면 알려주시고요. 어떤 환경, 그리고 어떤 업종, 그리고 직업의 예시가 있을까요? 정확하다는 전제하에, 많으면 많을수록 좋아요. 나의 커리어적 성향과 부름 (콜링) 을 알기 위해서 최대한 구체적으로 안내해주세요. 그리고 그 배경이 되는 기질적 문맥도 있으면 알려주시고요. 내가 만약 10년 뒤 직업에서 성공해서 부자가 되어있다면, 아마 어떤 일을 어떻게 해서일지 구체적으로 안내해주세요. 트랜디한 요즘 직업 시장에 대입해서 알려주시면 더 좋을 것 같아요.`,
  5: `나는 정말 돈을 많이 모으고 싶어요. 나에게는 돈이 어떤 방식으로 들어오는지 알려주세요. 그리고 돈이 어떻게 새는지에 대해서도 알려주세요. 내가 돈을 많이 벌려면 어떤 방식으로 벌게될지 예측해주시고 추천해주세요. 주의해야 할점이 있다면 알려주시고, 추천해주실 점이 있다면 구체적인 연도와 함께 추천해주세요.`,
  6: `요즘 연애 관련해서도 사실 고민이 매우 많아요. 내가 끌리는 사람은 누구에요? 나에게 정말 잘 맞는 사람은 누구에요? 내가 만약 연애를 한다면, 어떤 연애를 해왔을까요? 구체적으로 강렬했던 시기가 있을까요? 앞으로 결혼을 하게 된다면 구체적으로 배우자를 만나게 될만한 추천 결혼 시기가 있을까요? 미래도 상관 없어요. 내가 연애를 잘할 수 있게 되는 꿀팁이 있을까요? 혹은 조심해야 할 점은요?`,
  7: `쓴소리 좀 해주세요. 내가 남에게 어떻게 상처를 주나요? 고칠점이 있으면 알려줘요. 그리고 내가 요즘 현재 자주 하는 고민들이 있어요. 이 고민들이 뭘까요? 이 고민들이 미래에 만약 잘 해결되어 있다면, 내가 어떤 방식으로 풀었기 때문일까요? 나는 정말 지금보다 더 행복하고 성공하고 싶어요. 아마 미래에는 그렇게 되어있겠죠? 어떤 방식으로 사고하고, 마음을 먹고, 행동하면 될까요? 내 10년 뒤 미래가 나에게 구체적으로 해주고 싶어하는 위로와 응원의 말은 무엇일까요?`,
  8: `내 아픈점을 아시나요? 힘들고 괴롭고 혼자서 아파했던 점이 무엇이었을까요? 위로를 좀 해주세요. 저는 상처와 고민이 많고, 그 동안 참 힘들었어요. 정말 인생이 힘들었어요. 공감하시죠? 그리고 나에게 추천해주실만한 장소, 방향, 국내/해외지역, 집 구조, 혹은 색깔, 숫자, 물건이 있다면 알려주세요. 행운이 나에게 더 함께 올 수 있도록 위로하고 응원해주세요.`,
  9: `내가 버텨온 힘은 무엇이었을까요? 그리고 앞으로 내가 나아갈 앞으로의 3년~5년은 어떤 시기일까요? 어떤걸 구체적으로 기대할 수 있을까요? 내가 곁에 둘 사람인 귀인이 어디서 어떻게 만나게 될까요? 사람들이 바라보게 될 나의 모습은 어떤 모습일까요? 마지막으로 가기 전에 쓴소리도 해주시고요. 그리고 벅찬 응원도 해주세요.`,
}

// 섹션 카드 수 (01,07,09 = 10장 / 나머지 = 11장). 합계 96장.
export const SECTION_CARD_COUNTS = [10, 11, 11, 11, 11, 11, 10, 11, 10]
export const SECTION_GROUPS: number[][] = [[1, 2, 3], [4, 5, 6], [7, 8, 9]]
// 카드 길이: 기존 220자의 1.4~1.5배 = 목표 300~360자. 이 값을 넘으면 검사에서 문제 카드로 본다.
export const SECTION_CARD_TARGET = '280-360'
export const SECTION_CARD_MAX = 420

const pad = (n: number) => String(n).padStart(2, '0')

// ---------------------------------------------------------------------------------------------
// 섹션별 추가 지시 (사용자가 요청한 추가 질문 포함)
// ---------------------------------------------------------------------------------------------
const SECTION_RULES: Record<number, string> = {
  1: `SECTION 01 IS THE OPENING: THE BIG PICTURE OF THIS PERSON'S BORN NATURE. It overrides the "no Saju terms" and "everyday scene in every card" rules above, as follows.
- Voice: calm, composed and plain, like a thoughtful guide opening a map. Card 1 should let the reader feel "first, let me show you the main features of your born nature, and then the rest of the report builds on it". Less drama and fewer micro-moments than later sections: one clear trait per card, one short concrete example per card at most.
- Every card from card 5 on follows the same small shape: (a) one trait of this person in plain words, (b) one short "because" clause that gives the chart basis in plain English, (c) what it looks like in life, in one sentence.
- THE ONLY CHART BASIS WORDS YOU MAY USE IN SECTION 01 (all in plain English): the person's natural image and name (the Orb), the season they were born in, the five elements named in plain English (Wood, Fire, Earth, Metal, Water) as "plenty of", "very little" or "almost missing", and "a strong sense of self" or "a gentle sense of self". At most ONE basis phrase per card, and no more than ONE card in a row carries a basis phrase. Example shapes: "You were born in early summer, and your chart runs hot, so ..." / "Fire is strong in your chart and Wood is almost missing, so ideas flare fast but starting something new takes a push."
- Never in section 01: Korean or Chinese words, ten-god names, pillar names, stem-branch names, relation names, star names, percentages, scores. Only use element and season basis that appear in natalProfile or the orb data; never invent one.
- SECTION DATA natalProfile is the evidence. Use landscape (the natural image plus the birth season) for the identity line and the Orb, elementBalance lines for "what is plentiful and what is nearly missing", tenGodBalance lines (translated to plain themes, never named) for what you lean on and what you lack, and structure for how strong the sense of self is and what the chart needs. If tenGodBalance says a theme is weak or barely visible, never say it is totally absent.
- Cards 1-4 are special, and each must be specific to THIS chart (never a generic Day Master description):
  (1) card 1 starts "Hey <FirstName>," and gives one memorable identity line for this chart (a nickname plus why) and one sentence saying this section opens with the main features of the born nature;
  (2) outside versus inside: what other people see versus what really goes on in you, with a basis phrase and one short example;
  (3) the Orb: say SECTION DATA orb.name exactly, word for word, and why this chart has it, using orb.subtitle. If orb is null, describe the Day Master's picture in nature instead;
  (4) rarity: use ONLY orb.rarity elementPattern.text and missingElement.text. Call something "rare" only if oneIn >= 50 or the percent is <= 20, otherwise state it neutrally. NEVER mention the Day Pillar or "1 in 60". If there is no rarity data, write a normal card.
- Card 1 uses a warm image (garden, sunlight, steady ground).
- Cover, with the shape above: what you have naturally enjoyed or been drawn to, what keeps not going your way and frustrates you, the one trait that makes you different from most people, and where your natural strengths and your soft spots sit. End the section by pointing forward to the sections that follow, without naming them.`,
  2: `- NO YEARS AND NO AGES AT ALL in this section: never write a four-digit year, never write "at age 7" or "in your twenties" as a date. Speak in life stages instead ("as a small kid", "around the time you started school", "in your teens"). The chart data for this section deliberately has no years.
- SECTION DATA familyChildhood is the evidence for this section (natalProfile.tenGodBalance supports it). Use it as hidden evidence, translated into everyday scenes, and never name any data term. parents.* = the overall atmosphere of the home; siblings.* = the peer-and-sharing theme; childhood.firstStage = the first stretch of childhood (material, care, discipline, expression, peers are SEPARATE axes: never say "rich family" from strong material, never say "unloved" from light care); childhood.laterStage = at most one short mention of the teens; childhood.startsLabel tells when the first stretch begins, say it only in life-stage words. Read interactions as moods ("a sense of ease", "friction", "a shift in atmosphere"), never as events. If a hae and a wonjin appear on the same pair in natalRelations, treat them as ONE quiet friction, not two.
- MAY write (tendencies and atmosphere): the tone of the home (practical or emotional), what the child felt about closeness and distance, early independence, how values and learning were passed on, competition and cooperation with peers or siblings, what overflowed and what was short.
- PARENTS AND SIBLINGS, STRICT: speak of "your parents" together and of the atmosphere of the home. NEVER describe the father and the mother separately, never give either parent a personality, a style, a job or a role (not "your father was ...", not "your mother was ..."). For siblings, never say whether the reader has siblings, never say whether they are older or younger, brothers or sisters, and never say they were an only child; speak only of how the reader related to peers and to anyone close to their age, and write it so it fits a reader with siblings and an only child alike, in your own words (optional, never required: if you want an opening that fits both, something like "Whether you shared a room with a brother or sister or only with your own thoughts, ..." works, but do not copy it and do not feel obliged to use it).
- MUST NOT write (never state as fact): a parent's death, divorce, remarriage, illness, affair or job; a stepparent, grandparent or relative who raised the child; how many siblings and their gender, birth order; abuse or neglect; family wealth or bankruptcy; "your parents' marriage caused your relationship problems"; "your father pressed down your mother". Speak of the felt quality of relationships only.
- Many people grow up happy: do not force a wound the chart does not show. Say what was plentiful as well as what was missing.
- SECTION DATA natalProfile.tenGodBalance shows which life themes were overflowing and which nearly empty from the start. Use it, translated into everyday scenes, for "what overflowed, what was short, how you filled the gap", and never name the data terms.
- Cover the home atmosphere and the felt relationship with your parents as a pair, how you related to peers or siblings in general (not whether you had any), (if the chart shows little, say the family picture is quiet and talk about the child's inner world), what overflowed and what was short, how you filled the gap, what was hard, and what you got lost in.`,
  3: `- Where you are now: the current 10-year stretch of life (say what kind of season it is in plain words; you may give its years from SECTION DATA luckCycles.current.yearsActive and the reader's age from the CUSTOMER block), the strength that carried you here, your charm, the gap between who you want to be and who you actually are and whether and how it can change, one sincere compliment, one blunt thing you need to hear, a blessing you already enjoy, and one habit of the mind that is hard to quit.
- Use the cycle years and ages ONLY as listed in luckCycles. The same cycle always has the same years and ages.`,
  4: `- Deliver everything the free page promised: concrete jobs, the kinds of fields they sit in, and the year the path opens wide. Name 4-6 specific jobs or roles in total (real, current job titles of today's market, for example product manager, data analyst, clinic nurse, game designer, content strategist) grouped into 2-3 clusters that follow from SECTION DATA career/careerLean, spread across several cards, then say which cluster is the stronger path for building money (consistent with section 05).
- Say which working environments suit the person (team size, pace, structure, who they report to) and which wear them down, from the data.
- Past career year: if SECTION DATA lookBacks.career is not null, write exactly ONE card in the past tense, "Around <year> (age <age>), you most likely ...", with the reason in plain life terms. If it is null, write no past-year card.
- The opening years: if SECTION DATA career.timing.openingYears or careerShiftYear exists, say the path opens wide around that range (never a single "best year" unless only one is listed), and why in work terms.
- A ten-years-later card: "If you are rich and successful in your work ten years from now, it will most likely be because you ..." with a concrete way of working, set against how today's job market actually looks (AI tools, freelancing and creator work, remote teams, platform businesses), as a tendency.`,
  5: `- Cover: how money comes in for THIS person (steady salary, output they make or sell, deals and commissions, expertise or credentials, partnerships), how it leaks (name the real leak in everyday terms: friends, impulse, lending, subscriptions, "it is for work" spending, whatever the data supports), how this person will most likely earn a lot, what to watch out for, and what to do with specific years from SECTION DATA.
- The strongest money stretch is SECTION DATA wealthWindow, exactly (years and ages). Never call a low-scored stretch the strongest. If the next cycle is a low-scored one, call it a time of consolidating, not expanding, and never write the grade word ("Low", "low-rated", "rated Low") itself.
- MODERN MONEY METHODS: answer how well each of these fits this person's nature, in plain words, as a personality-fit reading and NOT as investment advice: long-term ETF-style index investing, real estate, short-term trading, living on a salary, pension and retirement saving, one big project or a business, a side project. Say which two or three fit best, which one tends to hurt this person, and why in everyday terms. Never name stocks, coins, funds, brands or amounts, never promise returns, never tell the reader to buy or sell.
- Money words: steady earned income, salary and saving belong to Direct Wealth (never call it windfall or gambling money); windfall, irregular or deal money belongs to Indirect Wealth and only when it is in the data.`,
  6: `- Cover: who you are drawn to, who actually suits you, what your love life has looked like so far (use pastPeaks from SECTION DATA lovePeak: the strong years of the past, as a likely experience), the coming window (upcomingPeak), tips for loving well, and what to be careful about.
- WHERE AND HOW you will meet the person who matters: one card on the setting and the way you tend to meet (through work or study, through family and old friends, through travel or a move, through a wide social circle, later through a new chapter), read from SECTION DATA romanceFacts and sinsalByPillar. A tendency, never an exact place or name.
- THE PERSON ITSELF, as tendencies from the partner element and palace in romanceFacts (use the table below): appearance and presence, the kind of work or work energy they tend to have, and their personality. Say it as "tends to", never as certainty.
  Partner element table (appearance / work energy / personality): Wood = tall or lean, upright posture, fresh look / teaching, growing things, design, health, anything about growth / kind, restless, idealistic. Fire = bright face, expressive eyes, warm colouring, lively / media, performance, sales, hospitality, energy / warm, quick, passionate, easily excited. Earth = solid, broad, calm steady presence / property, service, mediation, operations / patient, loyal, slow to change. Metal = clean-cut features, neat, sharp style / finance, technology, precision work, law, quality control / principled, reserved, decisive. Water = soft or deep eyes, fluid movement, a little mysterious / research, travel, communication, flexible or international work / clever, intuitive, hard to pin down.
- Timing comes ONLY from SECTION DATA lovePeak and romanceFacts (never invent a year). If a love year equals the report year, it is the current year and nearly over (today's date is in the CUSTOMER block): say "this year, in its last stretch" and let the weight fall on what it opens next, never promise it for a date that has passed. Describe a year as a stronger or calmer period for love, never as a guaranteed event. Never say "you will meet your spouse". Do not mention any other future relationship year.
- Follow the LOVE PEAK sentence given under REQUIRED SENTENCE (keep the years exactly). It already contains the line about a new family member, a precious friend or a pet for readers who are married or settled: keep it in exactly ONE card.
- Never suggest that marriage may be unnecessary, unwanted or not part of the reader's journey. If the partner star is weak or hidden, say the person values independence and does best with a partner who respects it. Consider the reader's age: no generic marriage advice to a student, no "first crush" framing for a 40-year-old.`,
  7: `- A letter-like section from the reader's future self about ten years from now. Do not put a calendar year on that letter (ten years from now is not in the data); speak as "me, ten years on".
- Cover: how you hurt other people without meaning to and what to fix (blunt but kind), the worries you carry most often right now, how those worries will most likely have been solved if things go well (the way of thinking and acting that solved them), how to think, decide and act to be happier and more successful than today, and the comfort and cheer your ten-years-later self wants to give you.
- Timing only from SECTION DATA (luckCycles, the next few years in decadeSummary and romanceFacts.yearLuck, and monthlyWindows). Tell the reader that the current pain is a meaningful growth pain.
- You may add ONE playful lifestyle line about the future self (a home vibe, a favourite corner of the day), framed as a vibe ("I can picture you"), never brands, prices or job titles, never a promise of money or relationships.`,
  8: `- Cover: the hurt you carried alone (name it as a felt, everyday experience, then comfort sincerely; this section is where the reader should feel held), then places, directions, countries, home layout, colours, numbers and objects.
- Directions, colours and lucky numbers come ONLY from SECTION DATA luckyItems (directions: at most 2; colours: 3 or fewer; numbers: one pair). Never invent others. Put the colours AND the numbers together on one card, the direction on its own card. Call the element "the element behind your lucky directions, colours and numbers", never "the primary lucky element". Say it is "missing from your chart" ONLY when luckyItems.basis says so.
- Element words ARE allowed in this section, in plain use (a water side, a fire side), because the advice is about them.
- Place card (may use up to 420 characters): start with the kind of terrain that suits the chart (Water: coasts, lakes, rivers, harbour cities; Metal: clean modern districts, dry highlands; Wood: forests, parks, green hills, leafy suburbs; Fire: warm sunny lively cities; Earth: calm inland plains, grounded towns). When the birth country is known, name at least two real places: one in that country or region and one abroad. Add "If you live somewhere else now, apply the same idea where you are: look toward the {direction} side and near {place type}." A vibe, never advice to relocate, never lucky or unlucky countries. Vary the examples between reports.
- Home layout and objects: from the useful element, say what kind of room, light, material and everyday object steadies this person (Water: dark blue, flowing things, a bedroom that is quiet and cool; Fire: warm light, a lamp that is on in the evening, red or orange accents; Earth: low sturdy furniture, ceramics, plants in clay pots; Metal: clean uncluttered surfaces, metal or white objects, a tidy desk; Wood: living plants, wood furniture, a window with green). Tendencies, not rules.
- Health and energy: lifestyle level only (sleep, stress habits, what drains and what recharges), never medical advice.`,
  9: `- Cover: the strength that has carried the reader so far; the next three to five years (use SECTION DATA luckCycles, decadeSummary and any years listed there) and what can concretely be expected in work, money, people and mood; the helpful person (guardian) you will meet: where and how you tend to meet them, read from SECTION DATA sinsalByPillar and tenGodsByGod (as a tendency: through work, study, family, an introduction, travel); how other people will see you in the next chapter; one last blunt thing before they go; and a big, heartfelt cheer.
- ONLY the current 10-year stretch and the next one (about 10-15 years), never stretches decades away. Never call a low-scored stretch a guaranteed peak, and never write a grade word for any stretch; describe it in life words (for a weak one: "a time of consolidating").
- The last four cards are chart-specific encouragement in a friend's voice aimed at the long-held worry, so the reader feels seen and allowed to rest ("you are going to be okay", "your chart gives you real staying power"). The very last card starts "<FirstName>, remember that ..." and is tied to the report year and ONE concrete chart item.`,
}

// ---------------------------------------------------------------------------------------------
// 공통 문체·사실 규칙
// ---------------------------------------------------------------------------------------------
const STYLE_RULES = `READER AND VOICE
The reader is an English speaker who knows nothing about Saju. Write like a warm, perceptive friend who has watched this person for years and says exactly what is true, in modern plain English. Honest first, kind always. Tendencies, never promises ("tends to", "most likely", "the chart leans toward"); never write "guarantee", "destined to" or "you will definitely". No fear-based language. No internet slang. No medical, legal or financial advice. 100% Latin script, plain text, no markdown, no ** characters.

NO SAJU TERMS IN THE CARDS
Never write a Saju word in a card: no ten-god names (Friend, Rob Wealth, Eating God, Hurting Officer, Direct or Indirect Wealth, Direct Officer, Seven Killings, Direct or Indirect Seal/Resource), no Day Master, Useful God, Daewoon or luck-cycle names, no stem-branch names such as 'Byeong-O', no relation names (Chung, Hyeong, Wonjin, Hap, Pa, Hae), no star or sinsal names, no "pillar". Translate every chart fact into the ordinary life it produces. Only the Orb name (section 01) and the element words in section 08 may stay. You may call a 10-year stretch "a ten-year season of life". Saju words are allowed ONLY in the internal EVIDENCE line, which the reader never sees.

EVERYDAY SCENES, SHARP AND SPECIFIC (the most important rule)
The reader should feel "how could it know that?". Every card must contain at least one concrete everyday scene, real inner thought, or sentence this kind of person has actually said or heard: the text you leave unsent at 1 a.m., the "I'm fine" that is not fine, the browser tab you keep open for three weeks, the friend you reply to last, the moment you rearrange your desk instead of starting. 소름돋을 정도로 날카롭고 구체적이어야 한다. Show these scenes as what this chart most likely produces, not as proven facts about their life.
AVOID: conservative hedging, vague statements, and anything that would be equally true for a random stranger ("you are sensitive but strong", "you care deeply", "you have a lot of potential"). Test every sentence: if it fits almost anyone, rewrite it with a specific scene. Do not write opening praise or filler.
Do NOT write cards that start "Truth Bomb:" or "Reframe:" and do not use those labels or any other label. Say the hard thing plainly inside the flow, kindly, with a real way forward.

FLOW (this is not a list of separate facts)
The cards of a section read in order as ONE continuous piece of writing. Follow this order: one-line verdict of the section first, then the felt question the reader is silently asking ("Have you ever noticed that ...?"), then what the chart shows turned into scenes (internal evidence turned into life), then realistic advice, tips and the blunt truth. Several chart facts may be woven into one card or one scene; do not give each card its own separate chart fact. Each card picks up where the last one stopped (no repeated openers, do not start card after card with "You"), nothing is said twice, and the closing cards of a section are the practical advice and the blunt truth, the very last one an open-door action for this week (a message to send, a boundary, a purchase, a place to go, a task), never a journaling or "reflect on" task.

LENGTH
Each card is 2-3 sentences, ${SECTION_CARD_TARGET} characters (hard maximum ${SECTION_CARD_MAX} including spaces). Count. A card is one line of text.

YEARS
Write a specific year (past, present or future) only when it appears in that section's DATA; copy it exactly. Past years in the past tense. Never invent a year or an age, never copy years from the free facts, never work out ages yourself. Section 02 has no years at all. If a section has no usable year, write none.

MONTHS
Name a month only from SECTION DATA monthly: a month is named for love only if it is in meetingOrDeepeningLove, for money only if it is in moneyOpportunities (if that list is empty, name no month for money), for a change or a new start only if it is in makingAChange, and for steady or grounded choices only if it is in steadyGroundedChoices. A month in cautionMonths may be named only as a time to be careful. Never write a range of months, and when a year is written next to a month it must be the year in the data. Always write a month as its name ("April 2027"), never as "2027-04".

BINDING FACT RULES
- strength.rule in the data is binding and never contradicted. The strength score is out of 120, never a percentage.
- Cycle years and ages: copy exactly from luckCycles. International ages only. The same cycle always has the same years and ages. Never mention a cycle that is not listed.
- A ten god belongs only to the position listed in tenGodsByPosition (a stem and a branch are different positions). Use them for your reasoning, not in the card text.
- Mention a star (sinsal) in your reasoning only if it appears in sinsalByPillar. Wealth Vault only if "Jaegogwiin" appears there.
- Relations (clashes, harms, penalties, combinations): only pairs that exist in the natal relations, the year or cycle relations or monthlyWindows. Never invent a clash between two pillars.
- Useful God: start with yongsin.primary.elements; if climate.stillUrgent is true, present the climate element first and balance.usefulElements second.
- Never contradict the decade summary: a year flagged as caution is never a breakout year. Never write a grade label for any cycle or year ("Low", "Medium", "High", "rated", "scored", "grade"). A weaker stretch is described only in life words, e.g. "a time of consolidating".
- Never contradict or repeat the free facts the customer already saw. Stay consistent with the spine story and with every other section's verdict.
- Do not use these words more than twice in the whole report: fortress, citadel, conquer, sovereign, territory, armor, ledger, weapon, despise, echo chamber.
- Use the customer's first name only in card 1 of section 01 ("Hey <FirstName>,"), in the very last card of section 09 ("<FirstName>, remember that ...") and in the closing letter.`

const LETTER_RULES = `CLOSING LETTER (after section 09; 700-900 characters including spaces, three short paragraphs separated by a blank line, no signature, no sign-off)
Start with "<FirstName>," (first name only), then ONE fresh empathic sentence about this chart's main struggle, grounded in the chart (never a stock line); then 2-3 concrete things from the chart, in plain life language, showing why they are bound to do well (a nature metaphor or warm image beats jargon); then where to put their effort plus ONE gentle mention of a real blind spot, once; the FINAL sentence is a warm bright closing line, never advice or a warning. Do not contradict the cards. No Saju terms.

PERMISSIONS (exactly 3 sentences, each starting "You're allowed to", kind: say no to, rest from, ask for; never "walk away from" or "abandon"; each about a DIFFERENT chart item shown in plain life language; at most 90 characters each).`

const OUTPUT_FORMAT = `OUTPUT FORMAT (plain text only; no JSON, no markdown; follow it exactly because code cuts the text on these marks)
For each section you are asked to write, in order:
=== SECTION 04 ===
THEME: <ONE noun phrase of at most 8 words naming this section's theme for THIS person, no verb; invent one that fits this person, never reuse an example>
VERDICT: <one line, the verdict of this section>
FELT QUESTION: <one line, the second-person question the reader is silently asking>
EVIDENCE (internal): <the chart facts behind your reading, Saju words allowed, 2-5 lines>
ADVICE PLAN (internal): <the realistic tips and the blunt truth the closing cards will deliver, 2-3 lines>
[1] <card text on ONE line>
[2] <card text on ONE line>
... up to the exact number of cards required for that section.
Then the next section the same way. The part with section 09 ends with:
=== CLOSING LETTER ===
<the letter>
=== PERMISSIONS ===
1. You're allowed to ...
2. You're allowed to ...
3. You're allowed to ...
Write nothing before the first mark and nothing after the last. The card lines [1], [2], ... are the ONLY text the reader will see, so everything the reader needs must be inside them.`

// ---------------------------------------------------------------------------------------------
// 입력 모음
// ---------------------------------------------------------------------------------------------
import type { NatalProfile } from './natal-profile'
import type { FamilyChildhood } from './family-childhood'

export interface SectionInputs {
  displayName: string
  gender: string
  birthDate: string
  birthCountry: string
  birthYear?: number
  reportYear: number
  todayISO: string
  englishChart: any
  finalFacts: any
  romanceFacts: any
  decadeSummary: any
  monthlyWindows: any
  freeFacts: unknown
  freeInterpretation: string
  lookBacks: any
  careerLean: any
  guardBlock: string
  /** buildRequiredSentenceList(finalFacts, reportYear) 의 결과: [주제 문장, 연애 피크 문장, 커리어 문장, 재물 문장] */
  requiredSentences: string[]
  /** 섹션 1·2용 타고난 구조(풍경, 오행·십성 과다/결핍, 구조). 없으면 생략. */
  natalProfile?: NatalProfile
  /** 섹션 2용 가족·유년기 블록. */
  familyChildhood?: FamilyChildhood | null
}

const pick = (o: any, keys: string[]) => {
  const r: any = {}
  if (!o) return r
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) r[k] = o[k]
  return r
}
const compact = (x: unknown) => JSON.stringify(x ?? null)

/** 한 섹션이 AI에게 보내는 데이터 조각. 그 섹션에 필요한 것만 담는다. */
export function buildSectionSlice(n: number, inp: SectionInputs): any {
  const ff = inp.finalFacts ?? {}
  const rf = inp.romanceFacts
  const chart = inp.englishChart ?? {}
  const lc = ff.luckCycles
  const cycles = lc ? { previous: lc.previous, current: lc.current, next: lc.next, changesInYear: lc.changesInYear, note: lc.note } : null
  const mw = inp.monthlyWindows
  const cautionMonths: string[] = Array.isArray(mw?.months)
    ? mw.months.filter((m: any) => (m.relationsToYourChart ?? []).some((r: any) => r.polarity === 'bad')).map((m: any) => m.month)
    : []
  const supportive = mw
    ? {
        todayISO: mw.todayISO,
        supportiveMonthsFor: mw.supportiveMonthsFor,
        cautionMonths,
        note: mw.note + ' MONTH RULES: name a month only if it is in a supportiveMonthsFor list that matches what you say about it (love months for love, moneyOpportunities for money, makingAChange for change, steadyGroundedChoices for steady choices). A month in cautionMonths may be named only as a time to be careful. Never write a range of months ("April through June") and never name any other month. Write months as month names with the year ("April 2027"), never in the data format "2027-04".',
      }
    : null
  const lite = pick(ff, ['reportYear', 'dayMaster', 'strength', 'gyeokguk', 'yongsin', 'tenGodsByPosition', 'tenGodsByGod', 'sinsalByPillar'])
  switch (n) {
    case 1:
      return { ...lite, orb: ff.orb ?? null, natalProfile: inp.natalProfile ?? null, englishChart: chart }
    case 2: {
      const early = Array.isArray(lc?.all)
        ? lc.all.slice(0, 2).map((c: any) => ({ ganzi: c.ganzi, stemTenGodEn: c.stemTenGodEn, twelveStar: c.twelveStar, score: c.score }))
        : []
      return {
        ...pick(ff, ['dayMaster', 'strength', 'tenGodsByPosition', 'sinsalByPillar']),
        natalRelations: chart.natalRelations,
        natalPillars: chart.natalPillars,
        earlyLifeCycles: early,
        natalProfile: inp.natalProfile ? { tenGodBalance: inp.natalProfile.tenGodBalance, elementBalance: inp.natalProfile.elementBalance } : null,
        // Parents are given only as one home atmosphere: no separate father / mother traits reach the writer.
        familyChildhood: inp.familyChildhood
          ? { ...inp.familyChildhood, parents: { pattern: inp.familyChildhood.parents?.pattern ?? [], how: inp.familyChildhood.parents?.how } }
          : null,
        earlyLifeCyclesNote: 'The first two 10-year stretches of life, childhood to early adulthood. Years and ages are intentionally removed: write NO years and NO ages in this section.',
      }
    }
    case 3:
      return { ...lite, luckCycles: cycles, decadeSummary: inp.decadeSummary, monthly: supportive, natalRelations: chart.natalRelations }
    case 4:
      return {
        ...pick(ff, ['reportYear', 'dayMaster', 'strength', 'gyeokguk', 'yongsin', 'tenGodsByGod', 'sinsalByPillar', 'wealthWindow', 'careerShiftYear']),
        career: ff.career ?? null,
        careerLean: inp.careerLean,
        lookBacks: { career: inp.lookBacks?.career ?? null },
        luckCycles: cycles,
        decadeSummary: inp.decadeSummary,
      }
    case 5:
      return {
        ...pick(ff, ['reportYear', 'dayMaster', 'strength', 'gyeokguk', 'yongsin', 'tenGodsByGod', 'sinsalByPillar', 'wealthWindow']),
        careerLean: inp.careerLean,
        career: ff.career ? pick(ff.career, ['type', 'careerType', 'fields', 'howTheyWork', 'whereItWearsThemDown', 'wealthType', 'headline']) : null,
        luckCycles: cycles,
        decadeSummary: inp.decadeSummary,
        monthly: supportive,
      }
    case 6:
      return {
        ...pick(ff, ['reportYear', 'dayMaster', 'strength', 'tenGodsByPosition', 'sinsalByPillar', 'lovePeak']),
        romanceFacts: rf,
        lookBacks: { loves: inp.lookBacks?.loves ?? null },
        monthly: supportive,
        natalRelations: chart.natalRelations,
        luckCycles: cycles,
      }
    case 7:
      return {
        ...pick(ff, ['reportYear', 'dayMaster', 'strength', 'yongsin']),
        luckCycles: cycles,
        decadeSummary: inp.decadeSummary,
        yearLuck: rf?.yearLuck ?? null,
        monthly: supportive,
        orbName: ff.orb?.name ?? null,
      }
    case 8:
      return {
        ...pick(ff, ['reportYear', 'dayMaster', 'strength', 'yongsin', 'luckyItems']),
        orb: ff.orb ?? null,
        elementCountBasic: chart.elementCountBasic,
        elementBalanceWithHiddenStems: chart.elementBalanceWithHiddenStems,
        dominantElement: chart.dominantElement,
        birthCountry: inp.birthCountry,
      }
    case 9:
      return {
        ...pick(ff, ['reportYear', 'dayMaster', 'strength', 'yongsin', 'wealthWindow', 'careerShiftYear', 'sinsalByPillar', 'tenGodsByGod']),
        luckCycles: cycles,
        decadeSummary: inp.decadeSummary,
        lovePeakUpcoming: ff.lovePeak?.upcomingPeak ?? null,
        orbName: ff.orb?.name ?? null,
      }
    default:
      return {}
  }
}

/** 그 섹션 데이터 안에 나온 연도만 허용한다 (+ 보고서 연도). 섹션 02는 연도를 아예 허용하지 않는다. */
export function allowedYearsForSection(n: number, slice: unknown, reportYear: number): { allowed: Set<number>; noYears: boolean } {
  if (n === 2) return { allowed: new Set<number>(), noYears: true }
  const allowed = new Set<number>([reportYear])
  for (const m of compact(slice).matchAll(/\b(?:19|20)\d{2}\b/g)) allowed.add(Number(m[0]))
  return { allowed, noYears: false }
}

// ---------------------------------------------------------------------------------------------
// 월 검증: 카드가 말한 달이 monthlyWindows 근거와 맞는지 코드로 확인한다 (AI 호출 없음)
// ---------------------------------------------------------------------------------------------
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export interface MonthFacts {
  order: string[] // month names in the order of the 12-month window
  byName: Record<string, { year: number; friction: boolean; love: boolean; money: boolean; change: boolean; steady: boolean }>
  lists: { love: string[]; money: string[]; change: string[]; steady: string[]; caution: string[] }
}
export function buildMonthFacts(mw: any): MonthFacts | null {
  if (!mw || !Array.isArray(mw.months) || mw.months.length === 0) return null
  const sup = mw.supportiveMonthsFor ?? {}
  const has = (k: string, ym: string) => Array.isArray(sup[k]) && sup[k].includes(ym)
  const order: string[] = []
  const byName: MonthFacts['byName'] = {}
  for (const m of mw.months) {
    const ym = String(m.month ?? '')
    const mm = Number(ym.slice(5, 7))
    if (!(mm >= 1 && mm <= 12)) continue
    const name = MONTH_NAMES[mm - 1]
    order.push(name)
    byName[name] = {
      year: Number(ym.slice(0, 4)),
      friction: (m.relationsToYourChart ?? []).some((r: any) => r.polarity === 'bad'),
      love: has('meetingOrDeepeningLove', ym),
      money: has('moneyOpportunities', ym),
      change: has('makingAChange', ym),
      steady: has('steadyGroundedChoices', ym),
    }
  }
  const nm = (k: string) => (Array.isArray(sup[k]) ? sup[k] : []).map((ym: string) => MONTH_NAMES[Number(String(ym).slice(5, 7)) - 1]).filter(Boolean)
  return {
    order,
    byName,
    lists: { love: nm('meetingOrDeepeningLove'), money: nm('moneyOpportunities'), change: nm('makingAChange'), steady: nm('steadyGroundedChoices'), caution: order.filter((n) => byName[n].friction) },
  }
}
export function monthGuidance(mf: MonthFacts): string {
  const f = (a: string[]) => (a.length ? a.join(', ') : 'none (name no month for this)')
  return `Months you may name: for love ${f(mf.lists.love)}; for money ${f(mf.lists.money)}; for a change or new start ${f(mf.lists.change)}; for steady or grounded choices ${f(mf.lists.steady)}. Months to be careful in (name only as a caution): ${f(mf.lists.caution)}.`
}

const MONTH_RE = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b(?:,?\s+((?:19|20)\d{2}))?/g
const MAY_CONTEXT = /\b(?:in|of|through|to|and|from|during|late|early|mid|by|until|between|around|every|each|next|last|this|or|than)\s+$/i
const BETWEEN_RE = /\bbetween\s+(January|February|March|April|May|June|July|August|September|October|November|December)\b(?:\s+(?:19|20)\d{2})?\s+and\s+(January|February|March|April|May|June|July|August|September|October|November|December)\b/gi
const RANGE_RE = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b(?:\s+(?:19|20)\d{2})?\s*(?:through|to|until|–|-)\s*(January|February|March|April|May|June|July|August|September|October|November|December)\b/g
const CAUTION_WORDS = /\b(careful|carefully|caution|cautious|friction|clash|slow down|slow things|avoid|pause|tension|tense|delay|hold off|not the time|go slowly|be wary)\b/i
const MONEY_WORDS = /\b(money|income|earn|earning|earnings|revenue|financial|profit|cash|wealth|salary|contract|contracts|commercial|deal|deals|sales)\b/i
const LOVE_WORDS = /\b(love|romance|romantic|partner|dating|date|relationship|relationships|couple|marriage|meet someone|meeting someone)\b/i
const CHANGE_WORDS = /\b(change|changes|change-friendly|switch|move|launch|start|begin|shift|new)\b/i
const STEADY_WORDS = /\b(steady|steadier|grounded|solid|stable|consolidate|consolidating|settle)\b/i
const NOW_WORDS = /\b(today|right now|currently|these days|this month|so far)\b/i

/** 카드 문장 안의 달 언급이 데이터와 어긋나는 곳을 문장으로 돌려준다. 문제가 없으면 빈 배열. */
export function findMonthProblems(text: string, mf: MonthFacts): string[] {
  const named = new Map<string, number | null>() // name -> explicit year or null
  for (const m of text.matchAll(MONTH_RE)) {
    const name = m[1]
    if (name === 'May' && !m[2] && !MAY_CONTEXT.test(text.slice(Math.max(0, (m.index ?? 0) - 14), m.index ?? 0))) continue
    named.set(name, m[2] ? Number(m[2]) : (named.get(name) ?? null))
  }
  const inRange: string[] = []
  for (const r of [...text.matchAll(RANGE_RE), ...text.matchAll(BETWEEN_RE)]) {
    const a = MONTH_NAMES.indexOf(r[1]), b = MONTH_NAMES.indexOf(r[2])
    inRange.push(`${r[1]} to ${r[2]}`)
    for (let i = a, guard = 0; guard < 12; i = (i + 1) % 12, guard++) {
      if (!named.has(MONTH_NAMES[i])) named.set(MONTH_NAMES[i], null)
      if (i === b) break
    }
  }
  if (named.size === 0) return []
  const issues: string[] = []
  const caution = CAUTION_WORDS.test(text)
  // A range is only fine when it warns about months that are ALL friction months.
  if (inRange.length && !(caution && [...named.keys()].every((n) => mf.byName[n]?.friction))) issues.push(`a range of months (${inRange.join('; ')}) is not allowed`)
  const now = NOW_WORDS.test(text)
  const money = MONEY_WORDS.test(text), love = LOVE_WORDS.test(text), change = CHANGE_WORDS.test(text), steady = STEADY_WORDS.test(text)
  for (const [name, year] of named) {
    const m = mf.byName[name]
    if (!m) { issues.push(`${name} is not in the 12 months of the data`); continue }
    if (year !== null && year !== m.year) { issues.push(`${name} ${year} is wrong (that ${name} is in ${m.year})`); continue }
    // The current month may be named as "today" even when it is a friction month.
    if (name === mf.order[0] && now) continue
    if (m.friction && !caution && !(change && m.change) && !(steady && m.steady)) { issues.push(`${name} is a friction month and is not written as a caution`); continue }
    if (!m.friction && !m.love && !m.money && !m.change && !m.steady) { issues.push(`${name} has no supportive signal in the data`); continue }
    if (caution) continue
    const topics: Array<[string, boolean]> = []
    if (money) topics.push(['money', m.money])
    if (love) topics.push(['love', m.love])
    if (change) topics.push(['change', m.change])
    if (steady) topics.push(['steady', m.steady])
    if (topics.length > 0 && !topics.some(([, ok]) => ok)) issues.push(`${name} is not a ${topics.map(([t]) => t).join(' or ')} month`)
  }
  return issues
}

// ---------------------------------------------------------------------------------------------
// 1단계: 뼈대 (섹션 간 모순 방지)
// ---------------------------------------------------------------------------------------------
export const SPINE_SYSTEM_PROMPT = `You are the head writer of a premium Saju (Four Pillars) report written in English for a reader who knows nothing about Saju. Before the section writers start, you write the SPINE: a short plan every writer will follow so the nine sections never contradict each other. The chart facts were computed by code and are correct: never recalculate, never invent chart items, years, ages or stars that are not in the facts. The reader never sees the spine.

Write plain text, about 3,500 characters in total, in exactly this layout:
STORY: one paragraph (at most 110 words) telling the single story of this chart: how this person is built, where it hurts, and how they succeed in their own way, said as a strength. Warm and truthful.
THREADS: three recurring images or everyday behaviours (in plain life language, no Saju terms) that sections may echo, one line each.
SECTION 01 VERDICT: one line.
SECTION 01 GIST: two sentences: what this section will tell the reader and the single sharpest everyday scene it will use.
... the same two lines for SECTION 02 to SECTION 09 (titles are given below).
FIXED FACTS: the facts every writer must keep identical, as short lines: the strength rule, the strongest money stretch with its years, the best-fitting work direction and the stronger money cluster, the love-peak years, the career opening years if given, the useful-element direction, the current 10-year season with its years.
NO REPEAT: for each of the nine sections, the one chart item or scene that ONLY that section may lead with, so no two sections open on the same thing.

Rules: stay consistent with the free facts the customer already saw (never repeat or contradict them). No Korean or Chinese characters. Section 02 never has years or ages. Use the strength rule and the Useful God order given in the facts. No promises, only tendencies. You may use Saju words here because the writers need them.`

export function buildSpineUserPrompt(inp: SectionInputs): string {
  const ff = inp.finalFacts ?? {}
  const lc = ff.luckCycles
  const overview = {
    ...pick(ff, ['reportYear', 'dayMaster', 'strength', 'gyeokguk', 'yongsin', 'tenGodsByGod', 'sinsalByPillar', 'wealthWindow', 'careerShiftYear', 'lovePeak', 'luckyItems']),
    orb: ff.orb ? pick(ff.orb, ['name', 'subtitle']) : null,
    luckCycles: lc ? { previous: lc.previous, current: lc.current, next: lc.next, changesInYear: lc.changesInYear } : null,
    careerLean: inp.careerLean,
    career: ff.career ?? null,
    natalRelations: inp.englishChart?.natalRelations,
    natalPillars: inp.englishChart?.natalPillars,
  }
  return `${inp.guardBlock ? inp.guardBlock + '\n\n' : ''}=== CUSTOMER ===
Name: ${inp.displayName}
Gender: ${inp.gender}
Birth date: ${inp.birthDate}
Birth country: ${inp.birthCountry}
Report year: ${inp.reportYear} (today is ${inp.todayISO})

=== CHART OVERVIEW (code-computed, authoritative) ===
${compact(overview)}

=== LOVE FACTS (summary) ===
${compact(inp.romanceFacts ? pick(inp.romanceFacts, ['spousePalace', 'spouseStarElement', 'palace', 'currentDaewoon', 'yearLuck']) : null)}

=== DECADE SUMMARY ===
${compact(inp.decadeSummary)}

=== FREE FACTS THE CUSTOMER ALREADY SAW (never repeat or contradict) ===
${compact(inp.freeFacts)}

=== FREE INTERPRETATION THE CUSTOMER ALREADY SAW (background, do not quote) ===
${(inp.freeInterpretation || '').slice(0, 2500)}

=== SECTION TITLES ===
${TAILS.map((t) => `${pad(t.n)}. ${t.title}`).join('\n')}

Write the spine now.`
}

// ---------------------------------------------------------------------------------------------
// 2단계: 섹션 작성
// ---------------------------------------------------------------------------------------------
export function buildWriterSystemPrompt(group: number): string {
  const isLast = group === SECTION_GROUPS.length - 1
  return `You write "99 Facts", the premium report of Sajume (Korean Four Pillars astrology for English readers). The customer already saw 3 free facts; the full report is 96 NEW cards plus a closing letter and 3 permission sentences. You write ONLY the sections named in YOUR PART. The SPINE and the SECTION DATA are your only sources: chart facts, names, positions, years, ages and scores come from the data exactly, and anything not in the data is never mentioned. Each section answers the questions the customer most wants answered, listed in CUSTOMER QUESTIONS (Korean originals; write your answer in English). Answer ALL of the questions of a section, not a chosen few, spread across its cards.

${STYLE_RULES}

${isLast ? LETTER_RULES + '\n\n' : ''}${OUTPUT_FORMAT}`
}

export function buildWriterUserPrompt(inp: SectionInputs, spineText: string, group: number, slices: Record<number, any>): string {
  const ns = SECTION_GROUPS[group]
  const isLast = group === SECTION_GROUPS.length - 1
  const firstName = inp.displayName.split(' ')[0]
  const age = inp.birthYear ? `about ${inp.reportYear - inp.birthYear} (international age; the report year minus the birth year)` : 'unknown'
  const required = (n: number): string => {
    const r = inp.requiredSentences
    if (n === 3 && r[0]) return `REQUIRED SENTENCE (the free page teases it, so it must appear in one card of this section; keep the wording close and fill the blank from the data, with ONE opportunity and ONE thing to watch):\n${r[0]}${r[4] ? '\n\nSECOND REQUIRED SENTENCE (the 10-year stretch changes next year, so this must also appear in one card of this section):\n' + r[4] : ''}`
    if (n === 6 && r[1]) return `REQUIRED SENTENCE (the free page teases it; put it in ONE card of this section; keep the years exactly; write the [bracketed] parts yourself; use the wording "the chance of a meaningful connection is highest", never "you will meet your spouse"):\n${r[1]}`
    if (n === 4 && r[2]) return `REQUIRED SENTENCE (the free page teases it; put it in one card of this section, keep the year exactly):\n${r[2]}`
    if (n === 5 && r[3]) return `REQUIRED SENTENCE (the free page teases it; put it in one card of this section, in your own natural words, with the years and score label):\n${r[3]}`
    return ''
  }
  const blocks = ns
    .map((n) => {
      const count = SECTION_CARD_COUNTS[n - 1]
      const tail = TAILS[n - 1]
      return `=== SECTION ${pad(n)}: ${tail.title} (EXACTLY ${count} cards) ===
CUSTOMER QUESTIONS (answer every one of them):
${SECTION_QUESTIONS[n]}

SECTION RULES:
${SECTION_RULES[n]}
${required(n) ? '\n' + required(n) + '\n' : ''}
SECTION DATA (the only source for names, years, ages and facts in this section):
${compact(slices[n])}`
    })
    .join('\n\n')

  return `${inp.guardBlock ? inp.guardBlock + '\n\n' : ''}=== CUSTOMER ===
Name: ${inp.displayName}
First name: ${firstName}
Gender: ${inp.gender}
Birth date: ${inp.birthDate}
Birth country: ${inp.birthCountry}
Age: ${age}
Report year: ${inp.reportYear} (today is ${inp.todayISO})

=== SPINE (the plan every writer follows; keep consistent with it and with FIXED FACTS) ===
${spineText}

=== FREE FACTS ALREADY SHOWN (never repeat or contradict) ===
${compact(inp.freeFacts)}

=== YOUR PART: sections ${ns.map(pad).join(', ')}${isLast ? ' + closing letter + permissions' : ''} ===
${ns.map((n) => `Section ${pad(n)}: exactly ${SECTION_CARD_COUNTS[n - 1]} cards.`).join(' ')} The other sections are written at the same time by other writers from the same spine, so never refer to them.

${blocks}

Write your part now in the OUTPUT FORMAT.`
}

// ---------------------------------------------------------------------------------------------
// 조립: 번호 붙은 문장 → 카드 JSON (AI 호출 없음)
// ---------------------------------------------------------------------------------------------
// The data lists months as "2027-04"; readers must see "April 2027".
const proseMonths = (t: string) => t.replace(/\b((?:19|20)\d{2})-(0[1-9]|1[0-2])\b/g, (_m, y: string, mm: string) => `${MONTH_NAMES[Number(mm) - 1]} ${y}`)
const cleanLine = (s: string) =>
  proseMonths(stripCjkDeep(s))
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()

export interface ParsedPart {
  sections: Array<{ n: number; theme: string; verdict: string; cards: string[] }>
  closingLetter: string
  permissions: string[]
}

export function parseWriterOutput(text: string, expectedSections: number[]): ParsedPart {
  const lines = text.replace(/\r/g, '').split('\n')
  const sections: ParsedPart['sections'] = []
  let closing: string[] = []
  const perms: string[] = []
  type Mode = 'none' | 'section' | 'letter' | 'perms'
  let mode: Mode = 'none'
  let cur: { n: number; theme: string; verdict: string; cards: string[] } | null = null
  let inCard = false
  for (const raw of lines) {
    const line = raw.trim()
    const head = line.match(/^===\s*SECTION\s+(\d{1,2})\s*===$/i)
    if (head) {
      cur = { n: Number(head[1]), theme: '', verdict: '', cards: [] }
      sections.push(cur)
      mode = 'section'
      inCard = false
      continue
    }
    if (/^===\s*CLOSING LETTER\s*===$/i.test(line)) { mode = 'letter'; inCard = false; continue }
    if (/^===\s*PERMISSIONS\s*===$/i.test(line)) { mode = 'perms'; inCard = false; continue }
    if (/^===/.test(line)) { mode = 'none'; inCard = false; continue }
    if (mode === 'section' && cur) {
      const card = line.match(/^\[(\d{1,2})\]\s*(.*)$/)
      if (card) { cur.cards.push(card[2]); inCard = true; continue }
      const theme = line.match(/^THEME:\s*(.*)$/i)
      if (theme) { cur.theme = theme[1]; inCard = false; continue }
      const verdict = line.match(/^VERDICT:\s*(.*)$/i)
      if (verdict) { cur.verdict = verdict[1]; inCard = false; continue }
      if (/^(FELT QUESTION|EVIDENCE|ADVICE PLAN)/i.test(line)) { inCard = false; continue }
      // A line that is only a bracket marker (e.g. "[5b-placeholder]") is a stray mark by the model, never card text.
      if (/^\[[^\]]*\]$/.test(line)) continue
      if (inCard && line) cur.cards[cur.cards.length - 1] += ' ' + line
      continue
    }
    if (mode === 'letter') { closing.push(raw); continue }
    if (mode === 'perms') {
      const p = line.replace(/^\d+[.)]\s*/, '')
      if (p) perms.push(p)
    }
  }
  void expectedSections
  return {
    sections: sections.map((s) => ({ ...s, theme: cleanLine(s.theme).replace(/^["'“‘]|["'”’]$/g, ''), verdict: cleanLine(s.verdict), cards: s.cards.map(cleanLine).filter(Boolean) })),
    closingLetter: closing.join('\n').split(/\n{2,}/).map((p) => cleanLine(p)).filter(Boolean).join('\n\n'),
    permissions: perms.map(cleanLine).filter(Boolean),
  }
}

/** 검증: 섹션 번호와 카드 수가 맞는지. 카드가 더 많으면 앞에서부터 필요한 만큼만 쓰고, 적으면 오류. */
export function validateParsedPart(part: ParsedPart, expected: number[], isLast: boolean): void {
  const got = part.sections.map((s) => s.n)
  if (got.length !== expected.length || got.some((n, i) => n !== expected[i])) {
    throw new Error(`sections ${got.join(',')} != ${expected.join(',')}`)
  }
  part.sections.forEach((s, i) => {
    const want = SECTION_CARD_COUNTS[expected[i] - 1]
    if (s.cards.length < want) throw new Error(`section ${pad(s.n)} has ${s.cards.length} cards, needs ${want}`)
    if (s.cards.length > want) s.cards = s.cards.slice(0, want)
    if (s.cards.some((c) => c.length < 40)) throw new Error(`section ${pad(s.n)} has an empty or tiny card`)
  })
  if (isLast) {
    if (part.closingLetter.length < 300) throw new Error('closing letter missing or too short')
    if (part.permissions.length < 3) throw new Error('permissions missing')
    part.permissions = part.permissions.slice(0, 3)
  }
}

export function assembleMainFacts(parts: ParsedPart[]) {
  const sections = parts.flatMap((p) => p.sections).sort((a, b) => a.n - b.n)
  return sections.map((s) => ({
    sectionNumber: pad(s.n),
    sectionTitle: TAILS[s.n - 1].title,
    theme: s.theme,
    cards: s.cards.map((content) => ({ content })),
  }))
}

// ---------------------------------------------------------------------------------------------
// AI 호출
// ---------------------------------------------------------------------------------------------
type Cfg = Record<string, unknown>
async function callModel(args: { system: string; prompt: string; maxOutputTokens: number; temperature: number; timeoutMs: number; configs: Cfg[]; validate?: (text: string) => void }) {
  let lastError: unknown
  const modelId = sectionsModel()
  for (const thinkingConfig of thinkingConfigsFor(modelId, args.configs)) {
    try {
      const result = await generateText({
        model: modelId,
        system: args.system,
        prompt: args.prompt,
        maxOutputTokens: outputBudgetFor(modelId, args.maxOutputTokens),
        temperature: args.temperature,
        providerOptions: thinkingOptionsFor(modelId, thinkingConfig as any),
        abortSignal: AbortSignal.timeout(args.timeoutMs),
      })
      const u: any = result.usage
      console.log('[v0] sections call usage', JSON.stringify({ model: modelId, finishReason: result.finishReason, inputTokens: u?.inputTokens, outputTokens: u?.outputTokens, reasoningTokens: u?.outputTokenDetails?.reasoningTokens ?? u?.reasoningTokens, chars: result.text?.length }))
      if (result.finishReason === 'length') throw new Error('output truncated (finishReason: length)')
      if (args.validate) args.validate(result.text)
      return result
    } catch (error) {
      lastError = error
      const message = error instanceof Error ? `${error.name} ${error.message}` : String(error)
      if (/timeout|abort/i.test(message)) throw error
      console.warn('[v0] sections call failed with config', JSON.stringify(thinkingConfig), message.slice(0, 240))
    }
  }
  throw lastError
}

export interface SectionsRun {
  text: string // route.ts 의 기존 파서가 읽는 JSON 문자열 { mainFacts, closingLetter, permissions }
  finishReason: 'stop'
  usage: { inputTokens: number; outputTokens: number }
  providerMetadata: undefined
  spine: string
  themes: Record<string, string>
  yearRules: Record<string, { allowed: Set<number>; noYears: boolean }>
  timings: Record<string, number>
}

export async function runSectionsPipeline(inp: SectionInputs): Promise<SectionsRun> {
  const timings: Record<string, number> = {}
  const slices: Record<number, any> = {}
  const yearRules: SectionsRun['yearRules'] = {}
  for (let n = 1; n <= 9; n++) {
    slices[n] = buildSectionSlice(n, inp)
    yearRules[pad(n)] = allowedYearsForSection(n, slices[n], inp.reportYear)
  }

  // 1) 뼈대
  const spineStart = Date.now()
  const spineResult = await callModel({
    system: SPINE_SYSTEM_PROMPT,
    prompt: buildSpineUserPrompt(inp),
    maxOutputTokens: 6000,
    temperature: 0.2,
    timeoutMs: 60_000,
    configs: [{ thinkingLevel: 'low' }, { thinkingBudget: 1024 }],
    validate: (t) => { if (t.trim().length < 800) throw new Error('spine too short') },
  })
  const spine = stripCjkDeep(spineResult.text.trim())
  timings.spine = Date.now() - spineStart

  // 2) 섹션 작성 3개 병렬
  const writers = SECTION_GROUPS.map(async (ns, group) => {
    const started = Date.now()
    const isLast = group === SECTION_GROUPS.length - 1
    const result = await callModel({
      system: buildWriterSystemPrompt(group),
      prompt: buildWriterUserPrompt(inp, spine, group, slices),
      maxOutputTokens: 16000,
      temperature: 0.3,
      timeoutMs: 150_000,
      configs: [{ thinkingLevel: 'low' }, { thinkingLevel: 'medium' }, { thinkingBudget: 2048 }],
      validate: (t) => validateParsedPart(parseWriterOutput(t, ns), ns, isLast),
    })
    const part = parseWriterOutput(result.text, ns)
    validateParsedPart(part, ns, isLast)
    timings[`writer${group + 1}`] = Date.now() - started
    return { part, usage: result.usage }
  })
  const done = await Promise.all(writers)

  const parts = done.map((d) => d.part)
  const mainFacts = assembleMainFacts(parts)
  const last = parts[parts.length - 1]
  const themes: Record<string, string> = {}
  for (const s of mainFacts) themes[s.sectionNumber] = s.theme
  const sum = (key: 'inputTokens' | 'outputTokens') =>
    [spineResult.usage, ...done.map((d) => d.usage)].reduce((acc: number, u: any) => acc + ((u?.[key] as number) ?? 0), 0)

  return {
    text: JSON.stringify({ mainFacts, closingLetter: last.closingLetter, permissions: last.permissions }),
    finishReason: 'stop',
    usage: { inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens') },
    providerMetadata: undefined,
    spine,
    themes,
    yearRules,
    timings,
  }
}
