// Repair 62 — תזרים מזומנים: THE cash-flow forecast engine. Pure functions only (no Supabase, no Date-month math):
// every amount is integer agorot, every month is a Jerusalem 'YYYY-MM' string, every date a 'YYYY-MM-DD' string.
// The engine returns LINE ITEMS, never only totals — every cell of the page is the sum of the lines behind it.
//
// Rules (Oren 2026-12-09, CLAUDE.md "תזרים (Repair 62)"):
//  • Horizon: the current Jerusalem month + 11.
//  • Opening of month 1 = the latest bank-balance entry carried forward by the flows dated after it up to TODAY
//    (collections received, expenses, taxes, bonuses). No entry → 0 + "לא הוזנה יתרת בנק". Later months: previous closing.
//    The timeline is anchored at today: in the current month only flows dated AFTER today are still to come
//    (inflows are expected money, so every expected inflow of the current month counts).
//  • Inflows (incl. VAT = amount × (1 + VAT)):
//      (a) invoiced  — billed, has a חשבון עסקה number, unpaid; by due_date month (due ≥ today);
//      (b) overdue   — the same with due_date < today; into the current month when the toggle is on (always listed);
//      (c) planned   — isPlannedNotBilledBy (pending / to_bill with a planned billing date), approved, not fallen;
//                      expected payment = client terms applied to max(planned date, today); missing terms → the planned
//                      date itself, flagged. Remainders without an event (ungeneratedRemainderAgorot) have no date → listed
//                      apart ("ללא מועד"), never placed by a guess. Invoices without a due_date likewise.
//                      Repair 65: the remainder of an OPEN גיוס deal (isOpenRecruitment) is pipeline money ("על העץ") →
//                      `pipeline`, never summed anywhere. Existing billing events (e.g. a planned advance) are unchanged.
//  • Outflows: expense occurrences; bonus of work month W paid with the salary of W+1; VAT of month M on the tax day of
//    M+1 = VAT inside the money collected in M − input VAT of M's VAT-invoiced expenses (may be negative → refund);
//    מקדמות of month M on the tax day of M+1 = advance rate × collected-in-M before VAT.
//    "Collected in M": past months = actual payments (payment_date in M) × (1 + VAT); the current month = actual payments
//    so far + the inflows still expected this month; future months = the forecast inflows.
//  • Closing = opening + inflows − outflows; red when negative; low-balance warning when closing < next month's outflows.
//  • Repair 68 (Oren 12/12/2026, "יורד באשראי, לא מחשבון הבנק"): with `cards` given, an expense paid by card leaves the
//    BANK on that card's next settlement date after the purchase (day + cut-off measured from the imported card files).
//    A settlement already imported (charge date after today) enters as ONE line with its actual total, and every card
//    expense occurrence that is already inside it (same card + charge date, merchant pattern + amount ± tolerance) is
//    not counted again. Input VAT keeps the purchase date. Without `cards` the output is byte-identical to Repair 67.
//  • Repair 69.0: `settings.tax_card_ref` moves the computed VAT / מקדמות (amount > 0; a refund stays on the bank) to that
//    card's settlement date the same way; a tax line that falls on an imported settlement carrying a tax row is inside its
//    actual total (never twice). Without `tax_card_ref` the output is byte-identical to Repair 68.
import { calculateTaxInvoiceDate, isPlannedNotBilledBy, parsePaymentTermSpec } from '@/lib/billingEvents'
import { isFallenDeal, isOpenRecruitment, isTreeEvent, toAgorot, ungeneratedRemainderAgorot } from '@/lib/finance'
import { buildBonusLedger, normalizeLead, type BonusEvent } from '@/lib/bonus'
import { pendingHours, type HoursRow } from '@/lib/hoursForecast'
import type { BonusTier } from '@/lib/types'

// ── vocabulary ──────────────────────────────────────────────────────────────
export const CATEGORIES = ['business_fixed', 'payroll', 'taxes', 'subscriptions', 'job_boards', 'vehicle', 'private'] as const
export type CfCategory = (typeof CATEGORIES)[number]
export const CATEGORY_LABEL: Record<CfCategory, string> = {
  business_fixed: 'עסקי קבוע',
  payroll: 'שכר',
  taxes: 'מסים',
  subscriptions: 'מינויים ותוכנות',
  job_boards: 'לוחות דרושים',
  vehicle: 'רכב ונסיעות',
  private: 'פרטי',
}
export const FREQUENCIES = ['monthly', 'bimonthly', 'quarterly', 'annual', 'one_time', 'installments'] as const
export type CfFrequency = (typeof FREQUENCIES)[number]
export const FREQUENCY_LABEL: Record<CfFrequency, string> = {
  monthly: 'חודשי',
  bimonthly: 'דו-חודשי',
  quarterly: 'רבעוני',
  annual: 'שנתי',
  one_time: 'חד-פעמי',
  installments: 'תשלומים',
}
const STEP: Record<Exclude<CfFrequency, 'one_time' | 'installments'>, number> = { monthly: 1, bimonthly: 2, quarterly: 3, annual: 12 }

export const HE_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
export const cfMonthLabel = (ym: string) => `${HE_MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`

