// Repair 68 — bank + credit-card statement parsers (pure: no I/O, no dependencies).
// ONE implementation, used by the one-time local import (scripts/r68/import-local.mjs) and by the
// `finance-sync` edge function (copied by scripts/sync-edge-shared.mjs). xlsx files are read by the caller
// (SheetJS) into plain row arrays; the Mizrahi bank export is an HTML table saved as .xls and is parsed here.
//
// PRIVACY (Oren 12/12/2026): only the BUSINESS bank account is imported. The account number is never stored
// and never appears in code — the caller passes the business account's last digits (`businessAccountSuffix`,
// kept in the DB settings row). A file of any other account (or with no recognisable account) is skipped as
// 'private'. Only the last 4 digits of a card are kept.

export type FinSource = 'bank' | 'max' | 'cal' | 'amex'
export type FinKind = 'spend' | 'income' | 'card_settlement' | 'transfer' | 'balance_row'

export type FinMovement = {
  source: FinSource
  /** bank: 'mizrahi-business'; card: last 4 digits */
  account_ref: string
  txn_date: string // YYYY-MM-DD
  /** the day the money leaves the bank (bank rows: the movement date) */
  charge_date: string
  description: string
  merchant_norm: string
  /** agorot; > 0 = money out, < 0 = refund / credit / money in */
  amount_agorot: number
  currency: string
  original_amount_agorot: number | null
  original_currency: string | null
  provider_category: string | null
  kind: FinKind
  dedupe_key: string
  // ── Repair 71: row details (NOT part of the dedupe key; null when the source has no such field) ──
  /** bank "תאריך ערך" */
  value_date?: string | null
  /** bank אסמכתא / Amex מס' שובר */
  reference?: string | null
  /** bank "יתרה בש"ח" after the movement (agorot) — Mizrahi fills it on some rows only */
  balance_after_agorot?: number | null
  /** MAX / Cal "סוג עסקה" (רגילה · הוראת קבע · תשלומים · חיוב חודשי …) */
  txn_type?: string | null
  /** MAX / Cal "הערות" (e.g. "למי: <name>" on a BIT transfer, "תשלום 2 מתוך 3"), Amex "פירוט נוסף" */
  provider_note?: string | null
  /** MAX "שער המרה" (text, as exported) */
  fx_rate?: string | null
  /** MAX "אופן ביצוע ההעסקה" */
  pay_method?: string | null
}

/** Repair 71 — the ONLY thing kept from the PRIVATE account's statement: a fingerprint of each CREDIT (date, amount, אסמכתא).
 *  No description, no balance, no debits, no account number. Used solely to recognise business transfers to the owner. */
export type PrivateCredit = { txn_date: string; amount_agorot: number; reference: string | null }

export type ParsedFile = {
  status: 'ok' | 'private' | 'unparsed' | 'ignored'
  source: FinSource | null
  reason?: string
  movements: FinMovement[]
  /** bank only: "יתרה בחשבון" + its timestamp date */
  balance?: { as_of: string; amount_agorot: number } | null
  /** rows dropped because their card is private (opts.privateCards) */
  privateRows?: number
  /** MAX only: rolling-credit liability snapshots ("יתרת אשראי מתגלגל") */
  rolling?: { card: string; charge_date: string; amount_agorot: number }[]
  /** Repair 71: the private account's credits (fingerprints only) — status stays 'private', movements stay empty */
  privateCredits?: PrivateCredit[]
}

export type Sheet = { name: string; rows: unknown[][] }
export type ParseOpts = {
  businessAccountSuffix: string
  /** last-4 of cards that are NOT business (rows dropped, counted as private). Verified 12/12/2026: MAX 3227 is never debited from the business account. */
  privateCards?: string[]
  /** Repair 71: last digits of the owner's PRIVATE account — its statement yields credit fingerprints only. Empty → skipped whole (as before). */
  privateAccountSuffix?: string | null
}

