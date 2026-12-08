// Delivery window for the Ultimate bracelet: 5 to 9 business days (Mon-Fri) counted from today's date in Singapore.
const SG_OFFSET_MS = 8 * 60 * 60 * 1000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function addBusinessDays(start: Date, days: number): Date {
  const d = new Date(start.getTime())
  let left = days
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1)
    const wd = d.getUTCDay()
    if (wd !== 0 && wd !== 6) left--
  }
  return d
}

/** e.g. "Dec 12–16" or "Dec 28 – Jan 5". Uses UTC getters on a Singapore-shifted clock. */
export function shippingWindowLabel(nowMs: number = Date.now()): string {
  const sg = new Date(nowMs + SG_OFFSET_MS)
  const from = addBusinessDays(sg, 5)
  const to = addBusinessDays(sg, 9)
  const fm = MONTHS[from.getUTCMonth()]
  const tm = MONTHS[to.getUTCMonth()]
  return fm === tm
    ? `${fm} ${from.getUTCDate()}–${to.getUTCDate()}`
    : `${fm} ${from.getUTCDate()} – ${tm} ${to.getUTCDate()}`
}