// ── input types ─────────────────────────────────────────────────────────────
export type CfExpense = {
  id: string
  name: string
  category: CfCategory
  amount_agorot: number | string
  includes_vat: boolean
  frequency: CfFrequency
  day_of_month: number
  start_month: string // YYYY-MM-01
  end_month: string | null
  installments_count: number | null
  review_note: string | null
  active: boolean
  /** Repair 63: optional group of a subscription ("ai", "telecom" …) — the "כפילות אפשרית" insight */
  tag?: string | null
  /** Repair 68: 'card' = charged on a card (`card_ref` = 'max:8425' …) and leaves the bank on the card's settlement date */
  payment_method?: 'bank' | 'card' | null
  card_ref?: string | null
  /** Repair 68: lower-case substring of the card row's description that identifies this expense */
  match_pattern?: string | null
}
export type CfSettings = {
  vat_rate_bp: number
  advance_tax_rate_bp: number
  tax_payment_day: number
  salary_payment_day: number
  include_overdue_in_current_month: boolean
  include_planned_not_invoiced: boolean
  /**
   * Repair 69.0 (Oren 12/12/2026, "רק שכירות יורדת מהחשבון ישירות"): the card the computed מע"מ + מקדמות מס הכנסה are
   * paid with ('cal:7002' …). With `cards` given they leave the bank on that card's settlement date. NULL/absent → bank.
   */
  tax_card_ref?: string | null
}
export const DEFAULT_SETTINGS: CfSettings = {
  vat_rate_bp: 1800, advance_tax_rate_bp: 1100, tax_payment_day: 15, salary_payment_day: 9,
  include_overdue_in_current_month: true, include_planned_not_invoiced: true,
}
export type CfBalance = { id: string; as_of: string; amount_agorot: number | string; note: string | null; created_at?: string | null }
export type CfEvent = {
  id: string
  transaction_id: string
  amount: number | string
  status: 'pending' | 'to_bill' | 'billed' | 'paid' | 'cancelled'
  description: string | null
  invoice_number: string | null
  invoice_date: string | null
  due_date: string | null
  billing_date: string | null
  payment_date: string | null
  /** Repair 63 (insights only): the Repair 36 send state */
  invoice_sent?: boolean | null
  invoice_send_date?: string | null
  /** Repair 76: advance vs placement event (isTreeEvent) */
  advance_applied?: number | string | null
  paperless_issue_status?: string | null
}
export type CfDeal = {
  id: string
  client_id: string | null
  client_name: string
  net_invoice_amount: number | string | null
  placement_status?: string | null
  needs_approval?: boolean | null
  approved_at?: string | null
  position_name?: string | null
  candidate_name?: string | null
  /** Repair 63 (average per placement only) */
  service_type?: string | null
  service_type_id?: string | null
  close_date?: string | null
  /** Repair 65: isOpenRecruitment (a placement is filled once a candidate or a start date exists) */
  work_start_date?: string | null
  /** Repair 76: candidate_number (dealHasCandidate) */
  custom_fields?: Record<string, unknown> | null
  /** Repair 66: an hours deal (kind 'time_period') covers its period → those hours are billed (hoursForecast.ts) */
  kind?: string | null
  period_start?: string | null
  period_end?: string | null
}
/** Repair 66: + hourly_rate (unbilled hours × the client's rate) */
export type CfClient = { id: string; name: string; payment_terms: string | null; hourly_rate?: number | string | null }
/** One employee's bonus for one WORK month (agorot); paid with the salary of the next month. */
export type CfBonus = { employee: string; month: string; amount: number; forecast: boolean }
/**
 * Repair 80: עידית's payslip of work month W for the employee of a salary row ("משכורת נועה") — its net paid replaces the
 * row's fixed amount on the salary day of W+1 (payYm); `final` (the employee left) ends the row after payYm. The payslip
 * already includes that month's bonus → the bonus line of `bonusEmployee` paid in payYm is dropped.
 */
export type CfPayslip = { expenseId: string; payYm: string; workMonth: string; net: number; final: boolean; bonusEmployee: string | null }

/** Repair 68: a card's settlement rule, measured from the imported files (financeMoney.cardSchedules). */
export type CfCardSchedule = { card: string; label: string; day: number; lagDays: number }
/** Repair 68: a settlement already imported (every row of that card + charge date, balance rows included). */
export type CfCardSettlement = {
  card: string
  label: string
  charge_date: string
  total: number
  rows: { description: string; amount: number }[]
}
export type CfCards = { schedules: CfCardSchedule[]; settlements: CfCardSettlement[] }
/** Line category of a known card settlement (an outflow group only — never an expense category in the DB). */
export const CARDS_CATEGORY = 'cards' as const
export const OUT_CATEGORIES = [...CATEGORIES, CARDS_CATEGORY] as const
export type CfOutCategory = (typeof OUT_CATEGORIES)[number]
export const OUT_CATEGORY_LABEL: Record<CfOutCategory, string> = { ...CATEGORY_LABEL, cards: 'חיובי אשראי (בפועל)' }

