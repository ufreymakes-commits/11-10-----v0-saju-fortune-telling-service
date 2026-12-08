export const PAID_MODEL = 'google/gemini-3.8-flash' // paid 99-facts report, its repairs, Gumiho
export const FREE_MODEL = 'google/gemini-3.5-flash-lite' // free 3-facts report (cheap)

/**
 * 새 섹션 파이프라인(PAID_PIPELINE=sections)과 그 보정 호출만 쓰는 모델. 환경변수 PAID_MODEL_OVERRIDE 로 바꾼다.
 * 예: anthropic/claude-sonnet-5-5 (AI Gateway 모델 문자열). 비어 있으면 기본 PAID_MODEL(Gemini).
 * 구구미호·연간 스냅샷 등 다른 기능은 이 값을 쓰지 않는다.
 */
export function sectionsModel(): string {
  return (process.env.PAID_MODEL_OVERRIDE ?? '').trim() || PAID_MODEL
}
/**
 * 구미호 답변(3문항·보너스 1문항·보정)과 2027 연간 스냅샷이 쓰는 모델. 환경변수 GUMIHO_MODEL_OVERRIDE 로 바꾼다.
 * 예: anthropic/claude-sonnet-5-5. 비어 있으면 PAID_MODEL(Gemini). 변수를 지우면 바로 원래대로 돌아간다.
 */
export function gumihoModel(): string {
  return (process.env.GUMIHO_MODEL_OVERRIDE ?? '').trim() || PAID_MODEL
}
/** Google(Gemini) 모델일 때만 thinkingConfig 를 보낸다. 다른 공급자는 옵션 없이 호출. */
export const isGoogleModel = (model: string) => model.startsWith('google/')
export function thinkingOptionsFor(model: string, thinkingConfig: Record<string, unknown>): any {
  if (isGoogleModel(model)) return { google: { thinkingConfig } }
  // Claude: 생각(thinking) 토큰이 maxOutputTokens 를 먹어 'length' 로 잘리는 것을 막기 위해 끈다.
  if (model.startsWith('anthropic/')) return { anthropic: { thinking: { type: 'disabled' } } }
  return undefined
}
/** Gemini 가 아닌 모델은 사고 토큰이 없으므로 출력 상한에 여유를 준다. */
export const outputBudgetFor = (model: string, base: number) => (isGoogleModel(model) ? base : Math.round(base * 2))
/** Gemini 가 아니면 thinking 설정 재시도 의미가 없으므로 한 번만 시도하도록 설정 목록을 줄인다. */
export function thinkingConfigsFor<T>(model: string, configs: T[]): T[] {
  return isGoogleModel(model) ? configs : configs.slice(0, 1)
}

export type Thinking = Record<string, unknown>

/** AI SDK providerOptions for a Google thinking config. */
export function googleThinking(thinkingConfig: Thinking): any {
  return { google: { thinkingConfig } }
}

function isAbortOrRateLimit(error: any): boolean {
  const name = String(error?.name ?? '')
  const message = String(error?.message ?? '').toLowerCase()
  const status = error?.statusCode ?? error?.status ?? error?.cause?.statusCode
  if (name === 'AbortError' || name === 'TimeoutError') return true
  if (status === 429 || status === 408 || status === 504) return true
  return (
    message.includes('abort') ||
    message.includes('timed out') ||
    message.includes('timeout') ||
    message.includes('rate limit') ||
    message.includes('too many requests') ||
    message.includes('quota')
  )
}

// Only parameter/config rejections should move on to the next thinking config.
function isThinkingConfigError(error: any): boolean {
  const message = String(error?.message ?? '').toLowerCase()
  const body = String(error?.responseBody ?? '').toLowerCase()
  const text = `${message} ${body}`
  const status = error?.statusCode ?? error?.status
  if (status === 400 || status === 422) return true
  return (
    text.includes('thinking') ||
    text.includes('invalid argument') ||
    text.includes('invalid_argument') ||
    text.includes('unsupported') ||
    text.includes('not supported') ||
    text.includes('unknown field') ||
    text.includes('invalid parameter') ||
    text.includes('invalid value')
  )
}

/**
 * Tries each thinking config in order. Moves on only for config/parameter errors,
 * never for timeout / abort / rate limit errors (those are rethrown immediately).
 */
export async function withThinkingFallback<T>(
  configs: Thinking[],
  run: (thinkingConfig: Thinking) => Promise<T>,
  modelId: string = 'unknown',
): Promise<T> {
  let lastError: unknown
  for (let i = 0; i < configs.length; i++) {
    const config = configs[i]
    try {
      const result = await run(config)
      console.log(`[v0] model ${modelId} thinking ${JSON.stringify(config)}`)
      return result
    } catch (error) {
      lastError = error
      if (isAbortOrRateLimit(error)) throw error
      const hasNext = i < configs.length - 1
      if (!hasNext || !isThinkingConfigError(error)) throw error
      console.warn(
        `[v0] model ${modelId} thinking ${JSON.stringify(config)} rejected, trying next:`,
        (error as any)?.message?.slice?.(0, 200),
      )
    }
  }
  throw lastError
}

export const THINK = {
  paidMedium: [{ thinkingLevel: 'medium' }, { thinkingBudget: 2048 }] as Thinking[],
  paidLow: [{ thinkingLevel: 'low' }, { thinkingBudget: 0 }] as Thinking[],
  freeLight: [
    { thinkingLevel: 'minimal' },
    { thinkingLevel: 'low' },
    { thinkingBudget: 0 },
  ] as Thinking[],
}
