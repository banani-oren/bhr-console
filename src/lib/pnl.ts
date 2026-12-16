// Repair 78 — THE monthly P&L of the console (pure, integer agorot; `npm run test:pnl`).
//   buildConsolePnl  — the accrual P&L on עידית's basis and structure: income = Paperless income documents (pnlIncome.ts),
//                      expenses = paperless_expenses by document date before VAT, account = the Paperless tag + the supplier
//                      suffix when עידית shows one ("משרדיות - AI ANTHROPIC"); payroll lines from the bank (משוער).
//   compareWithIdit  — the same rows next to עידית's report: a flag when |Δ| > ₪50 or > 5%, + the likely reason.
//   buildCashPnl     — "תזרימי": collected income before VAT vs actual payments by category (no עידית comparison).
import { countsAsIncome } from './pnlIncome'
import { INCOME_SECTION, KNOWN_SECTIONS, isIncomeSection } from './iditPnl'

export const INCOME_ACCOUNT = 'הכנסות ממתן שירותים'
export const UNMAPPED_SECTION = 'לא ממופה'
export const PAYROLL_SECTION = 'שכר עבודה'
export const PAYROLL_ACCOUNTS = { salary: 'שכר עבודה', related: 'נלוות לשכר עבודה', bl: 'ביטוח לאומי מעביד' } as const
export const ESTIMATED_LABEL = 'לפי התזרים (משוער)'
/** Repair 80: payroll months that have עידית's payslips */
export const PAYSLIP_LABEL = 'לפי תלושי עידית'
/** Repair 80: how the payslip numbers map to עידית's payroll lines (verified on 01–11/2026: = her report to the shekel) */
export const PAYROLL_MAPPING: { account: string; from: string }[] = [
  { account: 'שכר עבודה', from: 'Σ ברוטו (סה"כ תשלומים) של כל התלושים בחודש' },
  { account: 'ביטוח לאומי מעביד', from: 'Σ "ב.לאומי מעסיק"' },
  { account: 'נלוות לשכר עבודה', from: 'Σ "גמל מעסיק" (תגמולים + פיצויים) + קרן השתלמות מעסיק + הפרשות מעסיק אחרות' },
]
export const FLAG_ABS_AG = 5000 // ₪50
export const FLAG_PCT = 0.05
/** below ₪1 a difference is עידית's rounding to whole shekels */
export const ROUNDING_AG = 100

export type PnlIncomeDoc = { id: string; doc_date: string; doc_type: string; doc_number: string | null; client_name: string | null; amount: number }
export type PnlExpenseDoc = { id: string; doc_date: string; account_name: string | null; supplier: string; doc_number: string | null; amount: number; removed_at?: string | null }
/** a finance_movements row (agorot, > 0 = money out) with its category name */
export type PnlMovement = { id: string; source: string; kind: string; category: string | null; txn_date: string; charge_date: string; description: string; merchant_norm: string; amount: number }
export type PnlPaidEvent = { id: string; payment_date: string; amount: number; client_name: string | null; transaction_id: string | null }
export type IditLineIn = { section: string; account: string; kind: 'line' | 'section_total' | 'net'; amounts: number[]; total: number }

export type PnlItem = { kind: 'income' | 'expense' | 'movement' | 'event' | 'payslip'; id: string; date: string; label: string; detail: string; amount: number }
/** Repair 80: a current payslip (payroll_months, agorot) — employer "related" = pension + severance + study fund + other */
export type PnlPayslip = { id: string; employee: string; work_month: string; gross: number; employerBl: number; employerRelated: number }
/** estimated = at least one month with an amount comes from the bank estimate; payslipMonths[i] = month i from payslips */
export type PnlAccount = { section: string; account: string; estimated: boolean; months: number[]; total: number; items: PnlItem[][]; payslipMonths?: boolean[] }
export type PnlSection = { name: string; income: boolean; accounts: PnlAccount[]; months: number[]; total: number }
export type PnlReport = { year: number; sections: PnlSection[]; income: number[]; expenses: number[]; net: number[]; totals: { income: number; expenses: number; net: number } }