// ── output types ────────────────────────────────────────────────────────────
export type CfLineKind = 'invoiced' | 'overdue' | 'planned' | 'collected' | 'expense' | 'bonus' | 'vat' | 'advance' | 'target' | 'pipeline'
export type CfLine = {
  id: string
  kind: CfLineKind
  /** when the money moves */
  date: string
  /** agorot, signed in its own direction: an inflow > 0 is money in, an outflow > 0 is money out (a VAT refund is < 0) */
  amount: number
  /** before VAT (inflows only) */
  net?: number
  /** client / expense / employee */
  label: string
  desc?: string | null
  dealId?: string | null
  clientId?: string | null
  invoice?: string | null
  /** outflow group: an expense category (bonus → payroll, VAT / מקדמות → taxes); Repair 68: 'cards' = a known card settlement */
  category?: CfOutCategory
  /** the row an outflow line belongs to inside its category (expense id, 'bonus:<name>', 'vat', 'advance') */
  itemKey?: string
  flag?: string | null
  /** expense lines: the amount includes deductible input VAT */
  vatIncluded?: boolean
  /** the work month a tax / bonus line is computed from */
  forMonth?: string
  /** Repair 68: the outflow goes through a card ('max:8425' …) — it leaves the bank on the settlement date */
  card?: string | null
  /** Repair 68: card lines — the day of the purchase (the expense's own day) */
  boughtOn?: string | null
}
export type CfMonth = {
  key: string
  label: string
  opening: number
  invoiced: CfLine[]
  overdue: CfLine[]
  planned: CfLine[]
  inflow: number
  /** every outflow line of the month (expenses, bonuses, VAT, מקדמות) */
  out: CfLine[]
  outflow: number
  closing: number
  negative: boolean
  lowBalance: boolean
  /** Repair 63: hypothetical new revenue (only when CfInput.extraRevenue is given; counted in inflow and in the taxes) */
  target?: CfLine[]
}
/** Repair 77: one computed tax payment (מע"מ or מקדמות מס הכנסה of work month `forMonth`, paid on `payDate`). */
export type CfTaxRow = {
  kind: 'vat' | 'advance'
  /** the work month the income was collected in */
  forMonth: string
  /** the tax day of forMonth + 1 (before any card move) */
  payDate: string
  /** income collected in forMonth incl. VAT / before VAT (agorot) */
  collectedGross: number
  before: number
  /** vat_rate_bp / advance_tax_rate_bp */
  rateBp: number
  /** VAT: output VAT (18% of before) · advance: rate × before */
  gross: number
  /** VAT only: estimated input VAT of forMonth's "כולל מע"מ" expenses (0 for advance) */
  inputVat: number
  /** = the vat:/advance: line amount (gross − inputVat for VAT; may be < 0 = refund) */
  net: number
  /** 'גבייה בפועל' · 'גבייה בפועל עד היום + צפי לשאר החודש' · 'צפי גבייה' */
  source: string
  /** paid by card (settings.tax_card_ref) → the card + the day it leaves the bank; null = from the bank on payDate */
  card: string | null
  bankDate: string | null
  /** the actual payment is already inside an imported card settlement (its line is that settlement's total) */
  inSettlement: boolean
}
export type CfResult = {
  today: string
  months: CfMonth[]
  balance: CfBalance | null
  noBalance: boolean
  /** flows between the balance date (exclusive) and today (inclusive) — signed: + in, − out */
  carried: CfLine[]
  carriedNet: number
  /** every overdue invoice (listed even when the toggle keeps them out of the month) */
  overdueAll: CfLine[]
  /** money with no date: invoices without due_date, planned events without a planned date, deal remainders */
  unplaced: CfLine[]
  /**
   * Repair 65: "בתהליך גיוס — ייכנס רק באיוש": the remainder of every open גיוס deal (isOpenRecruitment), incl. VAT.
   * Information only — NEVER summed into an inflow, a month, the target, the taxes, "ללא מועד" or the insights.
   */
  pipeline: CfLine[]
  /**
   * Repair 77: the breakdown behind every computed tax line (vat:/advance:), one per work month in the window, BEFORE the
   * card move — also the ones already paid (date ≤ today) or inside an imported settlement. Information only: never summed
   * anywhere; the cash effect is the vat:/advance: lines in `months` / `carried`.
   */
  taxes: CfTaxRow[]
  /** item rows of each category: itemKey → label (ordered as first seen; expenses in table order) */
  items: { category: CfOutCategory; itemKey: string; label: string; reviewNote?: string | null; expenseId?: string }[]
}

// ── month / date helpers (string math only) ────────────────────────────────
export const monthIdx = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1
export const idxMonth = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
export const addMonths = (ym: string, n: number) => idxMonth(monthIdx(ym) + n)
export const daysInMonth = (ym: string) => {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7))
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28
  return [4, 6, 9, 11].includes(m) ? 30 : 31
}
/** The day-of-month of `ym`, clamped to its last day (a 31 in February is the 28th/29th). */
export const dateIn = (ym: string, day: number) => `${ym}-${String(Math.min(Math.max(1, day), daysInMonth(ym))).padStart(2, '0')}`

// ── money helpers ───────────────────────────────────────────────────────────
/** amount before VAT → amount charged incl. VAT (agorot, one rounding). */
export const grossOf = (netAgorot: number, vatBp: number) => Math.round((netAgorot * (10000 + vatBp)) / 10000)
/** VAT contained in an amount that includes VAT: round(amount × 18 / 118). */
export const vatInside = (grossAgorot: number, vatBp: number) => Math.round((grossAgorot * vatBp) / (10000 + vatBp))

// ── expenses ────────────────────────────────────────────────────────────────
export type Occurrence = { date: string; amount: number; n?: number; of?: number }

/** Every occurrence of an expense in the months [fromYm, toYm] (inclusive). Inactive → none. */
export function expandExpense(e: CfExpense, fromYm: string, toYm: string): Occurrence[] {
  if (!e.active) return []
  const total = Math.round(Number(e.amount_agorot) || 0)
  const start = e.start_month.slice(0, 7)
  const endIdx = e.end_month ? monthIdx(e.end_month.slice(0, 7)) : Infinity
  const lo = monthIdx(fromYm), hi = monthIdx(toYm)
  const out: Occurrence[] = []
  const push = (i: number, amount: number, n?: number, of?: number) => {
    if (i < lo || i > hi || i > endIdx) return
    out.push({ date: dateIn(idxMonth(i), e.day_of_month), amount, ...(n ? { n, of } : {}) })
  }
  const s = monthIdx(start)
  if (e.frequency === 'one_time') { push(s, total); return out }
  if (e.frequency === 'installments') {
    const count = Math.max(1, Number(e.installments_count) || 1)
    const each = Math.floor(total / count)
    for (let k = 0; k < count; k++) push(s + k, k === count - 1 ? total - each * (count - 1) : each, k + 1, count)
    return out
  }
  const step = STEP[e.frequency]
  const first = s >= lo ? s : s + Math.ceil((lo - s) / step) * step
  for (let i = first; i <= hi && i <= endIdx; i += step) push(i, total)
  return out
}

