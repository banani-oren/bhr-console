// Repair 63 — תזרים: the required-revenue target, the "what-if" savings scenario, quarters and the savings insights.
// Pure functions on top of the Repair 62 engine (cashflow.ts): every number here comes from buildCashflow() runs or from
// the same input arrays. Integer agorot; months are Jerusalem 'YYYY-MM' strings (string math only).
//
// Rules (Oren 2026-12-10, CLAUDE.md "תזרים — יעד, תרחיש ותובנות (Repair 63)"):
//  • requiredRevenuePlan: the additional NEW revenue before VAT per month so that the closing balance is ≥ 0 from the
//    target month on and, before it, follows a straight glide path from today's opening (never worse than today) to 0.
//    Solved month by month with the engine itself: hypothetical revenue enters as cash in M at × (1 + VAT) and drives
//    VAT + מקדמות of M+1 like real income (CfInput.extraRevenue). No bonus on hypothetical revenue.
//  • Break-even: steady month, no other income → R × (1+v) − R × v − R × a = fixed − input VAT  ⇒  R = (F − inVAT) ÷ (1 − a).
//  • Scenario: pause from X / amount from X, applied exactly like cashflow_apply_scenario() (SQL) would apply it.
import {
  CATEGORY_LABEL, HE_MONTHS, addMonths, buildCashflow, cfMonthLabel, fmtAg, grossOf, monthIdx, monthlyEquivalent, vatInside,
  type CfCategory, type CfEvent, type CfDeal, type CfExpense, type CfInput, type CfLine, type CfMonth, type CfResult, type CfSettings,
} from '@/lib/cashflow'
import { isFallenDeal, isGiyusName, toAgorot } from '@/lib/finance'
import { isUnsentInvoiceDue } from '@/lib/billingEvents'

// ── quarters ────────────────────────────────────────────────────────────────
export const quarterOf = (ym: string) => `${ym.slice(0, 4)}-Q${Math.floor((Number(ym.slice(5, 7)) - 1) / 3) + 1}`
/** last month of a quarter key 'YYYY-Qn' */
export const quarterEnd = (q: string) => `${q.slice(0, 4)}-${String(Number(q.slice(6)) * 3).padStart(2, '0')}`
export const quarterLabel = (q: string) => `Q${q.slice(6)} ${q.slice(0, 4)}`
/** The next `n` calendar quarters after the current one (the target options). */
export function nextQuarters(today: string, n = 4): string[] {
  const end = quarterEnd(quarterOf(today.slice(0, 7)))
  return Array.from({ length: n }, (_, k) => quarterOf(addMonths(end, 1 + 3 * k)))
}
/** Months from the current month to the end of the n-th next quarter (the extended horizon of the quarter view). */
export function horizonToQuarter(today: string, n = 4): number {
  const qs = nextQuarters(today, n)
  return monthIdx(quarterEnd(qs[qs.length - 1])) - monthIdx(today.slice(0, 7)) + 1
}
export type CfQuarter = {
  key: string
  label: string
  months: string[]
  /** the first month of the quarter is not in the range (the current quarter, from today) */
  partial: boolean
  opening: number
  inflow: number
  outflow: number
  closing: number
  negative: boolean
}
/** Calendar quarters of a month range: opening = first month's opening, closing = last month's closing, flows summed. */
export function toQuarters(months: Pick<CfMonth, 'key' | 'opening' | 'inflow' | 'outflow' | 'closing'>[]): CfQuarter[] {
  const out: CfQuarter[] = []
  for (const m of months) {
    const q = quarterOf(m.key)
    let cur = out[out.length - 1]
    if (!cur || cur.key !== q) {
      cur = { key: q, label: quarterLabel(q), months: [], partial: false, opening: m.opening, inflow: 0, outflow: 0, closing: m.closing, negative: false }
      cur.partial = Number(m.key.slice(5, 7)) % 3 !== 1
      out.push(cur)
    }
    cur.months.push(m.key)
    cur.inflow += m.inflow
    cur.outflow += m.outflow
    cur.closing = m.closing
    cur.negative = m.closing < 0
  }
  return out
}
/** Σ of a per-month value by quarter (same order as toQuarters). */
export function sumByQuarter(keys: string[], value: (ym: string) => number): { key: string; total: number }[] {
  const out: { key: string; total: number }[] = []
  for (const k of keys) {
    const q = quarterOf(k)
    if (!out.length || out[out.length - 1].key !== q) out.push({ key: q, total: 0 })
    out[out.length - 1].total += value(k)
  }
  return out
}

