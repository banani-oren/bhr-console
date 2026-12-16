// Repair 78 — עידית's "דוח רווח והפסד לפי חודשים - BANANI HR" (ארדני) → structured lines (pure; shared with pnl-sync by
// sync:edge; `npm run test:pnl`). Input = the positioned text items of the PDF (pdfItems.ts). Layout-driven, not
// order-driven: the header row gives the x-centre of every month column (ינו' … דצמ') + סה"כ; every number of a row is put
// in the nearest column; the row's text (right to left) is its label. Rows are classified as section header / line /
// section total / net profit, and the report is VALIDATED: Σ lines of a section = its printed total (each month + the
// total), income − Σ expense sections = the printed net. Any failure → status 'mismatch' with the reasons in Hebrew.
import type { PdfItem } from './pdfItems'

export const PARSER_VERSION = 1
export const INCOME_SECTION = 'הכנסות'
/** עידית's section titles in report order (a parsed report may add others — they are kept as printed) */
export const KNOWN_SECTIONS = ['הכנסות', 'עלות המכירות והשירותים', 'שכר עבודה', 'הוצאות הנהלה וכלליות', 'הוצאות אחזקת רכב', 'הוצאות מימון', 'הכנסות אחרות']
const MONTHS: string[][] = [['ינו', 'ינואר'], ['פבר', 'פברואר'], ['מרץ', 'מרס'], ['אפר', 'אפריל'], ['מאי'], ['יוני'], ['יולי'], ['אוג', 'אוגוסט'], ['ספט', 'ספטמבר'], ['אוק', 'אוקטובר'], ['נוב', 'נובמבר'], ['דצמ', 'דצמבר']]

export type IditLine = { line_no: number; section: string; account: string; kind: 'line' | 'section_total' | 'net'; amounts: number[]; total: number }
export type IditCheck = { what: string; ok: boolean; printed: number; computed: number; month: number | null }
export type IditParsed = {
  status: 'ok' | 'mismatch' | 'parse_error'
  error: string | null
  taxYear: number | null
  asOf: string | null
  lines: IditLine[]
  checks: IditCheck[]
}

