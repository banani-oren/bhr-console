// Repair 68 — "לאן הלך הכסף החודש" + the card inputs of the cash-flow engine. Pure functions over finance_movements rows
// (integer agorot, 'YYYY-MM-DD' strings). Oren 12/12/2026: a VIEW, not a budget — no caps, no targets, no alerts.
import { dateIn, type CfCardSchedule, type CfCardSettlement } from '@/lib/cashflow'

export type FinSourceKey = 'bank' | 'max' | 'cal' | 'amex'
export type FinMov = {
  id: string
  source: FinSourceKey
  account_ref: string
  txn_date: string
  charge_date: string
  description: string
  merchant_norm: string
  amount: number // agorot
  kind: 'spend' | 'income' | 'card_settlement' | 'transfer' | 'balance_row'
  category_id: string | null
  original_amount?: number | null
  original_currency?: string | null
  // Repair 71: row details (null when the source has none)
  value_date?: string | null
  reference?: string | null
  /** agorot */
  balance_after?: number | null
  txn_type?: string | null
  provider_note?: string | null
  fx_rate?: string | null
  pay_method?: string | null
  provider_category?: string | null
}
export type FinCat = { id: string; name: string; savable: boolean; sort: number; hint: string | null }

export const PROVIDER_LABEL: Record<Exclude<FinSourceKey, 'bank'>, string> = { max: 'מקס', cal: 'כאל', amex: 'אמריקן אקספרס' }
export const cardKey = (m: Pick<FinMov, 'source' | 'account_ref'>) => `${m.source}:${m.account_ref}`
export const cardLabel = (key: string) => {
  const [src, ref] = key.split(':')
  return `${PROVIDER_LABEL[src as keyof typeof PROVIDER_LABEL] ?? src} ${ref}`
}
/** where the money left from: "בנק" or "מקס 8425" … */
export const payerLabel = (m: Pick<FinMov, 'source' | 'account_ref'>) => (m.source === 'bank' ? 'בנק' : cardLabel(cardKey(m)))

/** numeric(14,2) text / number → agorot (string math). */
export function decToAgorot(v: string | number | null | undefined): number {
  if (v === null || v === undefined || v === '') return 0
  const s = String(v).trim()
  const neg = s.startsWith('-')
  const [i, f = ''] = s.replace(/^[-+]/, '').split('.')
  const ag = Number(i || '0') * 100 + Number((f + '00').slice(0, 2))
  return neg ? -ag : ag
}

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)
const ymOf = (d: string) => d.slice(0, 7)
const addYm = (ym: string, n: number) => {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0 }

// ── engine inputs ───────────────────────────────────────────────────────────
/**
 * Each card's settlement rule from its own history (settlements up to today with ≥ 3 purchases):
 * day = the most frequent charge day; lagDays = median of (charge date − last purchase in it) = the purchase cut-off.
 */
export function cardSchedules(movs: FinMov[], today: string): CfCardSchedule[] {
  const groups = new Map<string, { card: string; charge: string; txns: string[] }>()
  for (const m of movs) {
    if (m.source === 'bank' || m.kind !== 'spend' || m.charge_date > today) continue
    const k = `${cardKey(m)}|${m.charge_date}`
    const g = groups.get(k) ?? { card: cardKey(m), charge: m.charge_date, txns: [] }
    g.txns.push(m.txn_date)
    groups.set(k, g)
  }
  const byCard = new Map<string, { charge: string; minGap: number }[]>()
  for (const g of groups.values()) {
    if (g.txns.length < 3) continue
    const last = g.txns.reduce((a, b) => (a > b ? a : b))
    const arr = byCard.get(g.card) ?? []
    arr.push({ charge: g.charge, minGap: days(last, g.charge) })
    byCard.set(g.card, arr)
  }
  const out: CfCardSchedule[] = []
  for (const [card, arr] of byCard) {
    const freq = new Map<number, number>()
    for (const a of arr) { const d = Number(a.charge.slice(8, 10)); freq.set(d, (freq.get(d) ?? 0) + 1) }
    const day = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]
    out.push({ card, label: cardLabel(card), day, lagDays: Math.max(1, median(arr.map((a) => a.minGap))) })
  }
  return out.sort((a, b) => a.card.localeCompare(b.card))
}