const ag = (shekels: number) => Math.round(shekels * 100)
const monthIdx = (d: string, year: number) => (Number(d.slice(0, 4)) === year ? Number(d.slice(5, 7)) - 1 : -1)
const zeros = () => Array(12).fill(0) as number[]
const sum = (a: number[]) => a.reduce((s, v) => s + v, 0)
const shiftBack = (d: string) => { const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)); return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01` }

/** "AI ANTHROPIC" ~ "Anthropic, PBC" · "הוט" ~ "הוט מובייל" (a word of ≥ 3 letters of one inside the other) */
export function supplierMatches(suffix: string, supplier: string): boolean {
  const n = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()
  const a = n(suffix), b = n(supplier)
  if (!a || !b) return false
  if (b.includes(a) || a.includes(b)) return true
  return a.split(' ').filter((w) => w.length >= 3 && !/^\d+$/.test(w)).some((w) => b.split(' ').some((x) => x === w || (x.length >= 4 && (x.startsWith(w) || w.startsWith(x)))))
}

/** the account of a Paperless expense: "T - X" when עידית has that suffix for the supplier; T alone otherwise — except a tag
 *  that עידית only ever shows with ONE suffix ("שכירות" → "שכירות - נכסים") */
export function resolveAccount(tag: string, supplier: string, iditAccounts: string[]): string {
  const prefixed = iditAccounts.filter((a) => a.startsWith(`${tag} - `))
  const hit = prefixed.find((a) => supplierMatches(a.slice(tag.length + 3), supplier))
  if (hit) return hit
  if (!iditAccounts.includes(tag) && prefixed.length === 1) return prefixed[0]
  return tag
}

/** the most common ביטוח לאומי charge of the year = the self-employed monthly advance (not an employer cost) */
export function blAdvanceAmount(bl: PnlMovement[]): number | null {
  const c = new Map<number, number>()
  for (const m of bl) { const k = Math.round(m.amount / 10000) * 10000; c.set(k, (c.get(k) ?? 0) + 1) }
  let best: number | null = null, n = 1
  for (const [k, v] of c) if (v > n) { best = k; n = v }
  return best
}
export const isBlMovement = (m: PnlMovement) => m.kind === 'spend' && /ביטוח לאומי/.test(m.description) && m.amount > 0

function sectionOrder(names: string[]) {
  const known = KNOWN_SECTIONS.filter((s) => names.includes(s))
  const other = names.filter((s) => !KNOWN_SECTIONS.includes(s) && s !== UNMAPPED_SECTION).sort()
  return [...known, ...other, ...(names.includes(UNMAPPED_SECTION) ? [UNMAPPED_SECTION] : [])]
}

export function buildConsolePnl(input: {
  year: number
  income: PnlIncomeDoc[]
  expenses: PnlExpenseDoc[]
  movements: PnlMovement[]
  map: Map<string, string>
  iditAccounts: string[]
  /** Repair 80: עידית's payslips — a month that has any replaces the bank estimate of the three payroll lines */
  payslips?: PnlPayslip[]
}): PnlReport {
  const { year } = input
  const accounts = new Map<string, PnlAccount>()
  const acc = (section: string, account: string, estimated = false) => {
    const k = `${section}|${account}`
    if (!accounts.has(k)) accounts.set(k, { section, account, estimated, months: zeros(), total: 0, items: Array.from({ length: 12 }, () => []) })
    return accounts.get(k)!
  }
  const add = (a: PnlAccount, m: number, it: PnlItem) => { a.months[m] += it.amount; a.total += it.amount; a.items[m].push(it) }

  for (const d of input.income) {
    const m = monthIdx(d.doc_date, year)
    if (m < 0 || !countsAsIncome(d.doc_type)) continue
    add(acc(INCOME_SECTION, INCOME_ACCOUNT), m, { kind: 'income', id: d.id, date: d.doc_date, label: d.client_name ?? '—', detail: `${d.doc_type === 'Refund' ? 'זיכוי' : 'חשבונית'} ${d.doc_number ?? ''}`.trim(), amount: d.amount })
  }
  for (const e of input.expenses) {
    const m = monthIdx(e.doc_date, year)
    if (m < 0 || e.removed_at) continue
    const tag = (e.account_name ?? '').trim() || 'ללא תגית'
    const account = resolveAccount(tag, e.supplier, input.iditAccounts)
    const section = input.map.get(account) ?? input.map.get(tag) ?? UNMAPPED_SECTION
    add(acc(section, account), m, { kind: 'expense', id: e.id, date: e.doc_date, label: e.supplier, detail: `${tag}${e.doc_number ? ` · ${e.doc_number}` : ''}`, amount: e.amount })
  }
  // payroll — work month = the month before the payment (salaries of M leave on the ~9th of M+1)
  const payrollSection = input.map.get(PAYROLL_ACCOUNTS.salary) ?? PAYROLL_SECTION
  const bl = input.movements.filter(isBlMovement)
  const advance = blAdvanceAmount(bl)
  const slipMonths = Array.from({ length: 12 }, () => false)
  for (const p of input.payslips ?? []) { const m = monthIdx(p.work_month, year); if (m >= 0) slipMonths[m] = true }
  for (const mv of input.movements) {
    if (mv.kind !== 'spend' || mv.amount <= 0) continue
    let account: string | null = null
    if (mv.category === 'שכר') account = PAYROLL_ACCOUNTS.salary
    else if (mv.category === 'פנסיה וקופות') account = PAYROLL_ACCOUNTS.related
    else if (isBlMovement(mv) && (advance === null || Math.abs(mv.amount - advance) > 5000)) account = PAYROLL_ACCOUNTS.bl
    if (!account) continue
    const m = monthIdx(shiftBack(mv.txn_date), year)
    if (m < 0 || slipMonths[m]) continue
    add(acc(payrollSection, account, true), m, { kind: 'movement', id: mv.id, date: mv.txn_date, label: mv.description, detail: `שולם ${mv.txn_date.slice(8, 10)}/${mv.txn_date.slice(5, 7)} · ${ESTIMATED_LABEL}`, amount: mv.amount })
  }
  // Repair 80: the payslip months — gross / employer ב"ל / employer pension etc. (עידית's own numbers)
  for (const p of input.payslips ?? []) {
    const m = monthIdx(p.work_month, year)
    if (m < 0) continue
    const mm = `${p.work_month.slice(5, 7)}/${p.work_month.slice(0, 4)}`
    const it = (amount: number, what: string): PnlItem => ({ kind: 'payslip', id: `${p.id}:${what}`, date: p.work_month, label: p.employee, detail: `תלוש ${mm} · ${what} · ${PAYSLIP_LABEL}`, amount })
    if (p.gross) add(acc(payrollSection, PAYROLL_ACCOUNTS.salary, true), m, it(p.gross, 'ברוטו'))
    if (p.employerBl) add(acc(payrollSection, PAYROLL_ACCOUNTS.bl, true), m, it(p.employerBl, 'ב.לאומי מעסיק'))
    if (p.employerRelated) add(acc(payrollSection, PAYROLL_ACCOUNTS.related, true), m, it(p.employerRelated, 'הפרשות מעסיק'))
  }
  if (input.payslips?.length) {
    for (const a of accounts.values()) {
      if (a.section !== payrollSection || !Object.values(PAYROLL_ACCOUNTS).includes(a.account as never)) continue
      a.payslipMonths = slipMonths.slice()
      a.estimated = a.items.some((its, i) => !slipMonths[i] && its.length > 0)
    }
  }
  return assemble(year, [...accounts.values()])
}

/** Repair 80: an employee × month without a payslip between her first and last payslip (= a payslip to ask עידית for) */
export function missingPayslips(slips: Pick<PnlPayslip, 'employee' | 'work_month'>[]): { employee: string; work_month: string }[] {
  const by = new Map<string, Set<string>>()
  for (const s of slips) { if (!by.has(s.employee)) by.set(s.employee, new Set()); by.get(s.employee)!.add(s.work_month.slice(0, 7)) }
  const out: { employee: string; work_month: string }[] = []
  for (const [employee, months] of by) {
    const sorted = [...months].sort()
    for (let ym = sorted[0]; ym < sorted[sorted.length - 1]; ) {
      const y = Number(ym.slice(0, 4)), mo = Number(ym.slice(5, 7))
      ym = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`
      if (!months.has(ym)) out.push({ employee, work_month: `${ym}-01` })
    }
  }
  return out.sort((a, b) => a.work_month.localeCompare(b.work_month) || a.employee.localeCompare(b.employee, 'he'))
}

