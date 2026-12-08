// The element the personalized bracelet is made for (the buyer's yongsin / lucky element), taken from the saju data
// that is calculated before checkout. Returns null when the data is missing or not one of the five elements.
const ELEMENTS = ['Wood', 'Fire', 'Earth', 'Metal', 'Water'] as const
export type LuckyElement = (typeof ELEMENTS)[number]

export function luckyElementOf(sajuData: unknown): LuckyElement | null {
  const data = sajuData as { yongsin?: unknown; luckyElement?: unknown } | null | undefined
  const raw = data?.yongsin ?? data?.luckyElement
  const text = typeof raw === 'string' ? raw : typeof (raw as { element?: unknown } | null)?.element === 'string' ? (raw as { element: string }).element : ''
  const key = text.trim().toLowerCase()
  return ELEMENTS.find((e) => e.toLowerCase() === key) ?? null
}