export const BANK_ACCOUNT_REF = 'mizrahi-business'
export const SOURCE_LABEL: Record<FinSource, string> = { bank: 'בנק', max: 'מקס', cal: 'כאל', amex: 'אמריקן אקספרס' }

// ── text / number / date helpers ────────────────────────────────────────────
const cell = (v: unknown): string => (v === null || v === undefined ? '' : String(v)).replace(/ /g, ' ').replace(/[‎‏‪-‮]/g, '').trim()

/** "1,234.56" / " -87,269.62" / 1234.5 → agorot (string math; no floating point). null when not a number. */
export function toAgorot(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) : null
  let s = cell(v).replace(/[₪$€£,\s]/g, '')
  if (!s) return null
  let neg = false
  if (s.startsWith('-')) { neg = true; s = s.slice(1) } else if (s.endsWith('-')) { neg = true; s = s.slice(0, -1) }
  const m = /^(\d+)(?:\.(\d{1,2})\d*)?$/.exec(s)
  if (!m) return null
  const ag = Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'))
  return neg ? -ag : ag
}

const pad = (n: number) => String(n).padStart(2, '0')
const fullYear = (y: number) => (y < 100 ? 2000 + y : y)
function ymd(y: number, m: number, d: number): string | null {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100)) return null
  return `${y}-${pad(m)}-${pad(d)}`
}
/** dd/mm/yy · dd/mm/yyyy · dd-mm-yyyy · dd.mm.yy · an Excel serial (Cal) → YYYY-MM-DD. */
export function parseDate(v: unknown): string | null {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    // Excel 1900 date system (the 1900 leap-year bug is irrelevant after 1900-03-01)
    const ms = Math.round((v - 25569) * 86400000)
    const d = new Date(ms)
    return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
  }
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/.exec(cell(v))
  return m ? ymd(fullYear(Number(m[3])), Number(m[2]), Number(m[1])) : null
}

/** YYYY-MM-DD + n days (UTC calendar math). */
export function addDays(iso: string, n: number): string {
  const d = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + n))
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** Normalised merchant: lower case, no "(י)", no digits / # / *, single spaces. Used for rules created per merchant. */
export function normalizeMerchant(s: string): string {
  return cell(s)
    .toLowerCase()
    .replace(/\(י\)/g, ' ')
    .replace(/[0-9#*_|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const curr = (v: unknown): string => {
  const s = cell(v)
  if (!s || s === '₪' || s === 'ש"ח' || /ils/i.test(s)) return 'ILS'
  if (s === '$' || /usd/i.test(s)) return 'USD'
  if (s === '€' || /eur/i.test(s)) return 'EUR'
  if (s === '£' || /gbp/i.test(s)) return 'GBP'
  return s.slice(0, 8)
}

/** Assigns `…|n` keys: the n-th identical (source, account, dates, merchant, amount) row of ONE file. Identical exports → identical keys. */
function withKeys(rows: Omit<FinMovement, 'dedupe_key'>[]): FinMovement[] {
  const seen = new Map<string, number>()
  return rows.map((r) => {
    const base = [r.source, r.account_ref, r.txn_date, r.charge_date, cell(r.description), r.amount_agorot].join('|')
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return { ...r, dedupe_key: `${base}|${n}` }
  })
}

// ── classification ──────────────────────────────────────────────────────────
/** Bank debits that are a card's monthly total — the card rows already itemise them (never count both). */
export const CARD_SETTLEMENT_RE = /הרשאה\s*מקס|מקס\s*איט|הרשאה\s*כאל|ויזה\s*כא"?ל|הרשאה\s*אמריקן|אמריקן\s*אקספרס|ישראכרט/
/** Money-market fund purchase / redemption (Oren's "קרן כספית"). */
export const FUND_RE = /(קניית|מכירת)\s*הראל\s*כס/
/** MAX rows that move a balance, not spending. */
export const BALANCE_ROW_RE = /יתרת\s*עסקות\s*מצטברת|יתרת\s*אשראי\s*מתגלגל/
export const ROLLING_RE = /יתרת\s*אשראי\s*מתגלגל/

function bankKind(desc: string, amount: number): FinKind {
  if (FUND_RE.test(desc)) return 'transfer'
  if (amount < 0) return 'income'
  if (CARD_SETTLEMENT_RE.test(desc)) return 'card_settlement'
  return 'spend'
}

// ── Mizrahi bank: HTML table saved as .xls ─────────────────────────────────
const decodeEntities = (s: string) =>
  s.replace(/&nbsp;/gi, ' ').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))

