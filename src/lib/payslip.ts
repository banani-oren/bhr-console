// Repair 80 — עידית's payroll PDFs (מיכפל) → numbers (pure; shared with pnl-sync by sync:edge; `npm run test:payroll`).
// Input = the positioned runs of the PDF (pdfItems.ts → pdfRuns: one item per drawn cell, text in logical order).
//   classifyPayrollPdf  — 'payslip' (תלוש שכר) · 'pension' (דוח לקופות גמל) · 'other'
//   parsePayslips       — one result per page = per employee: month, name, employee number, gross (סה"כ תשלומים),
//                         mandatory + optional deductions, net paid (לתשלום), employer costs (ב.לאומי מעסיק · גמל מעסיק =
//                         pension incl. severance · לפיצ. · any other "… מעסיק" line). VALIDATED: gross − deductions = net (±₪1).
//   parsePensionReport  — per fund page × employee: salary, employee / employer / severance contributions, total. VALIDATED.
// PRIVACY: only the fields below ever leave this module — never ID numbers (ת"ז), bank details, addresses or free text.
import type { PdfItem } from './pdfItems'

export const PAYROLL_PARSER_VERSION = 1
export const TOLERANCE_AG = 100 // ±₪1

export type PayslipParsed = {
  ok: boolean
  error: string | null
  month: string | null // YYYY-MM-01 (the work month)
  employeeName: string | null // as printed ("פולק נועה")
  employeeNo: string | null // the payroll's employee number ("0003") — not an ID number
  gross: number // agorot — סה"כ תשלומים
  deductions: number // agorot — ניכויי חובה + ניכויי רשות
  net: number // agorot — לתשלום (net paid)
  employerBl: number // ב.לאומי מעסיק
  employerPension: number // גמל מעסיק − לפיצ. (תגמולים)
  employerSeverance: number // לפיצ.
  employerStudyFund: number // קרן השתלמות / קה"ל מעסיק
  employerOther: number // any other "… מעסיק" amount
  employerOtherLabels: string[]
  finalPayslip: boolean // termination signs: פדיון חופש / פיצויים paid / תאריך עזיבה
}
export type PensionLine = { month: string; fund: string; employeeName: string; employeeNo: string; salary: number; employee: number; employer: number; severance: number; total: number }
export type PensionParsed = { ok: boolean; error: string | null; month: string | null; lines: PensionLine[] }