// ── the forecast's own revenue (before VAT) ────────────────────────────────
/** Revenue before VAT the forecast already expects in a month (invoiced + overdue + planned lines, as included). */
export const forecastNet = (m: CfMonth) => [...m.invoiced, ...m.overdue, ...m.planned].reduce((s, l) => s + (l.net ?? 0), 0)

// ── required revenue ───────────────────────────────────────────────────────
export type PlanMonth = {
  key: string
  /** revenue before VAT the forecast already holds */
  forecastNet: number
  /** additional new revenue before VAT needed (the gap vs the forecast) */
  extraNet: number
  /** total revenue before VAT needed = forecast + extra */
  requiredNet: number
  /** the minimum closing the plan aims at (glide path to 0, then 0) */
  floor: number
  closingBase: number
  closingWithTarget: number
}
export type CfPlan = {
  recoverBy: string
  months: PlanMonth[]
  /** the engine re-run with the extra revenue (proof: every closing ≥ floor) */
  result: CfResult
  extra: Record<string, number>
  /** months from the current month to the target month (inclusive) */
  monthsToTarget: number
  /** average total required revenue per month up to the target (W) */
  avgRequiredToTarget: number
  /** average forecast revenue per month up to the target */
  avgForecastToTarget: number
  totalExtraToTarget: number
  runs: number
}

/** Smallest net amount (agorot) whose amount incl. VAT is ≥ need. */
export function netForGross(need: number, vatBp: number): number {
  if (need <= 0) return 0
  let r = Math.floor((need * 10000) / (10000 + vatBp))
  while (grossOf(r, vatBp) < need) r++
  while (r > 0 && grossOf(r - 1, vatBp) >= need) r--
  return r
}

export function requiredRevenuePlan(input: CfInput, opts: { recoverByMonth: string }): CfPlan {
  const ym0 = input.today.slice(0, 7)
  const T = Math.max(0, monthIdx(opts.recoverByMonth) - monthIdx(ym0))
  const horizon = Math.max(input.horizon ?? 12, T + 1)
  const vat = input.settings.vat_rate_bp
  const base = buildCashflow({ ...input, horizon, extraRevenue: undefined })
  const start = Math.min(0, base.months[0].opening)
  // glide path: the closing of month i may not be lower than start × (T − i) / (T + 1); from the target month on: 0
  const floorOf = (i: number) => (i >= T ? 0 : -Math.floor((-start * (T - i)) / (T + 1)))
  const extra: Record<string, number> = {}
  let r = buildCashflow({ ...input, horizon, extraRevenue: extra })
  let runs = 2
  for (let i = 0; i < horizon; i++) {
    const m = r.months[i]
    const need = floorOf(i) - m.closing
    if (need <= 0) continue
    extra[m.key] = netForGross(need, vat)
    // re-run: the taxes of this month (paid in i+1) now include the new revenue
    r = buildCashflow({ ...input, horizon, extraRevenue: extra })
    runs++
  }
  const months: PlanMonth[] = base.months.map((bm, i) => {
    const f = forecastNet(bm)
    const x = extra[bm.key] ?? 0
    return { key: bm.key, forecastNet: f, extraNet: x, requiredNet: f + x, floor: floorOf(i), closingBase: bm.closing, closingWithTarget: r.months[i].closing }
  })
  const upTo = months.slice(0, T + 1)
  const n = upTo.length
  return {
    recoverBy: opts.recoverByMonth, months, result: r, extra, monthsToTarget: n,
    avgRequiredToTarget: Math.round(upTo.reduce((s, m) => s + m.requiredNet, 0) / n),
    avgForecastToTarget: Math.round(upTo.reduce((s, m) => s + m.forecastNet, 0) / n),
    totalExtraToTarget: upTo.reduce((s, m) => s + m.extraNet, 0),
    runs,
  }
}