function assemble(year: number, accounts: PnlAccount[]): PnlReport {
  const names = sectionOrder([...new Set(accounts.map((a) => a.section))])
  const sections: PnlSection[] = names.map((name) => {
    const accs = accounts.filter((a) => a.section === name).sort((a, b) => a.account.localeCompare(b.account, 'he'))
    const months = zeros()
    for (const a of accs) a.months.forEach((v, i) => { months[i] += v })
    return { name, income: isIncomeSection(name), accounts: accs, months, total: sum(months) }
  })
  const income = zeros(), expenses = zeros()
  for (const s of sections) s.months.forEach((v, i) => { if (s.income) income[i] += v; else expenses[i] += v })
  const net = income.map((v, i) => v - expenses[i])
  return { year, sections, income, expenses, net, totals: { income: sum(income), expenses: sum(expenses), net: sum(net) } }
}

// ── compare ──
export type ReasonKind = 'timing' | 'mapping' | 'estimated' | 'payslip' | 'pending' | 'missing_invoice' | 'idit_missing' | 'unknown'
export type Reason = { kind: ReasonKind; text: string; link?: string }
export type CmpCell = { console: number; idit: number | null; diff: number; flagged: boolean }
export type CmpRow = { section: string; account: string; estimated: boolean; payslipMonths?: boolean[]; inConsole: boolean; inIdit: boolean; consoleSection: string | null; cells: CmpCell[]; total: CmpCell; items: PnlItem[][] }
export type CmpSection = { name: string; income: boolean; rows: CmpRow[]; cells: CmpCell[]; total: CmpCell }
export type Comparison = { sections: CmpSection[]; income: CmpCell[]; expenses: CmpCell[]; net: CmpCell[]; totals: { income: CmpCell; expenses: CmpCell; net: CmpCell } }