/** Every <tr> as an array of cell texts (tags stripped). */
export function htmlRows(html: string): string[][] {
  const rows: string[][] = []
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => cell(decodeEntities(m[1].replace(/<[^>]+>/g, ''))))
    rows.push(cells)
  }
  return rows
}

const digitsOnly = (s: string) => s.replace(/\D/g, '')
/** true when the account text's digits end with the business suffix. Empty suffix → never business (fail closed). */
export const isBusinessAccount = (accountText: string, suffix: string) => {
  const d = digitsOnly(accountText), s = digitsOnly(suffix)
  return s.length >= 3 && d.length > s.length && d.endsWith(s)
}

export function parseBankHtml(html: string, opts: ParseOpts): ParsedFile {
  return parseBankRows(htmlRows(html), opts)
}

/** Repair 71: a Mizrahi export saved as a REAL .xlsx (first sheet; dates are Excel serials, amounts numbers). */
export function parseBankSheets(sheets: Sheet[], opts: ParseOpts): ParsedFile {
  const sh = sheets[0]
  if (!sh) return { status: 'unparsed', source: 'bank', reason: 'no sheet', movements: [] }
  return parseBankRows(sh.rows.map((r) => (r ?? []).map((c) => (typeof c === 'number' ? c : cell(c)))) as unknown as string[][], opts)
}

/** Repair 71: either format — a zip (xlsx) starts with "PK", anything else is the HTML-as-.xls export. */
export function parseBankBytes(bytes: Uint8Array, opts: ParseOpts, sheetsOf: (b: Uint8Array) => Sheet[]): ParsedFile {
  if (bytes.length > 1 && bytes[0] === 0x50 && bytes[1] === 0x4b) return parseBankSheets(sheetsOf(bytes), opts)
  return parseBankHtml(new TextDecoder('utf-8').decode(bytes), opts)
}