// ── break-even ─────────────────────────────────────────────────────────────
export type BreakEven = { fixed: number; inputVat: number; revenue: number; factorBp: number }
/**
 * Pre-VAT monthly revenue that keeps the closing flat in a steady month with no other income:
 * (fixed monthly outflow − its input VAT) ÷ (1 − מקדמות rate). VAT cancels out (collected 18% is paid on).
 * Fixed = Σ monthly equivalent of the active expenses (one-time excluded, private per the toggle); bonuses excluded.
 */
export function breakEvenRevenue(expenses: CfExpense[], settings: CfSettings, includePrivate: boolean): BreakEven {
  const act = expenses.filter((e) => e.active && e.frequency !== 'one_time' && (includePrivate || e.category !== 'private'))
  const fixed = act.reduce((s, e) => s + monthlyEquivalent(e), 0)
  const inputVat = act.filter((e) => e.includes_vat).reduce((s, e) => s + vatInside(monthlyEquivalent(e), settings.vat_rate_bp), 0)
  const factorBp = 10000 - settings.advance_tax_rate_bp
  const revenue = Math.ceil(((fixed - inputVat) * 10000) / factorBp)
  return { fixed, inputVat, revenue, factorBp }
}

// ── history ────────────────────────────────────────────────────────────────
export type HistAvg = { avg6: number; avg12: number; sum6: number; sum12: number; months: { key: string; net: number }[] }
/** Average monthly COLLECTED revenue before VAT over the last 6 / 12 complete months (paid events by payment_date). */
export function historicalAverages(events: CfEvent[], today: string): HistAvg {
  const ym0 = today.slice(0, 7)
  const months = Array.from({ length: 12 }, (_, k) => addMonths(ym0, -12 + k))
  const by = new Map(months.map((m) => [m, 0]))
  for (const e of events) {
    if (e.status !== 'paid' || !e.payment_date) continue
    const ym = e.payment_date.slice(0, 7)
    if (by.has(ym)) by.set(ym, by.get(ym)! + toAgorot(e.amount))
  }
  const list = months.map((m) => ({ key: m, net: by.get(m)! }))
  const sum12 = list.reduce((s, m) => s + m.net, 0)
  const sum6 = list.slice(6).reduce((s, m) => s + m.net, 0)
  return { avg6: Math.round(sum6 / 6), avg12: Math.round(sum12 / 12), sum6, sum12, months: list }
}

export type PlacementAvg = { count: number; total: number; avg: number; from: string; to: string }
/**
 * Average revenue before VAT of a placement deal (גיוס) closed in the last 12 complete months: approved, not fallen,
 * net_invoice_amount (= סכום חשבונית before VAT). serviceName resolves service_type_id → name (falls back to the text).
 */
export function placementAverage(deals: CfDeal[], serviceName: (d: CfDeal) => string | null | undefined, today: string): PlacementAvg {
  const ym0 = today.slice(0, 7)
  const from = addMonths(ym0, -12), to = addMonths(ym0, -1)
  let count = 0, total = 0
  for (const d of deals) {
    if (!isGiyusName(serviceName(d) ?? d.service_type ?? null)) continue
    if (d.needs_approval && !d.approved_at) continue
    if (isFallenDeal(d)) continue
    const c = d.close_date?.slice(0, 7)
    if (!c || c < from || c > to) continue
    const net = toAgorot(d.net_invoice_amount)
    if (net <= 0) continue
    count++; total += net
  }
  return { count, total, avg: count ? Math.round(total / count) : 0, from, to }
}