/** strip quotes / geresh / spaces — "ינו'" → "ינו", "סה"כ" → "סהכ" */
export const normHe = (s: string) => s.replace(/[\s'"׳״`.:()\-–]/g, '')
const rev = (s: string) => [...s].reverse().join('')
const isHebrew = (s: string) => /[֐-׿]/.test(s)

const NUM_RE = /^\(?[-−]?₪?\d{1,3}(,\d{3})*(\.\d+)?[-−]?\)?$|^\(?[-−]?₪?\d+(\.\d+)?[-−]?\)?$/
/** "1,234" → 1234 · "(1,234)" / "-1,234" / "1,234-" → −1234 · not a number → null */
export function parseAmount(s: string): number | null {
  const t = s.trim().replace(/‎|‏/g, '')
  if (!NUM_RE.test(t)) return null
  const neg = /^\(.*\)$/.test(t) || /[-−]/.test(t)
  const v = Number(t.replace(/[()\-−₪,]/g, ''))
  if (!Number.isFinite(v)) return null
  return neg ? -v : v
}

type Row = { page: number; y: number; items: PdfItem[] }
/** items → rows (same page, |Δy| ≤ tol), top to bottom; each row's items right to left */
export function toRows(items: PdfItem[], tol = 2.5): Row[] {
  const rows: Row[] = []
  const sorted = [...items].sort((a, b) => a.page - b.page || b.y - a.y)
  for (const it of sorted) {
    const r = rows.find((x) => x.page === it.page && Math.abs(x.y - it.y) <= tol)
    if (r) r.items.push(it); else rows.push({ page: it.page, y: it.y, items: [it] })
  }
  for (const r of rows) r.items.sort((a, b) => b.x - a.x)
  return rows
}

/** a text run that holds several numbers ("1,200 3,400") → one pseudo item per number, its width split by characters */
function splitRun(it: PdfItem): PdfItem[] {
  const parts = it.str.trim().split(/\s+/)
  if (parts.length < 2 || !parts.every((p) => parseAmount(p) !== null)) return [it]
  const total = it.str.length || 1
  let off = 0
  const out: PdfItem[] = []
  for (const p of it.str.split(/(\s+)/)) {
    const w = (p.length / total) * it.w
    if (p.trim()) out.push({ ...it, str: p, x: it.x + off, w })
    off += w
  }
  return out
}

const monthOf = (s: string): number | null => {
  const n = normHe(s), r = normHe(rev(s))
  for (let m = 0; m < 12; m++) if (MONTHS[m].some((t) => n === t || r === t || n.startsWith(t) && n.length <= t.length + 1)) return m
  return null
}
const isTotalWord = (s: string) => { const n = normHe(s); return n === 'סהכ' || normHe(rev(s)) === 'סהכ' }

type Columns = { months: number[]; total: number | null }
function headerOf(r: Row): Columns | null {
  const months: number[] = Array(12).fill(NaN)
  let total: number | null = null
  for (const it of r.items) {
    const c = it.x + it.w / 2
    const m = monthOf(it.str)
    if (m !== null && Number.isNaN(months[m])) months[m] = c
    else if (isTotalWord(it.str)) total = c
  }
  return months.filter((x) => !Number.isNaN(x)).length >= 10 ? { months, total } : null
}

/** "ה כ נ ס ו ת" (a title printed letter-spaced) → "הכנסות" */
export const collapseSpaced = (s: string) => (/^(\S )+\S$/.test(s) ? s.replace(/ /g, '') : s)
/** the row's text label, right to left; a run extracted in visual order (reversed Hebrew) is turned back */
function labelOf(items: PdfItem[]): string {
  return items.filter((i) => parseAmount(i.str) === null).map((i) => collapseSpaced(i.str.trim())).filter(Boolean).join(' ')
    .replace(/\)([^()]*)\(/g, '($1)').replace(/\s+/g, ' ').trim()
}

const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol
const r2 = (x: number) => Math.round(x * 100) / 100

export function parseIditPnl(items: PdfItem[], opts: { fallbackYear?: number | null; fallbackAsOf?: string | null } = {}): IditParsed {
  const fail = (error: string): IditParsed => ({ status: 'parse_error', error, taxYear: opts.fallbackYear ?? null, asOf: opts.fallbackAsOf ?? null, lines: [], checks: [] })
  if (!items.length) return fail('לא נמצא טקסט בקובץ (PDF סרוק?)')
  const rows = toRows(items)
  // header rows (repeated on every page) → the column centres of the page
  const colsByPage = new Map<number, Columns>()
  let headerSeen = false
  const headerRows = new Set<Row>()
  for (const r of rows) { const h = headerOf(r); if (h) { headerSeen = true; headerRows.add(r); if (!colsByPage.has(r.page)) colsByPage.set(r.page, h) } }
  if (!headerSeen) return fail('לא נמצאה שורת כותרת עם חודשי השנה (ינו׳ … דצמ׳)')
  // tax year + report date from the text above the first header
  const allText = rows.map((r) => r.items.map((i) => i.str).join(' ')).join('\n')
  const yearM = /שנת\s*ה?מס\s*:?\s*(20\d\d)/.exec(allText) ?? /(20\d\d)\s*:?\s*ה?מס\s*שנת/.exec(allText) ?? /\b0?1\/(20\d\d)\b/.exec(allText)
  const taxYear = yearM ? Number(yearM[1]) : opts.fallbackYear ?? null
  const dates = [...allText.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(20\d\d)\b/g)].map((m) => `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`)
  const asOf = dates.sort().at(-1) ?? opts.fallbackAsOf ?? null

  // page furniture: rows above the page's column header (business, page no., title, date) and text-only rows that repeat
  // at the same height on several pages or sit below the last numbered row of the last page (the accountant's footer)
  const headerY = new Map<number, number>()
  for (const r of headerRows) if (!headerY.has(r.page) || r.y > headerY.get(r.page)!) headerY.set(r.page, r.y)
  const textKey = (r: Row) => `${Math.round(r.y)}|${r.items.map((i) => i.str.trim()).join(' ')}`
  const pagesOf = new Map<string, Set<number>>()
  for (const r of rows) { const k = textKey(r); if (!pagesOf.has(k)) pagesOf.set(k, new Set()); pagesOf.get(k)!.add(r.page) }
  const lastPage = Math.max(...rows.map((r) => r.page))
  const numericYs = rows.filter((r) => r.page === lastPage && r.items.some((i) => parseAmount(i.str) !== null) && !headerRows.has(r)).map((r) => r.y)
  const lastNumericY = numericYs.length ? Math.min(...numericYs) : -Infinity
  const isFurniture = (r: Row) => {
    const hy = headerY.get(r.page)
    if (hy !== undefined && r.y >= hy - 0.5) return true
    if (hy === undefined && !colsByPage.size) return true
    if ((pagesOf.get(textKey(r))?.size ?? 0) > 1) return true
    return r.page === lastPage && r.y < lastNumericY
  }

  const lines: IditLine[] = []
  let section: string | null = null
  let lastCols: Columns | null = null
  for (const r of rows) {
    if (headerRows.has(r)) { lastCols = colsByPage.get(r.page) ?? lastCols; continue }
    if (isFurniture(r)) continue
    const cols = colsByPage.get(r.page) ?? lastCols
    if (!cols) continue
    const runs = r.items.flatMap(splitRun)
    const nums = runs.filter((i) => parseAmount(i.str) !== null)
    const label = labelOf(runs)
    if (!nums.length) {
      if (label && isHebrew(label)) section = label
      continue
    }
    const amounts = Array(12).fill(0) as number[]
    let total: number | null = null
    let monthCells = 0
    for (const n of nums) {
      const c = n.x + n.w / 2
      const v = parseAmount(n.str)!
      let best = -1, bestD = Infinity
      cols.months.forEach((mx, i) => { if (!Number.isNaN(mx) && Math.abs(mx - c) < bestD) { bestD = Math.abs(mx - c); best = i } })
      const dTot = cols.total != null ? Math.abs(cols.total - c) : Infinity
      if (dTot < bestD) total = v; else if (best >= 0) { amounts[best] = r2(amounts[best] + v); monthCells++ }
    }
    const sum = r2(amounts.reduce((s, v) => s + v, 0))
    const isNet = /רווח|הפסד/.test(label) && /נקי/.test(label)
    // a labelled subtotal with no months (e.g. "רווח גולמי") is printed for reading only — not a line
    if (!isNet && label && monthCells === 0) continue
    if (!isNet && /^רווח/.test(label)) continue
    const kind: IditLine['kind'] = isNet ? 'net'
      : (!label || /^סה.?כ/.test(normHe(label)) || /^סה.?כ/.test(label)) ? 'section_total' : 'line'
    lines.push({ line_no: lines.length + 1, section: kind === 'net' ? 'רווח (הפסד) נקי' : section ?? '', account: kind === 'net' ? 'רווח (הפסד) נקי' : kind === 'section_total' ? `סה"כ ${section ?? ''}`.trim() : label, kind, amounts, total: total ?? sum })
  }
  if (!lines.some((l) => l.kind === 'line')) return fail('לא נמצאו שורות חשבון בדוח')

  // ── validation ──
  const checks: IditCheck[] = []
  const sections = [...new Set(lines.filter((l) => l.kind === 'line').map((l) => l.section))]
  const totalOf = new Map<string, IditLine>()
  for (const s of sections) {
    const ls = lines.filter((l) => l.section === s && l.kind === 'line')
    const st = lines.find((l) => l.section === s && l.kind === 'section_total')
    const tol = Math.max(1, Math.ceil(ls.length / 2))
    for (const l of ls) checks.push({ what: `${s} · ${l.account}: סכום החודשים = סה"כ`, ok: close(r2(l.amounts.reduce((a, b) => a + b, 0)), l.total, Math.max(1, 6)), printed: l.total, computed: r2(l.amounts.reduce((a, b) => a + b, 0)), month: null })
    if (!st) { if (ls.length > 1) checks.push({ what: `${s}: לא נמצאה שורת סיכום`, ok: false, printed: 0, computed: 0, month: null }); continue }
    totalOf.set(s, st)
    for (let m = 0; m <= 12; m++) {
      const computed = r2(ls.reduce((a, l) => a + (m === 12 ? l.total : l.amounts[m]), 0))
      const printed = m === 12 ? st.total : st.amounts[m]
      checks.push({ what: `${s}: סכום השורות = סה"כ הסעיף`, ok: close(Math.abs(computed), Math.abs(printed), tol), printed, computed, month: m === 12 ? null : m + 1 })
    }
  }
  const net = lines.find((l) => l.kind === 'net')
  if (!net) checks.push({ what: 'לא נמצאה שורת רווח (הפסד) נקי', ok: false, printed: 0, computed: 0, month: null })
  else {
    const sec = (s: string, m: number) => { const st = totalOf.get(s); const v = st ? (m === 12 ? st.total : st.amounts[m]) : r2(lines.filter((l) => l.section === s && l.kind === 'line').reduce((a, l) => a + (m === 12 ? l.total : l.amounts[m]), 0)); return Math.abs(v) }
    for (let m = 0; m <= 12; m++) {
      const income = sections.filter((s) => isIncomeSection(s)).reduce((a, s) => a + sec(s, m), 0)
      const exp = sections.filter((s) => !isIncomeSection(s)).reduce((a, s) => a + sec(s, m), 0)
      const computed = r2(income - exp), printed = m === 12 ? net.total : net.amounts[m]
      checks.push({ what: 'הכנסות − הוצאות = רווח (הפסד) נקי', ok: close(computed, printed, Math.max(2, sections.length)), printed, computed, month: m === 12 ? null : m + 1 })
    }
  }
  const bad = checks.filter((c) => !c.ok)
  return {
    status: bad.length ? 'mismatch' : 'ok',
    error: bad.length ? `לא נקלט — סכומים לא תואמים: ${bad.slice(0, 3).map((c) => `${c.what}${c.month ? ` (חודש ${c.month})` : ''}: מודפס ${c.printed} · מחושב ${c.computed}`).join(' · ')}${bad.length > 3 ? ` ועוד ${bad.length - 3}` : ''}` : null,
    taxYear, asOf, lines, checks,
  }
}
export const isIncomeSection = (s: string) => /^הכנסות/.test(s.trim())