/** Shared by both formats. Cells may be strings (HTML) or numbers (xlsx). */
function parseBankRows(rowsIn: unknown[][], opts: ParseOpts): ParsedFile {
  const rows = rowsIn.map((r) => (r ?? []).map((c) => (typeof c === 'number' ? c : cell(c)))) as (string | number)[][]
  const txt = (v: unknown) => cell(v)
  if (!rows.length) return { status: 'unparsed', source: 'bank', reason: 'no table', movements: [] }
  const acct = rows.find((r) => /מספר\s*חשבון/.test(txt(r[0])))
  if (!acct) return { status: 'unparsed', source: 'bank', reason: 'no account line', movements: [] }
  const acctText = acct.slice(1).map(txt).join(' ')
  const business = isBusinessAccount(acctText, opts.businessAccountSuffix)
  const owner = !business && !!opts.privateAccountSuffix && isBusinessAccount(acctText, opts.privateAccountSuffix)
  if (!business && !owner) return { status: 'private', source: 'bank', reason: 'private account', movements: [] }

  const h = rows.findIndex((r) => txt(r[0]).replace(/\s/g, '') === 'תאריך' && r.some((c) => txt(c).includes('סוג תנועה')))
  if (h < 0) return business ? { status: 'unparsed', source: 'bank', reason: 'no header row', movements: [] } : { status: 'private', source: 'bank', reason: 'private account', movements: [], privateCredits: [] }
  const head = rows[h].map(txt)
  const col = (re: RegExp) => head.findIndex((c) => re.test(c))
  const cDate = 0, cValue = col(/תאריך\s*ערך/), cDesc = col(/סוג\s*תנועה/), cCredit = col(/^זכות$/), cDebit = col(/^חובה$/), cBal = col(/^יתרה/), cRef = col(/אסמכתא/)
  if (cDesc < 0 || cCredit < 0 || cDebit < 0) return business ? { status: 'unparsed', source: 'bank', reason: 'missing columns', movements: [] } : { status: 'private', source: 'bank', reason: 'private account', movements: [], privateCredits: [] }
  const refOf = (r: (string | number)[]) => (cRef >= 0 ? txt(r[cRef]) || null : null)

  if (owner) {
    // the PRIVATE account: keep a fingerprint of each credit — nothing else (no balance, no description, no debit)
    const credits: PrivateCredit[] = []
    for (const r of rows.slice(h + 1)) {
      if (/תנועות\s*היום/.test(txt(r[0]))) break
      const date = parseDate(r[cDate]), credit = toAgorot(r[cCredit])
      if (!date || credit === null || credit <= 0) continue
      credits.push({ txn_date: date, amount_agorot: credit, reference: refOf(r) })
    }
    return { status: 'private', source: 'bank', reason: 'private account', movements: [], privateCredits: credits }
  }

  let balance: ParsedFile['balance'] = null
  const bal = rows.find((r) => /יתרה\s*בחשבון/.test(txt(r[0])))
  if (bal) {
    const amount = toAgorot(bal[1])
    const date = bal.slice(2).map((c) => (typeof c === 'number' ? parseDate(c) : /\d{1,2}\/\d{1,2}\/\d{2}/.test(c) ? parseDate(c) : null)).find(Boolean) ?? null
    if (amount !== null && date) balance = { as_of: date, amount_agorot: amount }
  }

  const out: Omit<FinMovement, 'dedupe_key'>[] = []
  for (const r of rows.slice(h + 1)) {
    if (/תנועות\s*היום/.test(txt(r[0]))) break // today's movements are not final — ignore everything after
    const date = parseDate(r[cDate])
    if (!date) continue
    const desc = txt(r[cDesc])
    const credit = toAgorot(r[cCredit]), debit = toAgorot(r[cDebit])
    if (credit === null && debit === null) continue
    const amount = (debit ?? 0) - (credit ?? 0)
    out.push({
      source: 'bank', account_ref: BANK_ACCOUNT_REF, txn_date: date, charge_date: date, description: desc,
      merchant_norm: normalizeMerchant(desc), amount_agorot: amount, currency: 'ILS', original_amount_agorot: null, original_currency: null,
      provider_category: null, kind: bankKind(desc, amount),
      value_date: cValue >= 0 ? parseDate(r[cValue]) : null, reference: refOf(r), balance_after_agorot: cBal >= 0 ? toAgorot(r[cBal]) : null,
      txn_type: null, provider_note: null, fx_rate: null, pay_method: null,
    })
  }
  return { status: 'ok', source: 'bank', movements: withKeys(out), balance }
}

// ── MAX: transaction-details_export_*.xlsx ─────────────────────────────────
const MAX_SKIP_SHEET = /טרם\s*נקלטו/ // approved, not yet captured: no charge date yet — they arrive in a later export

