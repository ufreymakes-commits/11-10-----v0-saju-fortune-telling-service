// Client-safe home of the product prices. lib/payments/paypal-orders.ts re-exports these,
// so there is still one source of truth. Client components import from here because
// paypal-orders.ts pulls in server-only code (next/headers) that cannot ship to the browser.
export const PRICE_USD = '19.99'
export const COMPAT_PRICE_USD = '19.99'
export const COMPAT_BUYER_PRICE_USD = '15.99'
export const GUMIHO_PRICE_USD = '9.99'
export const GUMIHO_ADDON_PRICE_USD = '7.99'

// 3-tier offer on the checkout page. Prices are always computed on the server from the tier name.
// Standard and Deluxe include the Gumiho 1:1 questions + 2027 Snapshot (payments.gumiho_addon = true).
export type OfferTier = 'basic' | 'standard' | 'deluxe'
export const OFFER_TIERS: Record<OfferTier, { price: string; strike: string; gumiho: boolean }> = {
  basic: { price: '19.99', strike: '39.99', gumiho: false },
  standard: { price: '27.98', strike: '59.99', gumiho: true },
  deluxe: { price: '59.99', strike: '100.00', gumiho: true },
}
export function isOfferTier(value: unknown): value is OfferTier {
  return value === 'basic' || value === 'standard' || value === 'deluxe'
}
// Deluxe (bracelet) stays hidden and refused on the live site until the coupon flow is tested and
// NEXT_PUBLIC_DELUXE_ENABLED is set to 'true'. Vercel preview deployments always have it on, so it can be tested there.
export const DELUXE_ENABLED =
  process.env.NEXT_PUBLIC_DELUXE_ENABLED === 'true' || process.env.NEXT_PUBLIC_VERCEL_ENV === 'preview'

// Friend code: a 4-5 star reviewer gets a personal code; a friend who enters it at checkout pays 30% less.
// The Ultimate tier is left out on purpose (it ships a physical bracelet, so 30% off would cut into the margin).
export const REFERRAL_PERCENT = 30
export const REFERRAL_TIERS: OfferTier[] = ['basic', 'standard']
export function referralApplies(tier: OfferTier): boolean {
  return REFERRAL_TIERS.includes(tier)
}
// One rounding rule for the server charge and the price shown to the buyer (whole cents, rounded to nearest).
export function applyPercentOffCents(cents: number, percent: number): number {
  return Math.round((cents * (100 - percent)) / 100)
}
export function discountedPriceUsd(price: string, percent: number): string {
  return (applyPercentOffCents(Math.round(Number(price) * 100), percent) / 100).toFixed(2)
}