/** "1,038.51" / "1038.51" / ".00" / "-12.50" → agorot; anything else → null */
export function amountAg(s: string): number | null {
  const t = s.trim().replace(/,/g, '')
  if (!/^-?\d*\.\d{2}$|^-?\d+$/.test(t)) return null
  const neg = t.startsWith('-')
  const [i, d = ''] = t.replace('-', '').split('.')
  const v = Number(i || '0') * 100 + Number((d + '00').slice(0, 2))
  return neg ? -v : v
}
const norm = (s: string) => s.replace(/["'׳״`]/g, '').replace(/\s+/g, ' ').trim()

type Row = { y: number; items: PdfItem[] }
function rowsOf(items: PdfItem[], tol = 2.5): Row[] {
  const rows: Row[] = []
  for (const it of [...items].sort((a, b) => b.y - a.y)) {
    const r = rows.find((x) => Math.abs(x.y - it.y) <= tol)
    if (r) r.items.push(it); else rows.push({ y: it.y, items: [it] })
  }
  for (const r of rows) r.items.sort((a, b) => b.x - a.x)
  return rows
}
const pagesOf = (items: PdfItem[]) => [...new Set(items.map((i) => i.page))].sort((a, b) => a - b).map((p) => items.filter((i) => i.page === p))
const textOf = (items: PdfItem[]) => items.map((i) => i.str).join(' ')

export function classifyPayrollPdf(items: PdfItem[]): 'payslip' | 'pension' | 'other' {
  const t = norm(textOf(items))
  if (/דוח לקופות גמל/.test(t)) return 'pension'
  if (/תלוש שכר לחודש/.test(t) && /סהכ תשלומים/.test(t)) return 'payslip'
  return 'other'
}

/** the number drawn immediately to the LEFT of a label on its row (the next run must be a number) */
function valueLeftOf(rows: Row[], label: RegExp, opts: { minX?: number; maxX?: number } = {}): number | null {
  for (const r of rows) {
    const idx = r.items.findIndex((i) => label.test(norm(i.str)) && (opts.minX === undefined || i.x >= opts.minX) && (opts.maxX === undefined || i.x <= opts.maxX))
    if (idx < 0) continue
    const next = r.items[idx + 1]
    const v = next ? amountAg(next.str) : null
    if (v !== null) return v
  }
  return null
}
/** סה"כ תשלומים = the total in the "התשלום" column (the row may also carry the "שווי למס" total — e.g. gifts — which is
 *  taxable value, not pay, and is left of the label too) */
function grossOf(rows: Row[]): number | null {
  const head = rows.find((r) => r.items.some((i) => norm(i.str) === 'תאור התשלום'))
  const payCol = head?.items.find((i) => norm(i.str) === 'התשלום')
  const dedCol = head?.items.find((i) => /^נ(י)?כויי חובה$/.test(norm(i.str)))
  const row = rows.find((r) => r.items.some((i) => norm(i.str) === 'סהכ תשלומים'))
  if (!row) return null
  const label = row.items.find((i) => norm(i.str) === 'סהכ תשלומים')!
  if (!payCol) return valueLeftOf([row], /^סהכ תשלומים$/)
  const cands = row.items.filter((i) => i.x < label.x && (!dedCol || i.x > dedCol.x + 20) && amountAg(i.str) !== null)
  if (!cands.length) return null
  cands.sort((a, b) => Math.abs(a.x - payCol.x) - Math.abs(b.x - payCol.x))
  return Math.abs(cands[0].x - payCol.x) <= 45 ? amountAg(cands[0].str) : null
}
const monthFrom = (s: string): string | null => {
  const m = /(\d{1,2})\s*\/\s*(\d{4})/.exec(s)
  if (!m) return null
  const mm = Number(m[1])
  return mm >= 1 && mm <= 12 ? `${m[2]}-${String(mm).padStart(2, '0')}-01` : null
}
const bad = (error: string): PayslipParsed => ({ ok: false, error, month: null, employeeName: null, employeeNo: null, gross: 0, deductions: 0, net: 0, employerBl: 0, employerPension: 0, employerSeverance: 0, employerStudyFund: 0, employerOther: 0, employerOtherLabels: [], finalPayslip: false })

export function parsePayslipPage(items: PdfItem[]): PayslipParsed {
  const rows = rowsOf(items)
  const all = items.map((i) => norm(i.str))
  const title = all.find((s) => /תלוש שכר לחודש/.test(s))
  const month = title ? monthFrom(title) : null
  if (!month) return bad('לא נמצא חודש התלוש')
  // the employee's name = the first run under "לכבוד" on the right half of the page
  const to = items.find((i) => norm(i.str) === 'לכבוד')
  const nameRun = to ? items.filter((i) => i.page === to.page && i.y < to.y - 3 && i.y > to.y - 30 && i.x > 300).sort((a, b) => b.y - a.y)[0] : undefined
  const employeeName = nameRun ? nameRun.str.replace(/\d+/g, '').replace(/\s+/g, ' ').trim() || null : null
  const noRun = all.find((s) => /^מספר העובד:?\s*\d+$/.test(s))
  const employeeNo = noRun ? (/(\d+)$/.exec(noRun)?.[1] ?? null) : null
  if (!employeeName) return { ...bad('לא נמצא שם העובד'), month }
  const gross = grossOf(rows)
  const mandatory = valueLeftOf(rows, /^נכויי חובה$|^ניכויי חובה$/)
  const optional = valueLeftOf(rows, /^נכויי רשות$|^ניכויי רשות$/) ?? 0
  const netPay = valueLeftOf(rows, /^לתשלום$/)
  const netSalary = valueLeftOf(rows, /^שכר נטו$/)
  const base = { month, employeeName, employeeNo }
  if (gross === null || netPay === null) return { ...bad('לא נמצאו ברוטו / נטו לתשלום'), ...base }
  const deductions = (mandatory ?? 0) + optional
  // employer lines live in the "נתונים נוספים" block: "<label> מעסיק" + amount
  const employerBl = valueLeftOf(rows, /^ב\.?\s?לאומי מעסיק$/) ?? 0
  const gemel = valueLeftOf(rows, /^גמל מעסיק$/) ?? 0
  const severance = valueLeftOf(rows, /^לפיצ/) ?? 0
  const study = valueLeftOf(rows, /השתלמות.*מעסיק|קהל.*מעסיק|קה"ל.*מעסיק/) ?? 0
  const otherLabels: string[] = []
  let other = 0
  for (const r of rows) for (let k = 0; k < r.items.length - 1; k++) {
    const l = norm(r.items[k].str)
    if (!/מעסיק|מעביד/.test(l) || /לאומי|גמל|השתלמות|קהל|לפיצ/.test(l)) continue
    const v = amountAg(r.items[k + 1].str)
    if (v !== null && v !== 0) { other += v; otherLabels.push(l) }
  }
  const text = norm(textOf(items))
  const finalPayslip = /פדיון חופש|תאריך עזיבה|ת\.? עזיבה|פיצויי פיטורין|מענק פרישה/.test(text)
  const p: PayslipParsed = {
    ok: true, error: null, ...base, gross, deductions, net: netPay, employerBl,
    employerPension: Math.max(0, gemel - severance), employerSeverance: severance, employerStudyFund: study, employerOther: other,
    employerOtherLabels: otherLabels, finalPayslip,
  }
  const checks: string[] = []
  if (Math.abs(gross - deductions - netPay) > TOLERANCE_AG) checks.push(`ברוטו ${fmt(gross)} − ניכויים ${fmt(deductions)} ≠ נטו לתשלום ${fmt(netPay)}`)
  if (netSalary !== null && Math.abs(netSalary - optional - netPay) > TOLERANCE_AG) checks.push(`שכר נטו ${fmt(netSalary)} − ניכויי רשות ${fmt(optional)} ≠ לתשלום ${fmt(netPay)}`)
  if (gross <= 0) checks.push('ברוטו אפס')
  if (checks.length) return { ...p, ok: false, error: `לא נקלט — סכומים לא תואמים: ${checks.join(' · ')}` }
  return p
}
const fmt = (ag: number) => `₪${(ag / 100).toFixed(2)}`

/** every page of a payslip PDF (a "לעובדים מרשימה" PDF holds one page per employee) */
export function parsePayslips(items: PdfItem[]): PayslipParsed[] {
  return pagesOf(items).filter((pg) => classifyPayrollPdf(pg) === 'payslip').map(parsePayslipPage)
}

// ── דוח לקופות גמל ──
const PENSION_COLS = ['salary', 'empTag', 'empAka', 'empOther', 'erTag', 'erSev', 'erAka', 'erOther', 'total'] as const
export function parsePensionReport(items: PdfItem[]): PensionParsed {
  const lines: PensionLine[] = []
  const errors: string[] = []
  let month: string | null = null
  for (const pg of pagesOf(items)) {
    if (classifyPayrollPdf(pg) !== 'pension') continue
    const rows = rowsOf(pg)
    const all = pg.map((i) => norm(i.str))
    const m = monthFrom(all.find((s) => /חודש משכורת/.test(s)) ?? '')
    if (!m) { errors.push('לא נמצא חודש הדוח'); continue }
    month ??= m
    const fundRow = rows.find((r) => r.items.some((i) => /^הקופה/.test(norm(i.str))))
    // "מספר הקופה: 008 - מור פנסיה ח.פ.: … קוד באוצר: …" → "מור פנסיה"
    const fi = fundRow?.items ?? []
    const dash = fi.findIndex((i) => i.str.trim() === '-')
    const stop = fi.findIndex((i, k) => k > dash && /^ח\.?פ/.test(i.str.trim()))
    const fund = dash >= 0 ? fi.slice(dash + 1, stop > dash ? stop : undefined).map((i) => i.str.trim()).join(' ').trim() : ''
    const head = rows.find((r) => r.items.some((i) => norm(i.str) === 'מספר ושם העובד'))
    if (!head) { errors.push('לא נמצאה כותרת הטבלה'); continue }
    // column x-centres in print order (right → left): שכר · עובד (תגמולים, א.כ.ע, שונות) · מעסיק (תגמולים, פיצויים, א.כ.ע, שונות) · סה"כ
    const hx = head.items.filter((i) => /^(שכר|תגמולים|אכע|א\.כ\.ע|שונות|פיצויים|סהכ)$/.test(norm(i.str))).map((i) => i.x)
    if (hx.length !== PENSION_COLS.length) { errors.push('מבנה עמודות לא מוכר'); continue }
    const colOf = (x: number) => { let best = 0; for (let k = 1; k < hx.length; k++) if (Math.abs(hx[k] - x) < Math.abs(hx[best] - x)) best = k; return PENSION_COLS[best] }
    for (const r of rows) {
      if (r.y >= head.y) continue
      const first = r.items[0]
      const no = first && /^\d{3,5}$/.test(first.str.trim()) ? first.str.trim() : null
      if (!no) continue // the "סך הכל" row starts with "0001 סך הכל:" (one run)
      const name = (r.items[1]?.str ?? '').replace(/\d+/g, '').trim()
      const v: Record<string, number> = {}
      for (const it of r.items.slice(2)) { const a = amountAg(it.str); if (a !== null) v[colOf(it.x)] = (v[colOf(it.x)] ?? 0) + a }
      const line: PensionLine = {
        month: m, fund, employeeName: name, employeeNo: no, salary: v.salary ?? 0,
        employee: (v.empTag ?? 0) + (v.empAka ?? 0) + (v.empOther ?? 0), employer: (v.erTag ?? 0) + (v.erAka ?? 0) + (v.erOther ?? 0),
        severance: v.erSev ?? 0, total: v.total ?? 0,
      }
      if (Math.abs(line.employee + line.employer + line.severance - line.total) > TOLERANCE_AG) errors.push(`${name}: סכום ההפרשות ≠ סה"כ`)
      lines.push(line)
    }
  }
  if (!lines.length && !errors.length) errors.push('לא נמצאו שורות')
  return { ok: errors.length === 0, error: errors.length ? `לא נקלט — ${errors.slice(0, 3).join(' · ')}` : null, month, lines }
}

// ── employees ──
export type Person = { id: string; full_name: string; status?: string | null }
const words = (s: string) => norm(s).split(' ').filter((w) => w.length >= 2)
/** the console person whose full name has the SAME words as the printed name (order-free: "פולק נועה" = "נועה פולק");
 *  else the person whose first name is a word of the printed name, when exactly one does. null = לא משויך. */
export function matchEmployee(printed: string, people: Person[]): Person | null {
  const pw = new Set(words(printed))
  if (!pw.size) return null
  const full = people.filter((p) => { const w = words(p.full_name); return w.length > 0 && w.every((x) => pw.has(x)) })
  if (full.length === 1) return full[0]
  const first = people.filter((p) => { const w = words(p.full_name); return w.length > 0 && pw.has(w[0]) })
  return first.length === 1 ? first[0] : null
}
/** the key of an employee across months: the matched person, else the printed name's words sorted */
export const employeeKey = (printed: string, person: Person | null) => (person ? `p:${person.id}` : `n:${words(printed).sort().join(' ')}`)
/** Oren himself is self-employed — never payroll, even if a payslip-like document appears */
export const isOwner = (printed: string) => { const w = new Set(words(printed)); return w.has('אורן') && w.has('בנני') }

/** a payslip of the same employee + month: identical numbers = the same slip (sent twice); different = a correction */
export const samePayslip = (a: Pick<PayslipParsed, 'gross' | 'net' | 'deductions' | 'employerBl' | 'employerPension' | 'employerSeverance'>, b: typeof a) =>
  a.gross === b.gross && a.net === b.net && a.deductions === b.deductions && a.employerBl === b.employerBl && a.employerPension === b.employerPension && a.employerSeverance === b.employerSeverance