export function cmpCell(c: number, i: number | null): CmpCell {
  if (i === null) return { console: c, idit: null, diff: 0, flagged: false }
  const diff = c - i, ad = Math.abs(diff)
  return { console: c, idit: i, diff, flagged: ad >= ROUNDING_AG && (ad > FLAG_ABS_AG || (i !== 0 ? ad / Math.abs(i) > FLAG_PCT : ad > FLAG_ABS_AG)) }
}
/** Σ months up to and including `month` (0-based) */
export const ytd = (cells: CmpCell[], month: number): CmpCell => {
  const c = cells.slice(0, month + 1)
  const hasIdit = c.some((x) => x.idit !== null)
  return cmpCell(sum(c.map((x) => x.console)), hasIdit ? sum(c.map((x) => x.idit ?? 0)) : null)
}

/** עידית's lines (shekels, as printed; expense lines positive) next to the console's (agorot) */
export function compareWithIdit(pnl: PnlReport, idit: IditLineIn[] | null): Comparison {
  const iditLines = (idit ?? []).filter((l) => l.kind === 'line')
  const rows: CmpRow[] = []
  const consoleAcc = new Map(pnl.sections.flatMap((s) => s.accounts).map((a) => [a.account, a]))
  const iditByAcc = new Map(iditLines.map((l) => [l.account, l]))
  const has = idit !== null
  for (const l of iditLines) {
    const c = consoleAcc.get(l.account)
    rows.push({
      section: l.section, account: l.account, estimated: c?.estimated ?? false, payslipMonths: c?.payslipMonths, inConsole: !!c, inIdit: true, consoleSection: c?.section ?? null,
      cells: Array.from({ length: 12 }, (_, i) => cmpCell(c?.months[i] ?? 0, ag(l.amounts[i]))), total: cmpCell(c?.total ?? 0, ag(l.total)),
      items: c?.items ?? Array.from({ length: 12 }, () => []),
    })
  }
  for (const a of consoleAcc.values()) {
    if (iditByAcc.has(a.account)) continue
    rows.push({
      section: a.section, account: a.account, estimated: a.estimated, payslipMonths: a.payslipMonths, inConsole: true, inIdit: false, consoleSection: a.section,
      cells: a.months.map((v) => cmpCell(v, has ? 0 : null)), total: cmpCell(a.total, has ? 0 : null), items: a.items,
    })
  }
  const names = sectionOrder([...new Set(rows.map((r) => r.section))])
  const iditSectionTotal = (name: string) => (idit ?? []).find((l) => l.kind === 'section_total' && l.section === name)
  const sections: CmpSection[] = names.map((name) => {
    const rs = rows.filter((r) => r.section === name).sort((a, b) => (a.inIdit === b.inIdit ? 0 : a.inIdit ? -1 : 1))
    const st = iditSectionTotal(name)
    const cells = Array.from({ length: 12 }, (_, i) => {
      const c = sum(rs.map((r) => r.cells[i].console))
      const iv = !has ? null : st ? Math.abs(ag(st.amounts[i])) : sum(rs.map((r) => r.cells[i].idit ?? 0))
      return cmpCell(c, iv)
    })
    const total = cmpCell(sum(rs.map((r) => r.total.console)), !has ? null : st ? Math.abs(ag(st.total)) : sum(rs.map((r) => r.total.idit ?? 0)))
    return { name, income: isIncomeSection(name), rows: rs, cells, total }
  })
  const pick = (inc: boolean) => Array.from({ length: 12 }, (_, i) => {
    const ss = sections.filter((s) => s.income === inc)
    return cmpCell(sum(ss.map((s) => s.cells[i].console)), has ? sum(ss.map((s) => s.cells[i].idit ?? 0)) : null)
  })
  const income = pick(true), expenses = pick(false)
  const netLine = (idit ?? []).find((l) => l.kind === 'net')
  const net = income.map((x, i) => cmpCell(x.console - expenses[i].console, !has ? null : netLine ? ag(netLine.amounts[i]) : (x.idit ?? 0) - (expenses[i].idit ?? 0)))
  const tot = (cells: CmpCell[], printed?: number) => { const t = ytd(cells, 11); return printed === undefined ? t : cmpCell(t.console, printed) }
  return { sections, income, expenses, net, totals: { income: tot(income), expenses: tot(expenses), net: tot(net, netLine && has ? ag(netLine.total) : undefined) } }
}

