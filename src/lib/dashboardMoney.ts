// Repair 65 (Oren 2026-12-12) — the dashboard shows ONLY money INCLUDING VAT: what actually reaches the bank.
// *"אני לא מצליח להבין את הגרף הירוק — מה הכוונה צפוי עד סוף החודש? … כאשר יש חלונית 'צריך להכנס החודש' והסכומים בה אחרים."*
// ONE pair of numbers — "בפירעון עד סוף החודש" and "באיחור" — feeds BOTH the "צריך להיכנס החודש" card and the "יעד החודש"
// bar, so the two cards can never disagree (unit-tested in scripts/test-cashflow.mjs). Pure; integer agorot; the VAT rule is
// the engine's grossOf (per line, one rounding each — the same lines the cash-flow engine sums).
import { grossOf } from '@/lib/cashflow'

type Amounted = { amount: number }

/** Each item's amount (agorot before VAT) → incl. VAT, per line. */
export const grossItems = <T extends Amounted>(items: T[], vatBp: number): T[] =>
  items.map((i) => ({ ...i, amount: grossOf(i.amount, vatBp) }))

export type DueParts = {
  /** R_upcoming incl. VAT (billed, invoiced, today ≤ due ≤ month end) */
  upcoming: number
  upcomingCount: number
  /** R_late incl. VAT (isOverduePayment) */
  late: number
  lateCount: number
  total: number
}

/** "צריך להיכנס החודש" incl. VAT, from תמונת מצב rows 2 + 3 (the before-VAT lists). */
export function dueIncVat(pic: { row2: { items: Amounted[] }; row3: { items: Amounted[] } }, vatBp: number): DueParts {
  const sum = (xs: Amounted[]) => xs.reduce((s, i) => s + grossOf(i.amount, vatBp), 0)
  const upcoming = sum(pic.row2.items), late = sum(pic.row3.items)
  return { upcoming, upcomingCount: pic.row2.items.length, late, lateCount: pic.row3.items.length, total: upcoming + late }
}

export type TargetBar = {
  target: number
  collected: number
  upcoming: number
  late: number
  /** target − collected − בפירעון − באיחור (≤ 0 → "היעד מכוסה") */
  gap: number
  /** the grey part: max(0, gap) */
  missing: number
  covered: boolean
  /** the bar's 100% = max(target, collected + בפירעון + באיחור) */
  scale: number
}

/** "יעד החודש" — four parts: נכנס עד כה · בפירעון עד סוף החודש · באיחור · חסר, all incl. VAT. */
export function targetBar(t: { targetCashIn: number; collectedSoFar: number }, due: DueParts): TargetBar {
  const gap = t.targetCashIn - t.collectedSoFar - due.upcoming - due.late
  return {
    target: t.targetCashIn, collected: t.collectedSoFar, upcoming: due.upcoming, late: due.late,
    gap, missing: Math.max(0, gap), covered: gap <= 0,
    scale: Math.max(t.targetCashIn, t.collectedSoFar + due.upcoming + due.late),
  }
}

// ── Repair 66 (Oren 2026-12-12): each month of "צפי לשלושה החודשים הבאים" against its monthly target ──
export type MonthVsTarget = {
  /** the plan's required money IN for the month, incl. VAT (= /cashflow Block 3 "יעד הכנסה לפי התוכנית") */
  target: number
  /** the card's expected money incl. VAT (per line, the same grossOf as every dashboard number) */
  expected: number
  /** expected ÷ target, whole percent (null when the target is 0) */
  pct: number | null
  /** the bar fill 0–1, capped at 100% */
  fill: number
  /** target − expected (> 0 = חסר) */
  gap: number
  above: boolean
}
export function monthVsTarget(expected: number, target: number): MonthVsTarget {
  const gap = target - expected
  return {
    target, expected, gap, above: gap <= 0,
    pct: target > 0 ? Math.round((expected * 100) / target) : null,
    fill: target > 0 ? Math.max(0, Math.min(1, expected / target)) : expected > 0 ? 1 : 0,
  }
}

// ── Repair 67 (Oren 2026-12-12): "מה נכנס" and the month cards on the SAME basis as יעד החודש — incl. VAT ──
// "נגבה החודש" = "נכנס עד כה" of יעד החודש to the agora (the same paid events by payment_date, the same per-line grossOf).
export type InIncVat<T extends Amounted> = {
  /** נגבה החודש */
  P: number
  /** נגבה מתחילת השנה */
  ytd: number
  /** of T: what came in */
  C: number
  /** מה שהיה אמור להיכנס החודש (incl. arrears) */
  T: number
  pct: number | null
  paidMonth: T[]
  ytdItems: T[]
  tItems: T[]
}
export function inIncVat<T extends Amounted & { event?: { status?: string; payment_date?: string | null } }>(
  pic: { ym: string; row1: { paidMonth: T[]; ytdItems: T[]; tItems: T[] } }, vatBp: number,
): InIncVat<T> {
  const paidMonth = grossItems(pic.row1.paidMonth, vatBp), ytdItems = grossItems(pic.row1.ytdItems, vatBp), tItems = grossItems(pic.row1.tItems, vatBp)
  const sum = (xs: Amounted[]) => xs.reduce((s, i) => s + i.amount, 0)
  // C = the T items paid this month (collectionMonth's paidInT: status paid, payment_date in the month)
  const C = sum(tItems.filter((i) => i.event?.status === 'paid' && (i.event?.payment_date ?? '').slice(0, 7) === pic.ym))
  const T = sum(tItems)
  return { P: sum(paidMonth), ytd: sum(ytdItems), C, T, pct: T > 0 ? Math.round((C * 100) / T) : null, paidMonth, ytdItems, tItems }
}

export type MonthCardIncVat<T extends Amounted> = { key: string; label: string; total: number; billed: number; planned: number; items: T[] }
/** "צפי לשלושה החודשים הבאים" — each card incl. VAT, per line (amount, חויב, צפוי לחיוב and the drill on one basis). */
export function monthCardsIncVat<T extends Amounted>(
  pic: { row5: { months: { key: string; label: string; items: T[]; billedItems: T[]; plannedItems: T[] }[] } }, vatBp: number,
): MonthCardIncVat<T>[] {
  const sum = (xs: Amounted[]) => xs.reduce((s, i) => s + grossOf(i.amount, vatBp), 0)
  return pic.row5.months.map((m) => ({
    key: m.key, label: m.label, items: grossItems(m.items, vatBp),
    total: sum(m.items), billed: sum(m.billedItems), planned: sum(m.plannedItems),
  }))
}