export function parseMax(sheets: Sheet[], opts?: ParseOpts): ParsedFile {
  const priv = new Set(opts?.privateCards ?? [])
  let privateRows = 0
  const out: Omit<FinMovement, 'dedupe_key'>[] = []
  const rolling: NonNullable<ParsedFile['rolling']> = []
  let found = false
  for (const sh of sheets) {
    if (MAX_SKIP_SHEET.test(sh.name)) continue
    const h = sh.rows.findIndex((r) => cell(r?.[0]) === 'תאריך עסקה' && (r ?? []).some((c) => cell(c) === 'שם בית העסק'))
    if (h < 0) continue
    found = true
    const head = sh.rows[h].map(cell)
    const ix = (name: string) => head.indexOf(name)
    const c = {
      date: ix('תאריך עסקה'), merchant: ix('שם בית העסק'), cat: ix('קטגוריה'), card: head.findIndex((x) => /4 ספרות/.test(x)),
      amount: ix('סכום חיוב'), currency: ix('מטבע חיוב'), orig: ix('סכום עסקה מקורי'), origCur: ix('מטבע עסקה מקורי'), charge: ix('תאריך חיוב'),
    }
    if (Object.values(c).some((v) => v < 0)) return { status: 'unparsed', source: 'max', reason: `missing columns in ${sh.name}`, movements: [] }
    // Repair 71: optional detail columns (absent in an older export → null)
    const o = { type: ix('סוג עסקה'), note: ix('הערות'), rate: head.findIndex((x) => /שער\s*המרה/.test(x)), how: head.findIndex((x) => /אופן\s*ביצוע/.test(x)) }
    const opt = (r: unknown[], i: number) => (i >= 0 ? cell(r?.[i]) || null : null)
    for (const r of sh.rows.slice(h + 1)) {
      const txn = parseDate(r?.[c.date]), charge = parseDate(r?.[c.charge]), amount = toAgorot(r?.[c.amount])
      if (!txn || !charge || amount === null) continue
      const desc = cell(r[c.merchant])
      const card = digitsOnly(cell(r[c.card])).slice(-4)
      if (priv.has(card)) { privateRows++; continue }
      const balanceRow = BALANCE_ROW_RE.test(desc)
      if (ROLLING_RE.test(desc)) rolling.push({ card, charge_date: charge, amount_agorot: amount })
      const cur = curr(r[c.currency]), oc = curr(r[c.origCur]), oa = toAgorot(r[c.orig])
      out.push({
        source: 'max', account_ref: card, txn_date: txn, charge_date: charge, description: desc, merchant_norm: normalizeMerchant(desc),
        amount_agorot: amount, currency: cur, original_amount_agorot: oa !== null && (oc !== cur || oa !== amount) ? oa : null,
        original_currency: oa !== null && (oc !== cur || oa !== amount) ? oc : null,
        provider_category: cell(r[c.cat]) || null, kind: balanceRow ? 'balance_row' : 'spend',
        value_date: null, reference: null, balance_after_agorot: null,
        txn_type: opt(r, o.type), provider_note: opt(r, o.note), fx_rate: opt(r, o.rate), pay_method: opt(r, o.how),
      })
    }
  }
  if (!found) return { status: 'unparsed', source: 'max', reason: 'no MAX header', movements: [] }
  if (!out.length && privateRows) return { status: 'private', source: 'max', reason: 'private card', movements: [], privateRows }
  return { status: 'ok', source: 'max', movements: withKeys(out), rolling, privateRows }
}