// ── the likely reason of a difference ──
export type ReasonCtx = {
  year: number
  /** recon: business movements still without a document (agorot incl. VAT), by month 'YYYY-MM' */
  missing: { id: string; date: string; merchant: string; amount: number }[]
  /** Paperless "ingested" forwards (sent to the inbox, still in the pending queue — documents.search does not return them) */
  pending: { date: string; subject: string }[]
  vatBp: number
}
const fmtShekel = (a: number) => `₪${Math.round(Math.abs(a) / 100).toLocaleString('en-US')}`
const MONTH_NAME = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(FLAG_ABS_AG, Math.abs(b) * FLAG_PCT)

export function diffReasons(cmp: Comparison, row: CmpRow, m: number, ctx: ReasonCtx): Reason[] {
  const cell = row.cells[m]
  if (!cell.flagged) return []
  // Repair 80: a payslip month is not an estimate — the difference is a payslip version (a correction עידית has not
  // booked yet, or a reprint with other numbers)
  const slip = !!row.payslipMonths?.[m]
  if (slip) row = { ...row, estimated: false }
  const out: Reason[] = []
  const d = cell.diff
  // timing: the opposite difference in a neighbouring month of the same account
  for (const n of [m - 1, m + 1]) {
    if (n < 0 || n > 11) continue
    const o = row.cells[n]
    if (o.flagged && Math.sign(o.diff) === -Math.sign(d) && near(-o.diff, d)) {
      out.push({ kind: 'timing', text: `תזמון: אותו סכום מופיע ב${MONTH_NAME[n]} ${d > 0 ? 'אצל עידית' : 'בקונסול'} — מסמך שנרשם בחודש סמוך` })
      break
    }
  }
  // mapping: an account that exists on one side only, or another account of the same month that offsets the difference
  // (an estimated payroll row is never paired — its difference is the estimate, not a mapping)
  const base = (a: string) => a.split(' - ')[0]
  const others = row.estimated ? [] : cmp.sections.flatMap((s) => s.rows)
    .filter((r) => r !== row && !r.estimated && r.cells[m].flagged && Math.sign(r.cells[m].diff) === -Math.sign(d) && near(-r.cells[m].diff, d))
    .sort((a, b) => Number(base(b.account) === base(row.account)) - Number(base(a.account) === base(row.account)))
  if (others.length) out.push({ kind: 'mapping', text: `מיפוי: הסכום מופיע ${d > 0 ? 'אצל עידית' : 'בקונסול'} תחת "${others[0].account}"` })
  else if (!row.inIdit) out.push({ kind: 'mapping', text: 'מיפוי: החשבון לא קיים בדוח של עידית' })
  else if (!row.inConsole && !row.estimated) out.push({ kind: 'mapping', text: 'מיפוי: אין בקונסול מסמך עם התגית הזו' })
  else if (row.consoleSection && row.consoleSection !== row.section) out.push({ kind: 'mapping', text: `מיפוי: בקונסול החשבון ממופה לסעיף "${row.consoleSection}"` })
  if (slip) out.push({ kind: 'payslip', text: `${PAYSLIP_LABEL}: הקונסול מציג את התלוש האחרון שהתקבל — כנראה תלוש מתוקן שעוד לא נרשם אצל עידית (או שהיא רשמה גרסה אחרת)` })
  if (row.estimated) out.push({ kind: 'estimated', text: `מקור משוער: ${ESTIMATED_LABEL} — סכומי ברוטו אצל עידית מתלוש השכר` })
  if (d < 0 && !row.estimated && !slip && !isIncomeSection(row.section)) {
    // עידית has more: a document the console does not see yet
    const ym = `${ctx.year}-${String(m + 1).padStart(2, '0')}`
    const pend = ctx.pending.filter((p) => p.date.startsWith(ym))
    if (pend.length) out.push({ kind: 'pending', text: `ממתין בתור פייפרלס: ${pend.length} מסמכים שהועברו בחודש ועדיין לא מופיעים בחיפוש` })
    const miss = ctx.missing.filter((x) => x.date.startsWith(ym))
    const exVat = (a: number) => Math.round((a * 10000) / (10000 + ctx.vatBp))
    const match = miss.find((x) => near(exVat(x.amount), -d) || near(x.amount, -d))
    if (match) out.push({ kind: 'missing_invoice', text: `חסרה חשבונית: ${match.merchant} ${fmtShekel(match.amount)} (${match.date.slice(8, 10)}/${match.date.slice(5, 7)})`, link: `/cashflow?tab=recon&rm=${ym}` })
    else if (miss.length) out.push({ kind: 'missing_invoice', text: `חסרות חשבוניות: ${miss.length} תנועות בחודש ללא מסמך (${fmtShekel(miss.reduce((s, x) => s + x.amount, 0))})`, link: `/cashflow?tab=recon&rm=${ym}` })
  }
  if (d > 0 && row.inIdit && !row.estimated && !slip && !out.some((r) => r.kind === 'timing' || r.kind === 'mapping')) out.push({ kind: 'idit_missing', text: 'יש בקונסול מסמך שעדיין לא נרשם אצל עידית (או נרשם בסכום אחר)' })
  if (!out.length) out.push({ kind: 'unknown', text: 'לא נמצא הסבר אוטומטי' })
  return out
}

