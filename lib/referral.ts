import type { SupabaseClient } from '@supabase/supabase-js'
import { REFERRAL_OFF_CENTS } from '@/lib/payments/prices'

// Friend codes are given to 4-5 star reviewers (see /api/reviews). Server-only: uses the service-role client.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O/1/I

export function generateReferralCode(): string {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return 'SAJU-' + Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('')
}

export function normalizeReferralCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const code = raw.trim().toUpperCase()
  return /^[A-Z0-9-]{4,24}$/.test(code) ? code : null
}

export type ReferralCheck =
  | { ok: true; code: string; offCents: number }
  | { ok: false; reason: 'invalid' | 'own' }

// A code works for a friend's checkout, never for the reviewer's own report (same submission or same email).
export async function resolveReferral(
  admin: SupabaseClient,
  rawCode: unknown,
  buyerSubmissionId: string,
): Promise<ReferralCheck> {
  const code = normalizeReferralCode(rawCode)
  if (!code) return { ok: false, reason: 'invalid' }

  const { data: review } = await admin
    .from('report_reviews')
    .select('submission_id')
    .eq('referral_code', code)
    .maybeSingle()
  if (!review) return { ok: false, reason: 'invalid' }

  const ownerId = review.submission_id as string
  if (ownerId === buyerSubmissionId) return { ok: false, reason: 'own' }

  const { data: rows } = await admin.from('submissions').select('id, email').in('id', [ownerId, buyerSubmissionId])
  const email = (id: string) => String(rows?.find((r) => r.id === id)?.email ?? '').trim().toLowerCase()
  const buyerEmail = email(buyerSubmissionId)
  if (buyerEmail && buyerEmail === email(ownerId)) return { ok: false, reason: 'own' }

  return { ok: true, code, offCents: REFERRAL_OFF_CENTS }
}