// ── Cal: "פירוט חיובים לכרטיס <type> <last4> - dd.mm.yy (n).xlsx" ─────────────
export function parseCal(sheets: Sheet[], opts: ParseOpts): ParsedFile {
  const sh = sheets[0]
  if (!sh) return { status: 'unparsed', source: 'cal', reason: 'no sheet', movements: [] }
  const a1 = cell(sh.rows[0]?.[0])
  const acctM = /לחשבון\s+(.+?)\s+לכרטיס/.exec(a1)
  if (!acctM) return { status: 'unparsed', source: 'cal', reason: 'no account line', movements: [] }
  if (!isBusinessAccount(acctM[1], opts.businessAccountSuffix)) return { status: 'private', source: 'cal', reason: 'private account', movements: [] }
  const card = (/המסתיים\s*ב-?\s*(\d{4})/.exec(a1)?.[1]) ?? ''
  if (!card) return { status: 'unparsed', source: 'cal', reason: 'no card', movements: [] }
  if ((opts.privateCards ?? []).includes(card)) return { status: 'private', source: 'cal', reason: 'private card', movements: [] }

  const out: Omit<FinMovement, 'dedupe_key'>[] = []
  let charge: string | null = null
  let head: string[] | null = null
  for (const r of sh.rows.slice(1)) {
    const first = cell(r?.[0])
    const chargeM = /לחיוב\s*ב-?\s*(\d{1,2}\/\d{1,2}\/\d{4})/.exec(first)
    if (chargeM) { charge = parseDate(chargeM[1]); head = null; continue }
    if ((r ?? []).some((c) => cell(c).replace(/\s/g, '') === 'שםביתעסק')) { head = r.map((c) => cell(c).replace(/\s+/g, ' ')); continue }
    if (!head || !charge) continue
    const ix = (re: RegExp) => head!.findIndex((x) => re.test(x))
    const cDate = ix(/^תאריך עסקה$/), cM = ix(/^שם בית עסק$/), cTx = ix(/^סכום עסקה$/), cCh = ix(/^סכום חיוב$/), cBr = ix(/^ענף$/), cNote = ix(/^הערות$/), cType = ix(/^סוג עסקה$/)
    const txn = parseDate(r?.[cDate]), amount = toAgorot(r?.[cCh])
    if (!txn || amount === null) continue
    const desc = cell(r[cM])
    const txRaw = cell(r[cTx])
    const oa = toAgorot(r[cTx])
    const foreign = /[$€£]/.test(txRaw)
    // "עסקה בחיוב מיידי": debited by the bank 2 days after the purchase (verified 12/12/2026 on 3 rows: 31/01→02/02,
    // 15/02→17/02, 17/02→19/02), NOT on the monthly charge date
    const immediate = cNote >= 0 && /חיוב\s*מיידי/.test(cell(r[cNote]))
    out.push({
      source: 'cal', account_ref: card, txn_date: txn, charge_date: immediate ? addDays(txn, 2) : charge, description: desc, merchant_norm: normalizeMerchant(desc),
      amount_agorot: amount, currency: 'ILS', original_amount_agorot: oa !== null && oa !== amount ? oa : null,
      // Cal does not say the original currency; an immediate charge with a different amount is a foreign purchase
      original_currency: oa !== null && oa !== amount ? (foreign ? curr(txRaw.replace(/[\d.,\s-]/g, '')) : immediate ? 'FX' : 'ILS') : null,
      provider_category: cBr >= 0 ? cell(r[cBr]) || null : null, kind: BALANCE_ROW_RE.test(desc) ? 'balance_row' : 'spend',
      value_date: null, reference: null, balance_after_agorot: null,
      txn_type: cType >= 0 ? cell(r[cType]) || null : null, provider_note: cNote >= 0 ? cell(r[cNote]) || null : null, fx_rate: null, pay_method: null,
    })
  }
  if (!charge) return { status: 'unparsed', source: 'cal', reason: 'no charge date', movements: [] }
  return { status: 'ok', source: 'cal', movements: withKeys(out) }
}