// ── cash view ──
export const CASH_EXCLUDED_CATEGORIES = ['הלוואות (החזר קרן)', 'חיסכון/קרן כספית', 'פרטי בכרטיס העסקי']
export const CASH_INCOME_ACCOUNT = 'הכנסות שנגבו (לפני מע"מ)'
export const CASH_SECTION = 'תשלומים בפועל'
export const isVatPayment = (m: PnlMovement) => /מע"?מ|מעמ/.test(m.description) && m.category === 'מסים ורשויות'

/** collected income (paid billing events, before VAT, by payment date) vs actual payments by category: bank by its date,
 *  card by its charge date; excluded: card settlements (the card lines are counted), transfers, loan principal, savings,
 *  private, owner withdrawals, VAT payments (income is before VAT) */
export function buildCashPnl(input: { year: number; paid: PnlPaidEvent[]; movements: PnlMovement[]; ownerIds: Set<string> }): PnlReport {
  const { year } = input
  const accounts = new Map<string, PnlAccount>()
  const acc = (section: string, account: string) => {
    const k = `${section}|${account}`
    if (!accounts.has(k)) accounts.set(k, { section, account, estimated: false, months: zeros(), total: 0, items: Array.from({ length: 12 }, () => []) })
    return accounts.get(k)!
  }
  const add = (a: PnlAccount, m: number, it: PnlItem) => { a.months[m] += it.amount; a.total += it.amount; a.items[m].push(it) }
  for (const e of input.paid) {
    const m = monthIdx(e.payment_date, year)
    if (m >= 0) add(acc(INCOME_SECTION, CASH_INCOME_ACCOUNT), m, { kind: 'event', id: e.id, date: e.payment_date, label: e.client_name ?? '—', detail: 'תשלום שהתקבל', amount: e.amount })
  }
  for (const mv of input.movements) {
    if (mv.kind !== 'spend' || mv.amount <= 0) continue
    if (mv.category && CASH_EXCLUDED_CATEGORIES.includes(mv.category)) continue
    if (input.ownerIds.has(mv.id) || isVatPayment(mv)) continue
    const date = mv.source === 'bank' ? mv.txn_date : mv.charge_date || mv.txn_date
    const m = monthIdx(date, year)
    if (m < 0) continue
    add(acc(CASH_SECTION, mv.category ?? 'לא משויך'), m, { kind: 'movement', id: mv.id, date, label: mv.description, detail: mv.source === 'bank' ? 'בנק' : 'כרטיס', amount: mv.amount })
  }
  return assemble(year, [...accounts.values()])
}