/** Settlements already imported whose money has not left the bank yet (charge date after today). Every row counts. */
export function upcomingSettlements(movs: FinMov[], today: string): CfCardSettlement[] {
  const map = new Map<string, CfCardSettlement>()
  for (const m of movs) {
    if (m.source === 'bank' || m.charge_date <= today || (m.kind !== 'spend' && m.kind !== 'balance_row')) continue
    const card = cardKey(m)
    const k = `${card}|${m.charge_date}`
    const s = map.get(k) ?? { card, label: cardLabel(card), charge_date: m.charge_date, total: 0, rows: [] }
    s.total += m.amount
    s.rows.push({ description: m.description, amount: m.amount })
    map.set(k, s)
  }
  return [...map.values()].sort((a, b) => a.charge_date.localeCompare(b.charge_date) || a.card.localeCompare(b.card))
}

// ── "לאן הלך הכסף החודש" ─────────────────────────────────────────────────────
/** Money that left: spending, and transfers OUT (a fund purchase; a redemption is money in and is not spending). */
export const isOutflow = (m: FinMov) => m.kind === 'spend' || (m.kind === 'transfer' && m.amount > 0)

export type CatRow = {
  id: string
  name: string
  savable: boolean
  hint: string | null
  amount: number
  /** average of the previous 6 months that have data; null when none */
  avg6: number | null
  avgMonths: number
  delta: number | null
  top: { merchant: string; amount: number }[]
  movements: FinMov[]
}
export type MonthSpending = {
  ym: string
  total: number
  savableTotal: number
  savablePct: number
  savable: CatRow[]
  fixed: CatRow[]
  unassigned: CatRow | null
  /** merchants of "לא משויך" (by normalised merchant) */
  unassignedMerchants: { merchant: string; description: string; count: number; amount: number }[]
  hasData: boolean
}

export function monthSpending(movs: FinMov[], cats: FinCat[], ym: string, unassignedName = 'לא משויך'): MonthSpending {
  const out = movs.filter(isOutflow)
  const monthsWithData = new Set(movs.map((m) => ymOf(m.charge_date)))
  const prev = Array.from({ length: 6 }, (_, k) => addYm(ym, -(k + 1))).filter((x) => monthsWithData.has(x))
  const inMonth = out.filter((m) => ymOf(m.charge_date) === ym)
  const unassignedCat = cats.find((c) => c.name === unassignedName)
  const rowOf = (c: FinCat): CatRow => {
    const mine = inMonth.filter((m) => (m.category_id ?? unassignedCat?.id) === c.id)
    const amount = mine.reduce((s, m) => s + m.amount, 0)
    const prevSum = out.filter((m) => (m.category_id ?? unassignedCat?.id) === c.id && prev.includes(ymOf(m.charge_date))).reduce((s, m) => s + m.amount, 0)
    const avg6 = prev.length ? Math.round(prevSum / prev.length) : null
    const byMerchant = new Map<string, number>()
    for (const m of mine) byMerchant.set(m.description.trim(), (byMerchant.get(m.description.trim()) ?? 0) + m.amount)
    const top = [...byMerchant.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([merchant, a]) => ({ merchant, amount: a }))
    return { id: c.id, name: c.name, savable: c.savable, hint: c.hint, amount, avg6, avgMonths: prev.length, delta: avg6 === null ? null : amount - avg6, top, movements: mine.sort((a, b) => b.amount - a.amount) }
  }
  const sorted = [...cats].sort((a, b) => a.sort - b.sort)
  const savable = sorted.filter((c) => c.savable).map(rowOf).filter((r) => r.amount !== 0 || (r.avg6 ?? 0) !== 0).sort((a, b) => b.amount - a.amount)
  const fixed = sorted.filter((c) => !c.savable && c.id !== unassignedCat?.id).map(rowOf).filter((r) => r.amount !== 0 || (r.avg6 ?? 0) !== 0).sort((a, b) => b.amount - a.amount)
  const unassigned = unassignedCat ? rowOf(unassignedCat) : null
  const total = inMonth.reduce((s, m) => s + m.amount, 0)
  const savableTotal = savable.reduce((s, r) => s + r.amount, 0)
  const um = new Map<string, { merchant: string; description: string; count: number; amount: number }>()
  for (const m of unassigned?.movements ?? []) {
    const u = um.get(m.merchant_norm) ?? { merchant: m.merchant_norm, description: m.description.trim(), count: 0, amount: 0 }
    u.count++; u.amount += m.amount
    um.set(m.merchant_norm, u)
  }
  return {
    ym, total, savableTotal, savablePct: total > 0 ? Math.round((savableTotal * 100) / total) : 0,
    savable, fixed, unassigned: unassigned && unassigned.movements.length ? unassigned : null,
    unassignedMerchants: [...um.values()].sort((a, b) => b.amount - a.amount), hasData: inMonth.length > 0,
  }
}