// ── Amex: "<last4>_MM_YYYY.xlsx" ─────────────────────────────────────────────
export function parseAmex(sheets: Sheet[], fileName: string): ParsedFile {
  const fm = /(\d{4})_(\d{2})_(\d{4})\.xlsx?$/i.exec(fileName)
  if (!fm) return { status: 'unparsed', source: 'amex', reason: 'file name', movements: [] }
  const [, card, mm, yyyy] = fm
  const sh = sheets.find((s) => s.rows.some((r) => (r ?? []).some((c) => cell(c) === 'תאריך רכישה'))) ?? null
  if (!sh) return { status: 'unparsed', source: 'amex', reason: 'no Amex header', movements: [] }
  const flat = sh.rows.flatMap((r) => (r ?? []).map(cell))
  const dayM = flat.map((s) => /לחיוב\s*ב-?\s*(\d{1,2})\.(\d{1,2})/.exec(s)).find(Boolean)
  const day = dayM ? Number(dayM[1]) : 10
  const charge = ymd(Number(yyyy), Number(mm), day)
  if (!charge) return { status: 'unparsed', source: 'amex', reason: 'charge date', movements: [] }
  const out: Omit<FinMovement, 'dedupe_key'>[] = []
  let head: string[] | null = null
  for (const r of sh.rows) {
    const cells = (r ?? []).map(cell)
    if (cells[0] === 'תאריך רכישה') { head = cells; continue }
    if (!head) continue
    if (cells.some((c) => /סה"כ\s*לחיוב/.test(c))) { head = null; continue }
    const ix = (name: string) => head!.indexOf(name)
    const txn = parseDate(cells[ix('תאריך רכישה')]), amount = toAgorot(r[ix('סכום חיוב')])
    if (!txn || amount === null) continue
    const desc = cells[ix('שם בית עסק')]
    const oa = toAgorot(r[ix('סכום עסקה')]), oc = curr(cells[ix('מטבע עסקה')]), cc = curr(cells[ix('מטבע חיוב')])
    const differs = oa !== null && (oc !== cc || oa !== amount)
    out.push({
      source: 'amex', account_ref: card, txn_date: txn, charge_date: charge, description: desc, merchant_norm: normalizeMerchant(desc),
      amount_agorot: amount, currency: cc, original_amount_agorot: differs ? oa : null, original_currency: differs ? oc : null,
      provider_category: null, kind: BALANCE_ROW_RE.test(desc) ? 'balance_row' : 'spend',
      value_date: null, reference: ix("מס' שובר") >= 0 ? cells[ix("מס' שובר")] || null : null, balance_after_agorot: null,
      txn_type: null, provider_note: ix('פירוט נוסף') >= 0 ? cells[ix('פירוט נוסף')] || null : null, fx_rate: null, pay_method: null,
    })
  }
  return { status: 'ok', source: 'amex', movements: withKeys(out) }
}

// ── which parser for which file (by folder + name; case-insensitive) ─────────
export type FileKind = 'bank' | 'max' | 'cal' | 'amex' | 'ignore'
export function fileKind(path: string): FileKind {
  const p = path.replace(/\\/g, '/')
  const name = p.split('/').pop() ?? ''
  if (!/\.(xlsx?|xls)$/i.test(name)) return 'ignore'
  if (/דפי חשבון\//.test(p) && /^AccountActivity/i.test(name)) return 'bank'
  if (/\/MAX\//i.test(p) && /^transaction-details_export/i.test(name)) return 'max'
  if (/\/כאל\//.test(p) && /^פירוט חיובים לכרטיס/.test(name)) return 'cal'
  if (/\/אמריקאן\//.test(p) && /^\d{4}_\d{2}_\d{4}\.xlsx?$/i.test(name)) return 'amex'
  return 'ignore'
}

// ── categorisation ──────────────────────────────────────────────────────────
export type FinCategory = { id: string; name: string; savable: boolean; sort: number; hint: string | null }
export type FinRule = {
  id?: string
  pattern: string
  /** 'description' = case-insensitive substring of the description; 'provider_category' = of MAX קטגוריה / Cal ענף; 'merchant' = equals merchant_norm */
  match_field: 'description' | 'provider_category' | 'merchant'
  source: FinSource | null
  from_date: string | null
  category_id: string
  priority: number
}
export const UNASSIGNED = 'לא משויך'

/** The category of a movement: the highest-priority matching rule (merchant / description rules beat provider categories), else "לא משויך". Only spend + transfer rows get one. */
export function categorize(m: Pick<FinMovement, 'kind' | 'description' | 'merchant_norm' | 'provider_category' | 'source' | 'txn_date'>, rules: FinRule[], unassignedId: string): string | null {
  if (m.kind !== 'spend' && m.kind !== 'transfer') return null
  const desc = cell(m.description).toLowerCase()
  const prov = cell(m.provider_category).toLowerCase()
  const sorted = [...rules].sort((a, b) => b.priority - a.priority || (a.match_field === 'provider_category' ? 1 : 0) - (b.match_field === 'provider_category' ? 1 : 0))
  for (const r of sorted) {
    if (r.source && r.source !== m.source) continue
    if (r.from_date && m.txn_date < r.from_date) continue
    const p = r.pattern.toLowerCase()
    const hit = r.match_field === 'merchant' ? m.merchant_norm === p
      : r.match_field === 'provider_category' ? !!prov && prov.includes(p)
      : desc.includes(p)
    if (hit) return r.category_id
  }
  return unassignedId
}

// ── one import pass (shared by the local import and the finance-sync edge function) ──
export type ImportFile = { path: string; parsed: ParsedFile }
export type ImportRow = Omit<FinMovement, 'amount_agorot' | 'original_amount_agorot' | 'balance_after_agorot'> & {
  amount: string
  original_amount: string | null
  /** Repair 71 */
  balance_after: string | null
  category_id: string | null
}
/** Repair 71: a private-account credit fingerprint row (`private_credit_fingerprints`). */
export type FingerprintRow = { txn_date: string; amount: string; reference: string | null; dedupe_key: string }
export type ImportResult = {
  rows: ImportRow[]
  stats: { files_seen: number; files_ok: number; skipped: Record<string, number>; rows_parsed: number; rows_unique: number; rows_duplicate_in_files: number; private_rows: number }
  /** the newest "יתרה בחשבון" among the bank files */
  balance: { as_of: string; amount_agorot: number } | null
  files: { path: string; status: ParsedFile['status']; rows: number; reason?: string }[]
  /** Repair 71: fingerprints of the private account's credits (deduped across files) */
  fingerprints: FingerprintRow[]
}
/** agorot → "123.45" / "-0.50" (string math, for a numeric column). */
export const agorotToDecimal = (ag: number) => {
  const neg = ag < 0, a = Math.abs(Math.round(ag))
  return `${neg ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`
}
export function buildImport(files: ImportFile[], rules: FinRule[], unassignedId: string): ImportResult {
  const byKey = new Map<string, ImportRow>()
  const skipped: Record<string, number> = {}
  let parsedRows = 0, dup = 0, privateRows = 0, ok = 0
  let balance: ImportResult['balance'] = null
  const fps = new Map<string, FingerprintRow>()
  for (const f of files) {
    const p = f.parsed
    privateRows += p.privateRows ?? 0
    if (p.privateCredits?.length) {
      const seen = new Map<string, number>()
      for (const c of p.privateCredits) {
        const base = `${c.txn_date}|${c.amount_agorot}|${c.reference ?? ''}`
        const n = (seen.get(base) ?? 0) + 1
        seen.set(base, n)
        const key = `${base}|${n}`
        if (!fps.has(key)) fps.set(key, { txn_date: c.txn_date, amount: agorotToDecimal(c.amount_agorot), reference: c.reference, dedupe_key: key })
      }
    }
    if (p.status !== 'ok') { skipped[p.status] = (skipped[p.status] ?? 0) + 1; continue }
    ok++
    if (p.balance && (!balance || p.balance.as_of > balance.as_of)) balance = p.balance
    for (const m of p.movements) {
      parsedRows++
      if (byKey.has(m.dedupe_key)) { dup++; continue }
      const { amount_agorot, original_amount_agorot, balance_after_agorot, ...rest } = m
      byKey.set(m.dedupe_key, {
        ...rest,
        amount: agorotToDecimal(amount_agorot),
        original_amount: original_amount_agorot === null ? null : agorotToDecimal(original_amount_agorot),
        balance_after: balance_after_agorot == null ? null : agorotToDecimal(balance_after_agorot),
        category_id: categorize(m, rules, unassignedId),
      })
    }
  }
  return {
    rows: [...byKey.values()],
    stats: { files_seen: files.length, files_ok: ok, skipped, rows_parsed: parsedRows, rows_unique: byKey.size, rows_duplicate_in_files: dup, private_rows: privateRows },
    balance,
    files: files.map((f) => ({ path: f.path, status: f.parsed.status, rows: f.parsed.movements.length, reason: f.parsed.reason })),
    fingerprints: [...fps.values()],
  }
}