/** Monthly-equivalent of an expense (agorot): monthly as is, bimonthly ÷ 2, quarterly ÷ 3, annual ÷ 12, installments ÷ 1 per month while running, one-time 0. */
export function monthlyEquivalent(e: Pick<CfExpense, 'amount_agorot' | 'frequency' | 'installments_count'>): number {
  const a = Number(e.amount_agorot) || 0
  switch (e.frequency) {
    case 'monthly': return a
    case 'bimonthly': return Math.round(a / 2)
    case 'quarterly': return Math.round(a / 3)
    case 'annual': return Math.round(a / 12)
    case 'installments': return Math.round(a / Math.max(1, Number(e.installments_count) || 1))
    default: return 0
  }
}

/** An expense is "used" once one of its occurrences fell on or before today — it can then only be deactivated, never deleted. */
export function expenseUsed(e: CfExpense, today: string): boolean {
  const occ = expandExpense({ ...e, active: true }, e.start_month.slice(0, 7), today.slice(0, 7))
  return occ.some((o) => o.date <= today)
}

// ── bonus input (the /bonuses engine, unchanged) ───────────────────────────
/**
 * Bonus per employee per work month from bonus.ts (buildBonusLedger — the same engine as /bonuses).
 * Past work months = the actual bonus; the current and later months = the תחזית (forecast = actual + expected).
 */
export function bonusInputs(
  profiles: { full_name: string | null; bonus_model: { tiers?: BonusTier[] } | null }[],
  events: BonusEvent[],
  todayKey: string,
  fromYm: string,
  toYm: string,
): CfBonus[] {
  const out: CfBonus[] = []
  for (const p of profiles) {
    const tiers = p.bonus_model?.tiers ?? []
    if (!p.full_name || tiers.length === 0) continue
    const mine = events.filter((e) => normalizeLead(e.service_lead) === normalizeLead(p.full_name))
    const ledger = buildBonusLedger(mine, tiers, todayKey)
    for (let i = monthIdx(fromYm); i <= monthIdx(toYm); i++) {
      const ym = idxMonth(i)
      const m = ledger.get(ym)
      if (!m) continue
      const forecast = ym >= todayKey
      const amount = toAgorot(forecast ? m.forecastBonus : m.actualBonus)
      if (amount > 0) out.push({ employee: p.full_name, month: ym, amount, forecast })
    }
  }
  return out
}

// ── the engine ──────────────────────────────────────────────────────────────
export type CfInput = {
  today: string
  settings: CfSettings
  expenses: CfExpense[]
  balances: CfBalance[]
  events: CfEvent[]
  deals: CfDeal[]
  clients: CfClient[]
  bonuses: CfBonus[]
  includePrivate: boolean
  includeOverdue: boolean
  includePlanned: boolean
  horizon?: number
  /**
   * Repair 63: hypothetical NEW revenue before VAT per month ('YYYY-MM' → agorot). It enters as cash in that month at
   * amount × (1 + VAT) and drives VAT and מקדמות of M+1 exactly like real income; no bonus. Absent → Repair 62 output.
   */
  extraRevenue?: Record<string, number>
  /**
   * Repair 65: service_type_id → name (the deal's resolved service type, like isGiyus everywhere). Without it the deal's
   * own service_type text decides whether it is a גיוס deal.
   */
  serviceNames?: Record<string, string>
  /**
   * Repair 66: logged hours rows not linked to a deal (hours_log, billed_transaction_id IS NULL). The unbilled ones
   * (pendingHours: not covered by an hours deal of the client) are expected inflows of the month after the work month,
   * on the 5th, as "צפי" lines (kind planned, the "כולל צפי" toggle). Absent → the Repair 65 output, byte-identical.
   */
  hours?: HoursRow[]
  /**
   * Repair 68: card settlement rules + the settlements already imported. Absent → card-paid expenses stay on their own day
   * (the Repair 67 output, byte-identical).
   */
  cards?: CfCards
  /** Repair 80: payslip overrides of salary rows (payroll.ts salaryPayslips). Absent → the Repair 79 output, byte-identical. */
  payslips?: CfPayslip[]
}

/** Repair 65: the advance (מקדמה) state of a deal, from its own events (description contains "מקדמה"). */
export function advanceStatus(events: Pick<CfEvent, 'status' | 'description' | 'billing_date' | 'payment_date'>[]): string {
  const adv = events.filter((e) => e.status !== 'cancelled' && (e.description ?? '').includes('מקדמה'))
  if (adv.length === 0) return 'ללא מקדמה'
  const e = adv[0]
  if (e.status === 'paid') return `מקדמה שולמה${e.payment_date ? ' ' + dmy(e.payment_date) : ''}`
  if (e.status === 'billed') return 'מקדמה חויבה — טרם שולמה'
  return e.billing_date ? `מקדמה מתוכננת ${dmy(e.billing_date)}` : 'מקדמה טרם חויבה'
}

/** The latest bank-balance entry: by as_of, then by created_at. */
export function latestBalance(balances: CfBalance[]): CfBalance | null {
  let best: CfBalance | null = null
  for (const b of balances) {
    if (!best || b.as_of > best.as_of || (b.as_of === best.as_of && (b.created_at ?? '') > (best.created_at ?? ''))) best = b
  }
  return best
}

/**
 * Repair 67: THE expected PAYMENT date of a planned (not yet invoiced) charge — the engine's own rule, also used by the
 * dashboard's "צפי לשלושה החודשים הבאים" so both put a charge in the SAME month. Invoiced on max(planned date, today),
 * paid per the client's terms; no parsable terms → the invoicing date itself (`due` = null → the engine's flag).
 */