/** Months that have movements (newest first) + the current month even when empty. */
export function monthsAvailable(movs: FinMov[], today: string): string[] {
  const set = new Set(movs.map((m) => ymOf(m.charge_date)).filter((ym) => ym <= ymOf(today)))
  set.add(ymOf(today))
  return [...set].sort().reverse()
}

// ── "חיסכון של 20% כאן ≈ ₪X בחודש ≈ ₪Y פחות ביעד ההכנסות" ───────────────────────
/**
 * Each shekel of revenue INCLUDING VAT leaves (1 − VAT/(1+VAT)) × (1 − מקדמות) after VAT and income-tax advances
 * (18% / 11% → ≈ 0.754). A saving of X therefore needs X ÷ 0.754 ≈ X × 1.33 less revenue. From the engine's own rates.
 */
export function revenueEquivalent(savingAgorot: number, vatBp: number, advanceBp: number): number {
  return Math.round((savingAgorot * (10000 + vatBp)) / (10000 - advanceBp))
}
export const revenueFactor = (vatBp: number, advanceBp: number) => (10000 + vatBp) / (10000 - advanceBp)

// ── reconciliation: card rows vs the bank's card debits ─────────────────────
const PROVIDER_BANK_RE: Record<Exclude<FinSourceKey, 'bank'>, RegExp> = { max: /מקס/, cal: /כא"?ל/, amex: /אמריקן/ }
export type ReconLine = { provider: Exclude<FinSourceKey, 'bank'>; charge_date: string; cards: number; bank: number | null; status: 'match' | 'gap' | 'pending' | 'missing_file' }
/** Per provider + charge date of the month: Σ card rows (all kinds) vs the bank debit 0–3 days later. A bank card debit with no card rows → "missing_file". */
export function reconcile(movs: FinMov[], ym: string, today: string): ReconLine[] {
  const groups = new Map<string, ReconLine>()
  for (const m of movs) {
    if (m.source === 'bank' || ymOf(m.charge_date) !== ym || (m.kind !== 'spend' && m.kind !== 'balance_row')) continue
    const k = `${m.source}|${m.charge_date}`
    const g = groups.get(k) ?? { provider: m.source, charge_date: m.charge_date, cards: 0, bank: null, status: 'gap' }
    g.cards += m.amount
    groups.set(k, g)
  }
  const list = [...groups.values()].sort((a, b) => a.charge_date.localeCompare(b.charge_date))
  const bankRows = movs.filter((m) => m.kind === 'card_settlement' && (ymOf(m.charge_date) === ym || ymOf(m.charge_date) === addYm(ym, 1)))
  const extra: ReconLine[] = []
  for (const b of bankRows.sort((x, y) => x.charge_date.localeCompare(y.charge_date))) {
    const prov = (Object.keys(PROVIDER_BANK_RE) as (keyof typeof PROVIDER_BANK_RE)[]).find((p) => PROVIDER_BANK_RE[p].test(b.description))
    if (!prov) continue
    const g = list.filter((x) => x.provider === prov && days(x.charge_date, b.charge_date) >= 0 && days(x.charge_date, b.charge_date) <= 3)
      .sort((x, y) => days(x.charge_date, b.charge_date) - days(y.charge_date, b.charge_date))[0]
    if (g) g.bank = (g.bank ?? 0) + b.amount
    else if (ymOf(b.charge_date) === ym) extra.push({ provider: prov, charge_date: b.charge_date, cards: 0, bank: b.amount, status: 'missing_file' })
  }
  for (const g of list) g.status = g.bank === null ? (g.charge_date > today ? 'pending' : 'gap') : g.bank === g.cards ? 'match' : 'gap'
  return [...list, ...extra].sort((a, b) => a.charge_date.localeCompare(b.charge_date) || a.provider.localeCompare(b.provider))
}

/** Current month: each card's settlement of the month and whether its rows are in ("מקס 8425 — חיוב 15/12 טרם ירד מהבנק"). */
export function cardChargesNote(schedules: CfCardSchedule[], movs: FinMov[], ym: string, today: string): { card: string; date: string; imported: boolean; done: boolean }[] {
  return schedules.map((s) => {
    const date = dateIn(ym, s.day)
    const imported = movs.some((m) => m.source !== 'bank' && cardKey(m) === s.card && m.charge_date === date)
    return { card: s.card, date, imported, done: date <= today }
  })
}
