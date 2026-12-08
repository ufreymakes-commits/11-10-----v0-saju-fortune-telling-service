import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'

// Real, recent free-report requests for the "someone just got their report" toast on /start.
// Only a masked first name and a timestamp leave the server (never email, birth data or country).
export const revalidate = 60

const WINDOW_HOURS = 48
const MAX_ITEMS = 10

// Masks the middle of the first name: "Kayla" -> "K***a", "Kay" -> "K*y", "Jo" -> "J*".
function maskFirstName(fullName: string): string | null {
  const first = String(fullName ?? '').trim().split(/\s+/)[0] ?? ''
  const letters = first.replace(/[^A-Za-zÀ-ɏ]/g, '')
  if (letters.length < 2) return null
  if (letters.length === 2) return `${letters[0]}*`
  if (letters.length === 3) return `${letters[0]}*${letters[2]}`
  const keep = letters.length >= 6 ? 2 : 1
  const head = letters.slice(0, keep)
  const tail = letters.slice(-1)
  return `${head}${'*'.repeat(Math.min(3, letters.length - keep - 1))}${tail}`
}

const looksLikeTest = (name: string, email: string) =>
  /ufrey|sajume|test|sample/i.test(email ?? '') || /test|sample|asdf|qwer/i.test(name ?? '')

export async function GET() {
  try {
    const admin = createAdminClient()
    const since = new Date(Date.now() - WINDOW_HOURS * 3600_000).toISOString()
    const { data, error } = await admin
      .from('submissions')
      .select('name, email, created_at')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(60)
    if (error) throw error

    const seen = new Set<string>()
    const items: { name: string; at: string }[] = []
    for (const row of data ?? []) {
      if (looksLikeTest(row.name, row.email)) continue
      const masked = maskFirstName(row.name)
      if (!masked) continue
      const key = String(row.email ?? row.name).toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      items.push({ name: masked, at: row.created_at })
      if (items.length >= MAX_ITEMS) break
    }
    return NextResponse.json({ items }, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120' } })
  } catch (e) {
    console.error('[v0] recent-activity error:', e instanceof Error ? e.message : e)
    return NextResponse.json({ items: [] })
  }
}