export function plannedPaymentDate(billingDate: string, paymentTerms: string | null, today: string): { date: string; due: string | null } {
  const invoiceOn = billingDate.slice(0, 10) > today ? billingDate.slice(0, 10) : today
  const spec = parsePaymentTermSpec(paymentTerms)
  const due = spec ? calculateTaxInvoiceDate(invoiceOn, spec) : null
  return { date: due ?? invoiceOn, due }
}

/** YYYY-MM-DD + n days. */
const plusDays = (iso: string, n: number) => {
  const d = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + n))
  return d.toISOString().slice(0, 10)
}
/** Repair 68: the first settlement date of a card on or after purchase + lagDays (a day past a month's end = its last day). */
export function nextSettlementDate(s: Pick<CfCardSchedule, 'day' | 'lagDays'>, purchase: string): string {
  const earliest = plusDays(purchase, Math.max(0, s.lagDays))
  let ym = earliest.slice(0, 7)
  for (let k = 0; k < 3; k++) {
    const d = dateIn(ym, s.day)
    if (d >= earliest) return d
    ym = addMonths(ym, 1)
  }
  return dateIn(ym, s.day)
}
/** Repair 69.0: a card row that is a VAT / income-tax payment (שע"מ / נציבות מס הכנסה descriptions). */
export const TAX_VAT_RE = /מע"?מ/
export const TAX_ADVANCE_RE = /מס הכנסה/
/** Repair 68: does a settlement row carry this expense occurrence? merchant pattern + amount within max(₪5, 30%). */
export const cardRowMatches = (row: { description: string; amount: number }, pattern: string, amount: number) =>
  row.description.toLowerCase().includes(pattern.toLowerCase()) && Math.abs(row.amount - amount) <= Math.max(500, Math.round(amount * 0.3))

