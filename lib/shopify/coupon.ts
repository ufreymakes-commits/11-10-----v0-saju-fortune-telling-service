import { randomInt } from 'crypto'

// Server-only. Creates single-use, 100%-off bracelet coupons in the owner's Shopify store.
// Needs env: SHOPIFY_SHOP (e.g. mystore.myshopify.com), SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET.
// Optional: SHOPIFY_BRACELET_PRODUCT_ID (gid://shopify/Product/123) to limit the coupon to the bracelet, SHOPIFY_API_VERSION.
const API_VERSION = process.env.SHOPIFY_API_VERSION || '2025-10'

function shopDomain(): string | null {
  const raw = (process.env.SHOPIFY_SHOP || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  if (!raw) return null
  return raw.includes('.') ? raw : `${raw}.myshopify.com`
}

export function isShopifyConfigured(): boolean {
  return Boolean(shopDomain() && process.env.SHOPIFY_CLIENT_ID && process.env.SHOPIFY_CLIENT_SECRET)
}

let cached: { token: string; expiresAt: number } | null = null

// Client-credentials grant: tokens last 24h, so one is reused until shortly before it expires.
async function getAdminToken(shop: string): Promise<string> {
  if (cached && cached.expiresAt - 5 * 60_000 > Date.now()) return cached.token
  // Shopify documents this call as a form post (application/x-www-form-urlencoded), not JSON.
  const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: (process.env.SHOPIFY_CLIENT_ID || '').trim(),
      client_secret: (process.env.SHOPIFY_CLIENT_SECRET || '').trim().replace(/^["']|["']$/g, ''),
    }),
    signal: AbortSignal.timeout(15_000),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data?.access_token) {
    const why = [data?.error, data?.error_description].filter(Boolean).map((x) => String(x).replace(/client_secret=\S+/g, '')).join(': ').slice(0, 160)
    throw new Error(`shopify token failed http ${res.status}${why ? ` ${why}` : ''}`)
  }
  cached = { token: data.access_token as string, expiresAt: Date.now() + (Number(data.expires_in) || 86_400) * 1000 }
  return cached.token
}

// No 0/O/1/I so a code read off a screen is hard to mistype.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function randomCouponCode(): string {
  let s = ''
  for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)]
  return `SAJUME-${s}`
}

export interface CreatedCoupon {
  code: string
  discountId: string
  expiresAt: string
}

export async function createBraceletCoupon(label: string): Promise<CreatedCoupon> {
  const shop = shopDomain()
  if (!shop || !isShopifyConfigured()) throw new Error('shopify not configured')
  const token = await getAdminToken(shop)

  const code = randomCouponCode()
  const startsAt = new Date(Date.now() - 60 * 60_000).toISOString() // started an hour ago so it works immediately
  const endsAt = new Date(Date.now() + 365 * 24 * 3600_000).toISOString() // valid 1 year
  const productId = process.env.SHOPIFY_BRACELET_PRODUCT_ID
  const items = productId ? { products: { productsToAdd: [productId] } } : { all: true }

  const query = `mutation C($d: DiscountCodeBasicInput!) {
    discountCodeBasicCreate(basicCodeDiscount: $d) {
      codeDiscountNode { id }
      userErrors { field message code }
    }
  }`
  const variables = {
    d: {
      title: `Bracelet ${label}`,
      code,
      startsAt,
      endsAt,
      usageLimit: 1,
      appliesOncePerCustomer: true,
      customerSelection: { all: true },
      customerGets: { value: { percentage: 1.0 }, items },
      combinesWith: { shippingDiscounts: true, productDiscounts: false, orderDiscounts: false },
    },
  }
  const res = await fetch(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(20_000),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || data?.errors) {
    throw new Error(`shopify graphql failed http ${res.status} ${JSON.stringify(data?.errors ?? '').slice(0, 200)}`)
  }
  const out = data?.data?.discountCodeBasicCreate
  const errs = out?.userErrors
  if (Array.isArray(errs) && errs.length > 0) throw new Error(`shopify userErrors ${JSON.stringify(errs).slice(0, 200)}`)
  const discountId = out?.codeDiscountNode?.id
  if (!discountId) throw new Error('shopify returned no discount id')
  return { code, discountId, expiresAt: endsAt }
}

// Best effort: used when two requests raced and one coupon must be thrown away.
export async function deleteDiscount(discountId: string): Promise<void> {
  try {
    const shop = shopDomain()
    if (!shop) return
    const token = await getAdminToken(shop)
    await fetch(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({
        query: 'mutation D($id: ID!) { discountCodeDelete(id: $id) { deletedCodeDiscountId userErrors { message } } }',
        variables: { id: discountId },
      }),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    // leave it: it is single-use and unknown to anyone
  }
}