// ── scenario ───────────────────────────────────────────────────────────────
export type CfScenarioItem = {
  id: string
  expense_id: string
  action: 'pause' | 'amount'
  from_month: string // YYYY-MM-01
  new_amount_agorot: number | string | null
}
const STEP: Record<string, number> = { monthly: 1, bimonthly: 2, quarterly: 3, annual: 12 }
export const scenarioAmountAllowed = (e: Pick<CfExpense, 'frequency'>) => e.frequency in STEP

/**
 * The expenses as they would be after cashflow_apply_scenario() (SQL, same rules):
 *  pause from X  → end_month = X − 1 (not started by X → inactive);
 *  amount from X → X ≤ start: the amount changes; else the row ends at X − 1 and a copy (same id → same table row)
 *                  starts at the first occurrence ≥ X with the new amount and the original end.
 */
export function applyScenario(expenses: CfExpense[], items: CfScenarioItem[]): CfExpense[] {
  const byId = new Map(items.map((i) => [i.expense_id, i]))
  const out: CfExpense[] = []
  for (const e of expenses) {
    const it = byId.get(e.id)
    if (!it) { out.push(e); continue }
    const X = it.from_month.slice(0, 7)
    const start = e.start_month.slice(0, 7)
    const prev = `${addMonths(X, -1)}-01`
    const endYm = e.end_month ? e.end_month.slice(0, 7) : null
    if (it.action === 'pause') {
      if (X <= start) out.push({ ...e, active: false })
      else out.push({ ...e, end_month: !endYm || endYm > addMonths(X, -1) ? prev : e.end_month })
      continue
    }
    const amount = Math.round(Number(it.new_amount_agorot) || 0)
    if (!scenarioAmountAllowed(e)) { out.push(e); continue }
    if (X <= start) { out.push({ ...e, amount_agorot: amount }); continue }
    const step = STEP[e.frequency]
    const diff = monthIdx(X) - monthIdx(start)
    const first = addMonths(start, Math.ceil(diff / step) * step)
    out.push({ ...e, end_month: !endYm || endYm > addMonths(X, -1) ? prev : e.end_month })
    if (!endYm || first <= endYm) out.push({ ...e, amount_agorot: amount, start_month: `${first}-01`, installments_count: null })
  }
  return out
}
const mmyy = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(0, 4)}`
/** Short text of an expense's scenario state ("כרגיל" / "מושהית מ-02/2027" / "₪400 מ-03/2027"). */
export const scenarioText = (it: Pick<CfScenarioItem, 'action' | 'from_month' | 'new_amount_agorot'> | undefined) =>
  !it ? 'כרגיל' : it.action === 'pause' ? `מושהית מ-${mmyy(it.from_month)}` : `${fmtAg(Number(it.new_amount_agorot))} מ-${mmyy(it.from_month)}`
/** Monthly saving of a scenario item (monthly equivalent before − after; ≥ 0 when it saves). */
export function scenarioMonthlySaving(e: CfExpense, it: CfScenarioItem): number {
  const before = monthlyEquivalent(e)
  if (it.action === 'pause') return before
  return before - monthlyEquivalent({ ...e, amount_agorot: Number(it.new_amount_agorot) || 0 })
}

// ── insights ("איפה אפשר לחסוך") ──────────────────────────────────────────
export type InsightLine = {
  id: string
  text: string
  /** agorot per month (null → no amount) */
  monthly: number | null
  /** 'total' = a one-off amount (money owed to you), not a monthly cost */
  amountKind?: 'monthly' | 'total'
  /** the expense the line is about ("הוסף לתרחיש" pauses it from next month, unless `scenarioAmount` is set) */
  expenseId?: string
  /** "הוסף לתרחיש" changes the amount to this (agorot) instead of pausing */
  scenarioAmount?: number
  detail?: string
}
export type InsightGroup = { key: 'savings' | 'largest' | 'overlap' | 'taxes' | 'collections'; title: string; note?: string; lines: InsightLine[] }
export const TAG_LABEL: Record<string, string> = { ai: 'כלי AI', video: 'וידאו', office: 'אופיס', telecom: 'תקשורת', job_board: 'לוחות דרושים', loan: 'הלוואה' }

export function savingsInsights(a: {
  expenses: CfExpense[]
  result: CfResult
  events: CfEvent[]
  settings: CfSettings
  includePrivate: boolean
  today: string
  hist: HistAvg
}): InsightGroup[] {
  const act = a.expenses.filter((e) => e.active && (a.includePrivate || e.category !== 'private'))
  const groups: InsightGroup[] = []
  const negative = a.result.months[0].opening < 0 || a.result.months.some((m) => m.negative)

  // 1. transfers to savings while the balance is negative
  const sav = act.filter((e) => /חיסכון|גמל להשקעה/.test(e.name) && monthlyEquivalent(e) > 0)
  if (negative && sav.length) {
    groups.push({
      key: 'savings', title: 'העברות לחיסכון בזמן יתרת חובה', note: 'החשבון ביתרת חובה — העברה לחיסכון עולה לך ריבית משיכת יתר',
      lines: sav.map((e) => ({ id: `sav:${e.id}`, text: e.name, monthly: monthlyEquivalent(e), expenseId: e.id, detail: CATEGORY_LABEL[e.category] })),
    })
  }

  // 2. largest expenses (top 5) with their share of the total outflow, and the category shares
  const total = act.reduce((s, e) => s + monthlyEquivalent(e), 0)
  const share = (x: number) => (total > 0 ? `${Math.round((x * 1000) / total) / 10}%` : '—')
  const top = [...act].filter((e) => monthlyEquivalent(e) > 0).sort((x, y) => monthlyEquivalent(y) - monthlyEquivalent(x)).slice(0, 5)
  const cats = new Map<CfCategory, number>()
  for (const e of act) cats.set(e.category, (cats.get(e.category) ?? 0) + monthlyEquivalent(e))
  const catText = [...cats.entries()].filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]).map(([c, v]) => `${CATEGORY_LABEL[c]} ${share(v)}`).join(' · ')
  groups.push({
    key: 'largest', title: 'ההוצאות הגדולות', note: catText ? `לפי קטגוריה: ${catText}` : undefined,
    lines: top.map((e) => ({ id: `top:${e.id}`, text: e.name, monthly: monthlyEquivalent(e), expenseId: e.id, detail: `${CATEGORY_LABEL[e.category]} · ${share(monthlyEquivalent(e))} מהיציאות` })),
  })

  // 3. overlapping tools (same tag, ≥ 2 active items)
  const tags = new Map<string, CfExpense[]>()
  for (const e of act) if (e.tag) tags.set(e.tag, [...(tags.get(e.tag) ?? []), e])
  const ov: InsightLine[] = []
  for (const [t, list] of tags) {
    if (list.length < 2) continue
    for (const e of list) ov.push({ id: `ov:${e.id}`, text: e.name, monthly: monthlyEquivalent(e), expenseId: e.id, detail: `כפילות אפשרית (${TAG_LABEL[t] ?? t}): ${list.map((x) => x.name).join(', ')}` })
  }
  if (ov.length) groups.push({ key: 'overlap', title: 'כפילות אפשרית בכלים', lines: ov })

  // 4. taxes check
  const tx: InsightLine[] = []
  const incomeTax = act.filter((e) => e.category === 'taxes' && e.name.includes('מס הכנסה'))
  const paid6 = incomeTax.reduce((s, e) => s + monthlyEquivalent(e), 0) * 6
  const expected6 = Math.round((a.hist.sum6 * a.settings.advance_tax_rate_bp) / 10000)
  if (paid6 > 0 && paid6 * 10 > expected6 * 11) {
    tx.push({
      id: 'tax:advance', text: 'בדוק עם עידית הקטנת מקדמות', monthly: Math.round((paid6 - expected6) / 6),
      expenseId: incomeTax[0]?.id, scenarioAmount: Math.round(expected6 / 6),
      detail: `מס הכנסה בהוצאות: ${fmt(paid6)} ב-6 חודשים · ${a.settings.advance_tax_rate_bp / 100}% מההכנסות שנגבו באותה תקופה: ${fmt(expected6)}`,
    })
  }
  for (const e of act.filter((x) => x.category === 'taxes' && x.review_note)) {
    tx.push({ id: `taxrv:${e.id}`, text: `${e.name} — לבדיקה`, monthly: monthlyEquivalent(e), expenseId: e.id, detail: e.review_note ?? undefined })
  }
  if (tx.length) groups.push({ key: 'taxes', title: 'מסים', lines: tx })

  // 5. collections that speed up cash (income side — no scenario button)
  const gross = (ls: { amount: number }[]) => ls.reduce((s, l) => s + l.amount, 0)
  const unsent = a.events.filter((e) => isUnsentInvoiceDue({ status: e.status, invoice_number: e.invoice_number, invoice_sent: !!e.invoice_sent, invoice_send_date: e.invoice_send_date ?? null }, a.today))
  const col: InsightLine[] = []
  if (a.result.unplaced.length) col.push({ id: 'col:unplaced', text: `ללא מועד: ${new Set(a.result.unplaced.map((l) => l.dealId)).size} עסקאות`, monthly: gross(a.result.unplaced), amountKind: 'total', detail: 'לקבוע מועד חיוב · כולל מע״מ' })
  if (a.result.overdueAll.length) col.push({ id: 'col:overdue', text: `באיחור: ${a.result.overdueAll.length} חשבונות`, monthly: gross(a.result.overdueAll), amountKind: 'total', detail: 'לגבות · כולל מע״מ' })
  if (unsent.length) col.push({ id: 'col:unsent', text: `חשבונות שהופקו וטרם נשלחו: ${unsent.length}`, monthly: unsent.reduce((s, e) => s + grossOf(toAgorot(e.amount), a.settings.vat_rate_bp), 0), amountKind: 'total', detail: 'לשלוח ללקוח · כולל מע״מ' })
  if (col.length) groups.push({ key: 'collections', title: 'כסף שכבר מגיע לך', note: 'כסף שכבר מגיע לך — לקבוע מועד חיוב / לגבות', lines: col })
  return groups
}
const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const fmt = (ag: number) => ILS0.format(Math.round(ag / 100))

// ── Repair 64: ONE decision ("בכמה חודשים לסגור את המינוס?") → one monthly target ────────────────────────────
// The decision lives in cashflow_settings.recover_months (server-side, 1–24, default 6) — the single source of truth
// for /cashflow, the dashboard and /m/dashboard. No new math: requiredRevenuePlan() with
// recoverByMonth = current month + N − 1, on the "plan basis" input (persisted toggles, private included).
export const RECOVER_DEFAULT = 6
export const RECOVER_MIN = 1
export const RECOVER_MAX = 24
export const RECOVER_CHOICES = [3, 6, 9, 12] as const
export const clampRecover = (n: number | null | undefined) => {
  const v = Math.round(Number(n))
  return Number.isFinite(v) && v >= RECOVER_MIN ? Math.min(RECOVER_MAX, v) : RECOVER_DEFAULT
}
export const recoverByMonth = (today: string, n: number) => addMonths(today.slice(0, 7), clampRecover(n) - 1)
/** Months computed for the plan basis: 12 (the page's horizon), longer when the decision reaches beyond it. */
export const planHorizon = (n: number) => Math.max(12, clampRecover(n))

/** Money that entered the bank in a month: paid events by payment_date, incl. VAT — the engine's own "collected" lines. */
export function collectedLines(input: Pick<CfInput, 'events' | 'deals' | 'settings'>, ym: string): CfLine[] {
  const dealById = new Map(input.deals.map((d) => [d.id, d]))
  const vat = input.settings.vat_rate_bp
  return input.events
    .filter((e) => e.status === 'paid' && !!e.payment_date && e.payment_date.slice(0, 7) === ym)
    .map((e) => {
      const d = dealById.get(e.transaction_id)
      const net = toAgorot(e.amount)
      return {
        id: `collected:${e.id}`, kind: 'collected' as const, date: e.payment_date!.slice(0, 10), amount: grossOf(net, vat), net,
        label: d?.client_name ?? 'לקוח לא ידוע', desc: [e.description, d ? [d.position_name, d.candidate_name].filter(Boolean).join(' · ') : ''].filter(Boolean).join(' · ') || null,
        dealId: e.transaction_id, clientId: d?.client_id ?? null, invoice: e.invoice_number, flag: 'נכנס',
      }
    })
}

export type MonthTarget = {
  month: string
  recoverMonths: number
  recoverBy: string
  /** required total money IN this month incl. VAT = collected so far + the plan's inflow of the month (forecast + new) */
  targetCashIn: number
  /** the same before VAT (tooltip only) */
  targetRevenueBeforeVat: number
  /** paid events with payment_date in the current Jerusalem month, incl. VAT (real bank money) */
  collectedSoFar: number
  collectedNet: number
  /** R_upcoming incl. VAT = the engine's "חשבונות שהופקו" of the current month */
  expectedRestOfMonth: number
  /** target − collected − expected (≤ 0 → "היעד מכוסה") */
  gap: number
  /** additional new revenue the plan puts in this month (before VAT / incl. VAT) */
  extraNet: number
  extraGross: number
  collected: CfLine[]
}

/** The current month's target of a plan (plan = requiredRevenuePlan on `input`). */
export function currentMonthTarget(input: CfInput, plan: CfPlan, recoverMonths: number): MonthTarget {
  const ym0 = input.today.slice(0, 7)
  const m0 = plan.result.months[0]
  const collected = collectedLines(input, ym0)
  const collectedSoFar = collected.reduce((s, l) => s + l.amount, 0)
  const collectedNet = collected.reduce((s, l) => s + (l.net ?? 0), 0)
  const expectedRestOfMonth = m0.invoiced.reduce((s, l) => s + l.amount, 0)
  const targetCashIn = collectedSoFar + m0.inflow
  const extraGross = (m0.target ?? []).reduce((s, l) => s + l.amount, 0)
  return {
    month: ym0, recoverMonths: clampRecover(recoverMonths), recoverBy: plan.recoverBy,
    targetCashIn, targetRevenueBeforeVat: collectedNet + plan.months[0].requiredNet,
    collectedSoFar, collectedNet, expectedRestOfMonth, gap: targetCashIn - collectedSoFar - expectedRestOfMonth,
    extraNet: plan.months[0].extraNet, extraGross, collected,
  }
}

export type PlanSummary = {
  months: number
  /** average money IN per month up to the target month, incl. VAT (the current month counts what already entered) */
  perMonthGross: number
  /** the same before VAT (tooltip, placements) */
  perMonthNet: number
  /** ≈ placements per month (null without placement history) */
  placements: number | null
  /** last 6 complete months: average money in per month incl. VAT */
  recentGross: number
  /** perMonthGross − recentGross (≤ 0 → "אתם בקצב") */
  gapGross: number
}
export function planSummary(plan: CfPlan, target: MonthTarget, hist: HistAvg, placement: PlacementAvg, vatBp: number): PlanSummary {
  const n = plan.monthsToTarget
  let gross = target.targetCashIn, net = target.targetRevenueBeforeVat
  for (let i = 1; i < n; i++) { gross += plan.result.months[i].inflow; net += plan.months[i].requiredNet }
  const perMonthGross = Math.round(gross / n), perMonthNet = Math.round(net / n)
  const recentGross = Math.round(grossOf(hist.sum6, vatBp) / 6)
  return {
    months: n, perMonthGross, perMonthNet,
    placements: placement.avg > 0 ? Math.ceil(perMonthNet / placement.avg) : null,
    recentGross, gapGross: perMonthGross - recentGross,
  }
}

/** Block 3 ("החודשים הקרובים"): the next 3 months one by one, then the rest of the 12 months in 3-month blocks. */
export type PlanColumn = {
  key: string
  label: string
  months: string[]
  /** contains the current month (its inflow / target also count what already entered this month) */
  current: boolean
  opening: number
  /** in incl. VAT: forecast (+ collected so far in the current month) */
  inflow: number
  outflow: number
  /** the plan's money in incl. VAT (+ collected so far in the current month) */
  target: number
  closing: number
  closingPlan: number
}
export function planColumns(base: CfResult, plan: CfPlan, target: MonthTarget, count = 12): PlanColumn[] {
  const ms = base.months.slice(0, count)
  const groups: string[][] = ms.slice(0, 3).map((m) => [m.key])
  for (let i = 3; i < ms.length; i += 3) groups.push(ms.slice(i, i + 3).map((m) => m.key))
  const byKey = new Map(ms.map((m, i) => [m.key, { b: m, p: plan.result.months[i] }]))
  return groups.map((keys) => {
    const first = byKey.get(keys[0])!, last = byKey.get(keys[keys.length - 1])!
    const current = keys.includes(target.month)
    const add = current ? target.collectedSoFar : 0
    const label = keys.length === 1 ? cfMonthLabel(keys[0])
      : `${HE_MONTHS[Number(keys[0].slice(5, 7)) - 1]}–${HE_MONTHS[Number(keys[keys.length - 1].slice(5, 7)) - 1]} ${keys[keys.length - 1].slice(0, 4)}`
    return {
      key: keys.join('|'), label, months: keys, current,
      opening: first.b.opening,
      inflow: add + keys.reduce((s, k) => s + byKey.get(k)!.b.inflow, 0),
      outflow: keys.reduce((s, k) => s + byKey.get(k)!.b.outflow, 0),
      target: add + keys.reduce((s, k) => s + byKey.get(k)!.p.inflow, 0),
      closing: last.b.closing,
      closingPlan: last.p.closing,
    }
  })
}

// ── Repair 66 (Oren 2026-12-12): the credit line (מסגרת) of the business account ──
/**
 * The overdraft line under "יתרה בבנק היום": remaining = limit + balance (agorot; the balance is negative in overdraft).
 * `low` (red) when remaining < 10% of the limit. null when no limit is set.
 */
export function creditLine(limitAgorot: number | string | null | undefined, balanceAgorot: number): { limit: number; remaining: number; low: boolean } | null {
  if (limitAgorot == null || limitAgorot === '') return null
  const limit = Math.round(Number(limitAgorot))
  if (!Number.isFinite(limit) || limit <= 0) return null
  const remaining = limit + balanceAgorot
  return { limit, remaining, low: remaining * 10 < limit }
}

/**
 * Repair 66: the plan's required money IN per month, incl. VAT ('YYYY-MM' → agorot) = plan.result.months[i].inflow —
 * the same number as Block 3's "יעד הכנסה לפי התוכנית" for a future month. Months past the horizon are absent.
 */
export function monthTargets(plan: CfPlan): Map<string, number> {
  return new Map(plan.result.months.map((m) => [m.key, m.inflow]))
}