export function buildCashflow(input: CfInput): CfResult {
  const { today, settings, deals, clients, bonuses } = input
  const horizon = input.horizon ?? 12
  const vat = settings.vat_rate_bp
  const ym0 = today.slice(0, 7)
  const keys = Array.from({ length: horizon }, (_, k) => addMonths(ym0, k))
  const lastYm = keys[keys.length - 1]
  const balance = latestBalance(input.balances)
  const anchor = balance && balance.as_of < today ? balance.as_of : null // flows in (anchor, today] are carried
  const anchorYm = anchor ? anchor.slice(0, 7) : ym0
  // First work month whose taxes / bonus can be PAID inside the window we look at (anchor month or the current month).
  const firstWorkYm = addMonths(anchorYm < ym0 ? anchorYm : ym0, -1)

  const dealById = new Map(deals.map((d) => [d.id, d]))
  const clientById = new Map(clients.map((c) => [c.id, c]))
  const approved = (d: CfDeal | undefined) => !!d && (!d.needs_approval || d.approved_at != null)
  const what = (d: CfDeal | undefined) => (d ? [d.position_name, d.candidate_name].filter(Boolean).join(' · ') : '')

  // ── inflows ──
  const invoicedAll: CfLine[] = [], overdueAll: CfLine[] = [], plannedAll: CfLine[] = [], unplaced: CfLine[] = [], pipeline: CfLine[] = []
  const serviceName = (d: CfDeal) => (d.service_type_id ? input.serviceNames?.[d.service_type_id] ?? null : null)
  // Repair 76 (D4): a not-invoiced placement event of a גיוס deal with no candidate is "על העץ" — it is not a receivable
  // nor a forecast; its amount stays in the deal's remainder ("בתהליך גיוס"). Dropped before anything is computed.
  const events = input.events.filter((e) => {
    const d = dealById.get(e.transaction_id)
    return !(d && isTreeEvent(e, d, serviceName(d)))
  })
  const evLine = (e: CfEvent, kind: CfLineKind, date: string, extra: Partial<CfLine> = {}): CfLine => {
    const d = dealById.get(e.transaction_id)
    const net = toAgorot(e.amount)
    return {
      id: `${kind}:${e.id}`, kind, date, amount: grossOf(net, vat), net,
      label: d?.client_name ?? 'לקוח לא ידוע', desc: [e.description, what(d)].filter(Boolean).join(' · ') || null,
      dealId: e.transaction_id, clientId: d?.client_id ?? null, invoice: e.invoice_number, ...extra,
    }
  }
  const eventsByDeal = new Map<string, CfEvent[]>()
  for (const e of events) {
    const l = eventsByDeal.get(e.transaction_id) ?? []; l.push(e); eventsByDeal.set(e.transaction_id, l)
    if (e.status === 'cancelled') continue
    const hasInvoice = !!(e.invoice_number ?? '').trim()
    if (e.status === 'billed' && hasInvoice) {
      const due = e.due_date?.slice(0, 10) ?? null
      if (!due) unplaced.push(evLine(e, 'invoiced', today, { flag: 'ללא תאריך תשלום צפוי' }))
      else if (due < today) overdueAll.push(evLine(e, 'overdue', due, { flag: 'באיחור' }))
      else invoicedAll.push(evLine(e, 'invoiced', due))
      continue
    }
    if (e.status === 'pending' || e.status === 'to_bill') {
      if (hasInvoice) continue // defensive: a number without status billed is not a forecast
      const d = dealById.get(e.transaction_id)
      if (!approved(d) || isFallenDeal(d)) continue
      if (!isPlannedNotBilledBy(e, '9999-12-31')) {
        unplaced.push(evLine(e, 'planned', today, { flag: 'ללא תאריך חיוב מתוכנן' }))
        continue
      }
      const terms = d?.client_id ? clientById.get(d.client_id)?.payment_terms ?? null : null
      const { date: payOn, due } = plannedPaymentDate(e.billing_date!, terms, today)
      plannedAll.push(evLine(e, 'planned', payOn, {
        flag: due ? null : 'ללא תנאי תשלום — שובץ בחודש החיוב המתוכנן',
        desc: [e.description, what(d), `חיוב מתוכנן ${dmy(e.billing_date!)}`].filter(Boolean).join(' · '),
      }))
    }
  }
  // Repair 66 (Oren 2026-12-12): unbilled hours of work month M come in at the start of M+1 (before VAT → × (1 + VAT))
  if (input.hours) {
    for (const h of pendingHours(input.hours, clients, deals, (d) => serviceName(d as CfDeal), today)) {
      plannedAll.push({
        id: h.id, kind: 'planned', date: h.date, amount: grossOf(h.net, vat), net: h.net, label: h.client,
        desc: `${h.desc} · ${h.hours} שעות × ₪${h.rate}`, dealId: null, clientId: h.clientId, invoice: null, flag: 'שעות שלא חויבו',
      })
    }
  }
  for (const d of deals) {
    if (!approved(d)) continue
    const rem = ungeneratedRemainderAgorot(d, eventsByDeal.get(d.id) ?? [])
    if (rem <= 0) continue
    if (isOpenRecruitment(d, serviceName(d), eventsByDeal.get(d.id) ?? [])) {
      // Repair 65 (Oren 2026-12-12): "על העץ" — comes in only when the placement is filled; listed apart, never summed
      pipeline.push({
        id: `pipe:${d.id}`, kind: 'pipeline', date: today, amount: grossOf(rem, vat), net: rem, label: d.client_name,
        desc: what(d) || null, dealId: d.id, clientId: d.client_id, flag: advanceStatus(eventsByDeal.get(d.id) ?? []),
      })
      continue
    }
    unplaced.push({
      id: `rem:${d.id}`, kind: 'planned', date: today, amount: grossOf(rem, vat), net: rem, label: d.client_name,
      desc: ['יתרה שטרם נוצר לה חיוב', what(d)].filter(Boolean).join(' · '), dealId: d.id, clientId: d.client_id,
      flag: 'ללא מועד חיוב — לא שובץ',
    })
  }

  const inMonth = (l: CfLine, ym: string) => l.date.slice(0, 7) === ym
  const monthInflows = (ym: string) => {
    const isFirst = ym === ym0
    const invoiced = invoicedAll.filter((l) => inMonth(l, ym))
    const overdue = isFirst && input.includeOverdue ? overdueAll.map((l) => ({ ...l, date: today })) : []
    const planned = input.includePlanned ? plannedAll.filter((l) => inMonth(l, ym)) : []
    return { invoiced, overdue, planned }
  }
  // Repair 63: hypothetical new revenue (the required-revenue plan) — one line per month, dated the last day of the month
  const extra = input.extraRevenue
  const targetOf = (ym: string): CfLine[] => {
    const net = extra ? Math.round(Number(extra[ym]) || 0) : 0
    if (!extra || net <= 0) return []
    return [{
      id: `target:${ym}`, kind: 'target', date: dateIn(ym, 31), amount: grossOf(net, vat), net, label: 'הכנסה חדשה נדרשת',
      desc: 'יעד הכנסות (היפותטי) · לא כולל בונוס על הכנסה חדשה', flag: 'יעד',
    }]
  }

  // ── actual collections (gross) ──
  const collected: CfLine[] = events
    .filter((e) => e.status === 'paid' && !!e.payment_date)
    .map((e) => evLine(e, 'collected', e.payment_date!.slice(0, 10), { flag: null }))

  // ── expenses ──
  const exps = input.expenses.filter((e) => e.active && (input.includePrivate || e.category !== 'private'))
  const slips = input.payslips ?? []
  const items: CfResult['items'] = []
  const expLines: CfLine[] = []
  const occFrom = addMonths(firstWorkYm, 0)
  for (const e of exps) {
    // Repair 63: a scenario split keeps the expense id on both parts → one item row (ids are unique in real data)
    if (!items.some((i) => i.itemKey === e.id)) items.push({ category: e.category, itemKey: e.id, label: e.name, reviewNote: e.review_note, expenseId: e.id })
    const mySlips = slips.filter((x) => x.expenseId === e.id)
    const endYm = mySlips.filter((x) => x.final).map((x) => x.payYm).sort()[0] ?? null
    for (const o of expandExpense(e, occFrom, lastYm)) {
      const ym = o.date.slice(0, 7)
      if (endYm && ym > endYm) continue // Repair 80: the employee's last payslip closes the row
      const slip = mySlips.find((x) => x.payYm === ym)
      expLines.push({
        id: `exp:${e.id}:${o.date}`, kind: 'expense', date: o.date, amount: slip ? slip.net : o.amount, label: e.name,
        desc: [CATEGORY_LABEL[e.category], FREQUENCY_LABEL[e.frequency], o.n ? `תשלום ${o.n} מתוך ${o.of}` : null,
          e.includes_vat ? 'כולל מע"מ' : null,
          slip ? `לפי תלוש ${slip.workMonth.slice(5, 7)}/${slip.workMonth.slice(0, 4)}: ${fmtAg(slip.net)} נטו לתשלום (במקום ${fmtAg(o.amount)})` : null].filter(Boolean).join(' · '),
        category: e.category, itemKey: e.id, flag: slip ? 'לפי תלוש' : e.review_note ? 'לבדיקה' : null,
        vatIncluded: e.includes_vat,
      })
    }
  }
  // input VAT follows the PURCHASE date (Repair 68 moves only the bank date of card lines) → computed before the move
  const vatLines = expLines.slice()
  const inputVatOf = (ym: string) => vatLines.filter((l) => inMonth(l, ym) && l.vatIncluded).reduce((s, l) => s + vatInside(l.amount, vat), 0)

  // ── Repair 68: card-paid expenses leave the bank on the card's settlement date; known settlements = actual totals ──
  const sched = new Map((input.cards?.schedules ?? []).map((c) => [c.card, c]))
  const knownAt = new Map((input.cards?.settlements ?? []).filter((st) => st.charge_date > today && st.charge_date.slice(0, 7) <= lastYm)
    .map((st) => [`${st.card}|${st.charge_date}`, { st, used: new Set<number>() }]))
  if (input.cards) {
    const byId = new Map(exps.map((e) => [e.id, e]))
    const moved: CfLine[] = []
    for (const l of expLines) {
      const e = byId.get(l.itemKey ?? '')
      const sc = e && e.payment_method === 'card' && e.card_ref ? sched.get(e.card_ref) : undefined
      if (!e || !sc) { moved.push(l); continue }
      const bankDate = nextSettlementDate(sc, l.date)
      const k = knownAt.get(`${sc.card}|${bankDate}`)
      if (k && e.match_pattern) {
        const idx = k.st.rows.findIndex((r, i) => !k.used.has(i) && cardRowMatches(r, e.match_pattern!, l.amount))
        if (idx >= 0) { k.used.add(idx); continue } // already inside the imported settlement total — never both
      }
      // Repair 69.0: a card without a merchant pattern is a guess ("כרטיס משוער") — the imported settlement is the
      // complete truth for that card + date, so an occurrence that falls on it is never added on top of its total
      if (k && !e.match_pattern) continue
      if (bankDate.slice(0, 7) > lastYm) continue
      moved.push({ ...l, id: `${l.id}:card`, date: bankDate, card: sc.card, boughtOn: l.date,
        desc: [l.desc, `באשראי ${sc.label} · נרכש ${dmy(l.date)} · יורד מהבנק ${dmy(bankDate)}`].filter(Boolean).join(' · ') })
    }
    for (const { st } of knownAt.values()) {
      const key = `card:${st.card}`
      if (!items.some((i) => i.itemKey === key)) items.push({ category: CARDS_CATEGORY, itemKey: key, label: `חיוב ${st.label}` })
      moved.push({
        id: `cardsettle:${st.card}:${st.charge_date}`, kind: 'expense', date: st.charge_date, amount: st.total,
        label: `חיוב ${st.label} ${dmy(st.charge_date).slice(0, 5)}`,
        desc: `החיוב שנקלט מקובץ הכרטיס · ${st.rows.length} עסקאות`, category: CARDS_CATEGORY, itemKey: key, card: st.card,
      })
    }
    expLines.length = 0
    expLines.push(...moved)
  }

  // ── bonus payments (work month W → salary day of W+1) ──
  const bonusLines: CfLine[] = []
  const bonusNames = new Set<string>()
  for (const b of bonuses) {
    const payYm = addMonths(b.month, 1)
    if (slips.some((x) => x.bonusEmployee === b.employee && x.payYm === payYm)) continue // Repair 80: inside the payslip's net
    if (monthIdx(payYm) < monthIdx(firstWorkYm) || monthIdx(payYm) > monthIdx(lastYm)) continue
    bonusNames.add(b.employee)
    bonusLines.push({
      id: `bonus:${b.employee}:${b.month}`, kind: 'bonus', date: dateIn(payYm, settings.salary_payment_day), amount: b.amount,
      label: `בונוס ${b.employee}`, desc: `בונוס ${cfMonthLabel(b.month)}${b.forecast ? ' · תחזית' : ' · בפועל'}`,
      category: 'payroll', itemKey: `bonus:${b.employee}`, forMonth: b.month, flag: b.forecast ? 'תחזית' : null,
    })
  }
  for (const n of bonusNames) items.push({ category: 'payroll', itemKey: `bonus:${n}`, label: `בונוס ${n}` })

  // ── taxes: work month W → paid on the tax day of W+1 ──
  const collectedIn = (ym: string): { gross: number; lines: number } => {
    let gross = 0, n = 0
    if (ym <= ym0) for (const l of collected) if (inMonth(l, ym)) { gross += l.amount; n++ }
    if (ym >= ym0) {
      const f = monthInflows(ym)
      for (const l of [...f.invoiced, ...f.overdue, ...f.planned, ...targetOf(ym)]) { gross += l.amount; n++ }
    }
    return { gross, lines: n }
  }
  const taxLines: CfLine[] = []
  const taxRows: CfTaxRow[] = []
  for (let i = monthIdx(firstWorkYm); i <= monthIdx(addMonths(lastYm, -1)); i++) {
    const w = idxMonth(i)
    const payDate = dateIn(addMonths(w, 1), settings.tax_payment_day)
    const { gross } = collectedIn(w)
    const outVat = vatInside(gross, vat)
    const inVat = inputVatOf(w)
    const vatDue = outVat - inVat
    const before = gross - outVat
    const adv = Math.round((before * settings.advance_tax_rate_bp) / 10000)
    const src = w < ym0 ? 'גבייה בפועל' : w === ym0 ? 'גבייה בפועל עד היום + צפי לשאר החודש' : 'צפי גבייה'
    const row0 = { forMonth: w, payDate, collectedGross: gross, before, source: src, card: null, bankDate: null, inSettlement: false }
    taxRows.push({ ...row0, kind: 'vat', rateBp: vat, gross: outVat, inputVat: inVat, net: vatDue },
      { ...row0, kind: 'advance', rateBp: settings.advance_tax_rate_bp, gross: adv, inputVat: 0, net: adv })
    taxLines.push({
      id: `vat:${w}`, kind: 'vat', date: payDate, amount: vatDue, label: vatDue < 0 ? 'החזר מע"מ' : 'מע"מ',
      desc: `מע"מ ${cfMonthLabel(w)}: עסקאות ${fmtAg(outVat)} − תשומות ${fmtAg(inVat)} (${src})`,
      category: 'taxes', itemKey: 'vat', forMonth: w, flag: vatDue < 0 ? 'החזר' : null,
    })
    taxLines.push({
      id: `advance:${w}`, kind: 'advance', date: payDate, amount: adv, label: 'מקדמות מס הכנסה',
      desc: `מקדמות ${cfMonthLabel(w)}: ${settings.advance_tax_rate_bp / 100}% × ${fmtAg(before)} מחזור לפני מע"מ (${src})`,
      category: 'taxes', itemKey: 'advance', forMonth: w,
    })
  }
  items.push({ category: 'taxes', itemKey: 'vat', label: 'מע"מ' }, { category: 'taxes', itemKey: 'advance', label: 'מקדמות מס הכנסה' })
  // ── Repair 69.0: VAT / מקדמות paid by card → leave the bank on the card's settlement date ──
  const taxSc = input.cards && settings.tax_card_ref ? sched.get(settings.tax_card_ref) : undefined
  if (taxSc) {
    const moved: CfLine[] = []
    const rowOf = (l: CfLine) => taxRows.find((r) => r.kind === l.kind && r.forMonth === l.forMonth)
    for (const l of taxLines) {
      if (l.amount <= 0) { moved.push(l); continue }
      const bankDate = nextSettlementDate(taxSc, l.date)
      const tr = rowOf(l)
      if (tr) { tr.card = taxSc.card; tr.bankDate = bankDate }
      const k = knownAt.get(`${taxSc.card}|${bankDate}`)
      if (k) {
        const re = l.kind === 'vat' ? TAX_VAT_RE : TAX_ADVANCE_RE
        const idx = k.st.rows.findIndex((r, i) => !k.used.has(i) && re.test(r.description))
        if (idx >= 0) { k.used.add(idx); if (tr) tr.inSettlement = true; continue } // the actual payment is inside the imported settlement total
      }
      if (bankDate.slice(0, 7) > lastYm) continue
      moved.push({ ...l, id: `${l.id}:card`, date: bankDate, card: taxSc.card, boughtOn: l.date,
        desc: [l.desc, `באשראי ${taxSc.label} · משולם ${dmy(l.date)} · יורד מהבנק ${dmy(bankDate)}`].filter(Boolean).join(' · ') })
    }
    taxLines.length = 0
    taxLines.push(...moved)
  }

  const allOut = [...expLines, ...bonusLines, ...taxLines]

  // ── carry forward: (anchor, today] ──
  const carried: CfLine[] = []
  if (anchor) {
    for (const l of collected) if (l.date > anchor && l.date <= today) carried.push(l)
    for (const l of allOut) if (l.date > anchor && l.date <= today) carried.push({ ...l, amount: -l.amount })
  }
  carried.sort((a, b) => a.date.localeCompare(b.date))
  const carriedNet = carried.reduce((s, l) => s + l.amount, 0)

  // ── months ──
  const months: CfMonth[] = []
  let opening = balance ? Math.round(Number(balance.amount_agorot) || 0) + carriedNet : 0
  for (const ym of keys) {
    const f = monthInflows(ym)
    const out = allOut.filter((l) => inMonth(l, ym) && (ym !== ym0 || l.date > today)).sort((a, b) => a.date.localeCompare(b.date))
    const target = targetOf(ym)
    const inflow = [...f.invoiced, ...f.overdue, ...f.planned, ...target].reduce((s, l) => s + l.amount, 0)
    const outflow = out.reduce((s, l) => s + l.amount, 0)
    const closing = opening + inflow - outflow
    months.push({
      key: ym, label: cfMonthLabel(ym), opening, ...f, inflow, out, outflow, closing,
      negative: closing < 0, lowBalance: false, ...(extra ? { target } : {}),
    })
    opening = closing
  }
  for (let k = 0; k < months.length - 1; k++) months[k].lowBalance = months[k].closing < months[k + 1].outflow

  return {
    today, months, balance, noBalance: !balance, carried, carriedNet,
    overdueAll: overdueAll.map((l) => ({ ...l })), unplaced, pipeline, taxes: taxRows, items,
  }
}

/** Σ amount of a month's outflow lines of one category / item. */
export const sumOut = (m: CfMonth, pred: (l: CfLine) => boolean) => m.out.filter(pred).reduce((s, l) => s + l.amount, 0)

function dmy(iso: string) { return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` }
const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const ILS2 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** ₪ display of agorot: whole shekels when round, agorot otherwise. */
export const fmtAg = (ag: number) => (ag % 100 === 0 ? ILS0 : ILS2).format(ag / 100)

/**
 * A typed shekel amount ("1,234.56", "₪ 500", "-12.5") → integer agorot WITHOUT floating point; null when invalid.
 * At most 2 decimals. `allowNegative` for a bank balance (an overdraft).
 */
export function parseShekelsToAgorot(input: string, allowNegative = false): number | null {
  const s = String(input ?? '').replace(/[₪,\s‏‎]/g, '')
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(s)
  if (!m) return null
  if (m[1] && !allowNegative) return null
  const ag = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0') || '0')
  if (!Number.isSafeInteger(ag)) return null
  return m[1] ? -ag : ag
}
/** agorot → an editable shekel string ("1234.5" → "1234.50"; whole → "1234"). */
export const agorotToInput = (ag: number) => {
  const neg = ag < 0, a = Math.abs(ag)
  const whole = Math.floor(a / 100), frac = a % 100
  return `${neg ? '-' : ''}${whole}${frac ? '.' + String(frac).padStart(2, '0') : ''}`
}
