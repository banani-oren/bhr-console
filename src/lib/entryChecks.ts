// Repair 81 — "בדיקת הזנות": quality checks on the expense documents Oren types into Paperless by hand (pure, agorot).
//
// Input = the Paperless expense documents + the SAME matcher result as the recon tab (reconcileExpenses) + Oren's
// decisions / links. Output = one finding per (document, check) that is NOT ok — a warning or an error with a Hebrew
// reason, a suggested fix ("תקן בפייפרלס: …") and the evidence. Nothing here writes anywhere; Paperless stays read-only.
// Shared with the entry-checks edge function by sync:edge (keep the imports to expenseMatch only).
//
// Facts the rules lean on (verified on the real 2026 data, 19/12/2026):
// - the Paperless API gives NO document type (tax invoice / receipt) and NO ח"פ → the origin of a supplier is read from
//   its name (Hebrew letters = Israeli; Latin only = foreign, e.g. "anthropic , pbc", "linkedin ireland unlimited company")
//   and, for an unnamed supplier, from the currency. A Hebrew name wins over the currency (וויקס.קום בעמ bills in USD + VAT).
// - car / scooter / fuel / phone accounts carry 2/3 of the VAT (the recognised share); municipal tax / licensing /
//   insurance carry none; gifts / hospitality are booked with or without VAT.
import { AMOUNT_TOL, nameSimilar, supplierKey, type ReconAlias, type ReconDecision, type ReconLink, type ReconMovement, type ReconResult, type ReconSeriesRule, type MatchHow } from './expenseMatch'

// ── thresholds (named, so the tests and the docs quote the same numbers) ──
/** check 1: a document vs its payment(s) — a difference above ₪1 is reported */
export const EC_AMOUNT_TOL = AMOUNT_TOL // 100 agorot
/** check 1: a near payment = within max(₪10, 3%) of the document total (a foreign supplier: 3% only — exchange rates) */
export const EC_NEAR_ABS = 1000
export const EC_NEAR_BP = 300
/** check 1: a near payment by name may come 20 days before / 10 days after the document (the matcher's window); a cheque /
 *  transfer up to 45 days after (cheques are deposited late) */
export const EC_NEAR_BEFORE = 20
export const EC_NEAR_AFTER = 45
/** … a payment found by name: the document is 20 days before … 10 days after the charge (the matcher's dateMatches) */
export const EC_NEAR_AFTER_NAMED = 10
/** check 1: a document with no payment at all is reported once it is older than 45 days */
export const EC_NO_PAYMENT_DAYS = 45
/** check 2: VAT tolerance ±₪1 */
export const EC_VAT_TOL = 100
/** check 4: same supplier + same total within 7 days */
/** check 6: document date more than 60 days away from the payment date */
export const EC_DATE_DAYS = 60
/** the checks cover documents from this date (the Paperless sync window starts here) */
export const EC_FROM = '2026-01-01'

export const UNKNOWN_SUPPLIER = 'ספק לא ידוע'
/** accounts whose recognised VAT is 2/3 (vehicle, scooter, fuel, a mixed-use phone) */
export const PARTIAL_VAT_ACCOUNT_RE = /רכב|קטנוע|דלק|טלפון/
/** accounts that never carry input VAT (VAT > 0 there is wrong) */
export const NO_VAT_ACCOUNT_RE = /מיסי עיר|ארנונה|ביטוח|רישוי|אגר/
/** accounts booked with or without VAT (gifts, hospitality) — 0 is fine */
export const ZERO_OK_ACCOUNT_RE = /שי לחג|כיבוד|מתנ/
/** a bank description with no supplier name (cheques, transfers, standing orders) can still be the payment of a document */
/** a Latin name with one of these is surely a foreign company (VAT on it = error); another Latin name = probably foreign (warning) */
export const FOREIGN_MARKER_RE = /\b(pbc|inc|llc|ltd|limited|gmbh|ireland|company|corp|corporation|bv|sarl|plc)\b/i
export const GENERIC_PAYMENT_RE = /שיק|צ'ק|צ׳ק|המחאה|העברה|הוראת קבע|הו"ק|הו״ק/

/**
 * check 5b: the console category of the matched payment ↔ the accounts that fit it. A category not listed (לא משויך,
 * ביטוחים …) is never judged. A mismatch = the account matches none of the category's patterns.
 */
export const CATEGORY_ACCOUNTS: Record<string, RegExp> = {
  'מסעדות וכיבוד': /כיבוד|שי לחג|מתנ|נסיעות|השתלמות|אחזקה|משרד|קניות/,
  'מנויים ותוכנה': /משרד|אינטרנט|טלפון|פרסום|השתלמות|ספרות|תוכנ|מחשב|הנח"ש|ייעוץ|אחזקה/,
  'לוחות דרושים ומערכות גיוס': /פרסום|גיוס|משרד|אינטרנט|קבלני|עבודות חוץ/,
  'רואת חשבון ושירותים מקצועיים': /הנח"ש|ייעוץ|משפט|מקצוע|קבלני|עבודות חוץ/,
  'נסיעות, טיסות ובילוי': /נסיעות|רכב|קטנוע|דלק|כיבוד|השתלמות|חניה|שי לחג/,
}

export type EcCode = 'amount_payment' | 'no_payment' | 'vat' | 'doc_type' | 'duplicate' | 'account_supplier' | 'account_category' | 'date' | 'private'
export type EcSeverity = 'warning' | 'error'
export const EC_CODES: EcCode[] = ['amount_payment', 'no_payment', 'vat', 'doc_type', 'duplicate', 'account_supplier', 'account_category', 'date', 'private']
/** the 7 checks of the prompt → their Hebrew titles (1 = amount_payment + no_payment, 5 = account_supplier + account_category) */
export const EC_TITLE: Record<EcCode, string> = {
  amount_payment: 'סכום מול תשלום', no_payment: 'אין תשלום תואם', vat: 'מע"מ', doc_type: 'סוג מסמך', duplicate: 'כפילות',
  account_supplier: 'סעיף — ספק בכמה סעיפים', account_category: 'סעיף מול קטגוריית התשלום', date: 'תאריך', private: 'פרטי מול עסקי',
}

export type EcExpense = {
  id: string
  doc_date: string
  supplier: string
  supplier_ref?: string | null
  doc_number: string | null
  account_name: string | null
  amount_total: number // agorot incl. VAT
  vat: number // agorot
  currency?: string | null
  removed_at?: string | null
  /** Paperless does not expose it today (verified 19/12/2026) — check 3 runs only when a type is present */
  doc_type?: 'tax_invoice' | 'receipt' | 'tax_invoice_receipt' | null
}
export type EcPayment = { id: string; date: string; amount: number; description: string; source: string; fx: boolean }
export type EcEvidence = {
  /** the other document(s) (duplicate), the payment(s) (amount / date / private), the accounts (account_supplier) … */
  payments?: EcPayment[]
  docs?: { id: string; doc_date: string; doc_number: string | null; amount_total: number; account_name: string | null }[]
  accounts?: { account: string; count: number }[]
  expected?: number
  actual?: number
  diff?: number
  days?: number
  category?: string
  origin?: Origin
}
export type EcFinding = { expense_id: string; code: EcCode; severity: EcSeverity; message: string; fix: string; evidence: EcEvidence }

export type EcInput = {
  expenses: EcExpense[]
  /** the matcher's result over the same expenses + all candidate movements (reconcileExpenses) */
  recon: ReconResult
  decisions: ReconDecision[]
  aliases: ReconAlias[]
  links?: ReconLink[] | null
  seriesRules?: ReconSeriesRule[] | null
  /** today, Asia/Jerusalem, 'YYYY-MM-DD' */
  today: string
  vatBp?: number
  from?: string
}

// ── helpers ──
const day = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86400000
const days = (a: string, b: string) => day(b) - day(a)
export const ils = (ag: number) => new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' }).format(ag / 100)
export const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const HEB_RE = /[א-ת]/
/** Hebrew names of foreign suppliers seen in the books ("ספק חו"ל כללי", "אפל") */
export const FOREIGN_HEB_RE = /חו"ל|חו״ל|חול כללי|^אפל$|^אפל |גוגל|אמזון|מייקרוסופט|לינקדאין|פייסבוק/
export type Origin = 'il' | 'foreign' | 'unknown'
/** Israeli = a Hebrew name; foreign = a Latin-only name, or an unnamed supplier billed in a foreign currency */
export function supplierOrigin(e: Pick<EcExpense, 'supplier' | 'currency'>): Origin {
  const name = (e.supplier ?? '').trim()
  const fx = !!e.currency && e.currency !== 'ILS'
  if (!name || name === UNKNOWN_SUPPLIER) return fx ? 'foreign' : 'unknown'
  if (FOREIGN_HEB_RE.test(name)) return 'foreign'
  if (HEB_RE.test(name)) return 'il'
  return /[a-z]/i.test(name) ? 'foreign' : fx ? 'foreign' : 'unknown'
}
/** round(total × vat / (1 + vat)) — the full VAT inside a total */
export const vatOf = (total: number, bp = 1800) => Math.round((total * bp) / (10000 + bp))
/** the supplier identity for duplicates / accounts: Paperless's supplier id, else the normalised name; null = unknown */
export function supplierIdent(e: Pick<EcExpense, 'supplier' | 'supplier_ref'>): string | null {
  if (e.supplier_ref) return `ref:${e.supplier_ref}`
  const n = (e.supplier ?? '').trim()
  if (!n || n === UNKNOWN_SUPPLIER) return null
  return `name:${supplierKey({ supplier: n })}`
}
const nearTol = (total: number) => Math.max(EC_NEAR_ABS, Math.round((Math.abs(total) * EC_NEAR_BP) / 10000))
const pay = (m: ReconMovement): EcPayment => ({ id: m.id, date: m.txn_date, amount: m.amount, description: m.description.trim(), source: m.source, fx: !!m.original_currency && m.original_currency !== 'ILS' })
const payText = (p: EcPayment) => `${p.description} ${dmy(p.date)} ${ils(p.amount)}`

/** VAT rule for one document → null when ok */
export function vatFinding(e: EcExpense, vatBp = 1800): Omit<EcFinding, 'expense_id' | 'code'> | null {
  const origin = supplierOrigin(e)
  const acc = e.account_name ?? ''
  if (origin === 'foreign') {
    const sure = (!!e.currency && e.currency !== 'ILS') || FOREIGN_MARKER_RE.test(e.supplier)
    // a Latin name in ILS with exactly 18/118 may be an Israeli company with an English name (arya, m.s marketing) → ask
    if (e.vat > 0 && !sure && Math.abs(e.vat - vatOf(e.amount_total, vatBp)) <= EC_VAT_TOL) return {
      severity: 'warning', message: `מע"מ ${ils(e.vat)} על ספק בשם לועזי (${e.supplier}) — אם זה ספק זר אין קיזוז מע"מ; אם זו חברה ישראלית — תקין`,
      fix: 'תקן בפייפרלס: ספק זר — מע"מ 0; ספק ישראלי — סמן "לא בעיה"', evidence: { origin, actual: e.vat, expected: 0 },
    }
    if (e.vat > 0) return {
      severity: 'error', message: `מע"מ ${ils(e.vat)} נרשם על חשבונית של ספק זר (${e.supplier}) — אין קיזוז מע"מ תשומות על חשבונית מחו"ל`,
      fix: 'תקן בפייפרלס: מע"מ 0 במסמך (הסכום כולו לפני מע"מ)', evidence: { origin, actual: e.vat, expected: 0 },
    }
    return null
  }
  if (origin !== 'il' || e.amount_total <= 0) return null
  const full = vatOf(e.amount_total, vatBp)
  const twoThirds = Math.round((full * 2) / 3)
  const near = (a: number, b: number) => Math.abs(a - b) <= EC_VAT_TOL
  if (NO_VAT_ACCOUNT_RE.test(acc)) {
    if (e.vat > 0) return {
      severity: 'warning', message: `מע"מ ${ils(e.vat)} בסעיף "${acc}" — בסעיף הזה אין מע"מ תשומות`,
      fix: 'תקן בפייפרלס: מע"מ 0, או העבר את המסמך לסעיף הנכון', evidence: { origin, actual: e.vat, expected: 0 },
    }
    return null
  }
  if (near(e.vat, full)) return null
  if (PARTIAL_VAT_ACCOUNT_RE.test(acc) && near(e.vat, twoThirds)) return null
  if (e.vat === 0) {
    if (ZERO_OK_ACCOUNT_RE.test(acc)) return null
    return {
      severity: 'warning', message: `מע"מ 0 על מסמך של ספק ישראלי — אם זו חשבונית מס, לא נדרש קיזוז של ${ils(full)}`,
      fix: `תקן בפייפרלס: אם זו חשבונית מס — מע"מ ${ils(full)} (18/118 מהסכום); אם זו קבלה בלבד — בקש מהספק חשבונית מס`, evidence: { origin, actual: 0, expected: full },
    }
  }
  const partial = PARTIAL_VAT_ACCOUNT_RE.test(acc)
  return {
    severity: 'warning',
    message: `מע"מ ${ils(e.vat)} במקום ${ils(full)} (18/118 מ-${ils(e.amount_total)})${partial ? ` או ${ils(twoThirds)} (2/3 בסעיף "${acc}")` : ''}`,
    fix: `תקן בפייפרלס: מע"מ ${ils(partial ? twoThirds : full)}, או בדוק את סכום המסמך`, evidence: { origin, actual: e.vat, expected: partial ? twoThirds : full, diff: e.vat - (partial ? twoThirds : full) },
  }
}

/** All findings (not-ok only), sorted errors first then by document date (newest first). */
export function runEntryChecks(input: EcInput): EcFinding[] {
  const from = input.from ?? EC_FROM
  const vatBp = input.vatBp ?? 1800
  const today = input.today
  const docs = input.expenses.filter((e) => !e.removed_at && e.doc_date >= from)
  const out: EcFinding[] = []
  const add = (e: EcExpense, code: EcCode, f: Omit<EcFinding, 'expense_id' | 'code'>) => out.push({ expense_id: e.id, code, ...f })

  const movRes = new Map(input.recon.movements.map((x) => [x.m.id, x]))
  const expRes = new Map(input.recon.expenses.map((x) => [x.e.id, x]))
  const active = input.decisions.filter((d) => !d.revoked_at)
  const aliasSet = new Set(input.aliases.map((a) => `${a.merchant_norm}|${a.supplier_key}`))
  const nameSig = (m: ReconMovement, e: EcExpense) => aliasSet.has(`${m.merchant_norm}|${supplierKey(e)}`) || nameSimilar(m.description, e.supplier) || nameSimilar(m.merchant_norm, e.supplier)
  const howOf = (mid: string): MatchHow | undefined => movRes.get(mid)?.how
  // Repair 82: a row waiting for Oren's answer to a proposal (bank fee, tax, pension …) is not a candidate payment of a document
  const openMovs = input.recon.movements.filter((x) => (x.status === 'missing' || x.status === 'suggested') && !x.proposal).map((x) => x.m)

  // ── 1) סכום מול תשלום / אין תשלום תואם ──
  const unmatched: EcExpense[] = []
  for (const e of docs) {
    const r = expRes.get(e.id)
    if (!r) continue
    if (r.status === 'matched') {
      const ms = r.movementIds.map((id) => movRes.get(id)?.m).filter((m): m is ReconMovement => !!m)
      const hows = new Set(r.movementIds.map(howOf))
      const skip = ms.length === 0 || ms.some((m) => !!m.original_currency && m.original_currency !== 'ILS') || hows.has('covered_series') || hows.has('series')
      const paid = ms.reduce((s, m) => s + m.amount, 0)
      if (!skip && Math.abs(paid - e.amount_total) > EC_AMOUNT_TOL) add(e, 'amount_payment', {
        severity: 'warning',
        message: `סכום המסמך ${ils(e.amount_total)} לעומת התשלום ${ils(paid)} — הפרש ${ils(Math.abs(paid - e.amount_total))}`,
        fix: `תקן בפייפרלס: עדכן את סכום המסמך ל-${ils(paid)} אם זה הסכום ששולם — או בקש מהספק מסמך מתקן`,
        evidence: { payments: ms.map(pay), expected: paid, actual: e.amount_total, diff: e.amount_total - paid },
      })
      continue
    }
    if (r.status !== 'no_payment' && r.status !== 'suggested') continue
    unmatched.push(e)
  }
  // the nearest unmatched payment, one-to-one (closest difference first): ₪1 < |Δ| ≤ max(₪10, 3%) (foreign: 3%), and a name /
  // alias / the matcher's own suggestion inside the matcher's date window — or a cheque / transfer up to 45 days after
  type Near = { e: EcExpense; m: ReconMovement; diff: number; dd: number }
  const nears: Near[] = []
  for (const e of unmatched) {
    const r = expRes.get(e.id)!
    const sugFor = new Set(r.status === 'suggested' ? r.movementIds : [])
    const foreign = supplierOrigin(e) === 'foreign'
    const tol = foreign ? Math.round((Math.abs(e.amount_total) * EC_NEAR_BP) / 10000) : nearTol(e.amount_total)
    for (const m of openMovs) {
      const diff = Math.abs(m.amount - e.amount_total)
      if (diff <= EC_AMOUNT_TOL || diff > tol) continue
      if (!!m.original_currency && m.original_currency !== 'ILS') continue
      const dd = days(e.doc_date, m.txn_date)
      const named = sugFor.has(m.id) || nameSig(m, e)
      const okNamed = named && dd >= -EC_NEAR_AFTER_NAMED && dd <= EC_NEAR_BEFORE
      const okGeneric = GENERIC_PAYMENT_RE.test(m.description) && dd >= -EC_NEAR_BEFORE && dd <= EC_NEAR_AFTER
      if (okNamed || okGeneric) nears.push({ e, m, diff, dd })
    }
  }
  nears.sort((a, b) => a.diff - b.diff || Math.abs(a.dd) - Math.abs(b.dd) || a.e.id.localeCompare(b.e.id) || a.m.id.localeCompare(b.m.id))
  const nearOf = new Map<string, Near>(), usedMov = new Set<string>()
  for (const n of nears) if (!nearOf.has(n.e.id) && !usedMov.has(n.m.id)) { nearOf.set(n.e.id, n); usedMov.add(n.m.id) }
  for (const e of unmatched) {
    const r = expRes.get(e.id)!
    const best = nearOf.get(e.id)
    // a foreign supplier within 3% = the exchange rate of the day, not a typing mistake → paid, nothing to report
    if (best && supplierOrigin(e) === 'foreign') continue
    if (best) {
      const p = pay(best.m)
      add(e, 'amount_payment', {
        severity: 'warning',
        message: `סכום המסמך ${ils(e.amount_total)} לעומת תשלום ${ils(p.amount)} (${p.description}, ${dmy(p.date)}) — הפרש ${ils(best.diff)}`,
        fix: `תקן בפייפרלס: אם זה התשלום — עדכן את סכום המסמך ל-${ils(p.amount)} (או בקש מהספק מסמך מתקן)`,
        evidence: { payments: [p], expected: p.amount, actual: e.amount_total, diff: e.amount_total - p.amount },
      })
      continue
    }
    const age = days(e.doc_date, today)
    if (r.status === 'no_payment' && e.amount_total > 0 && age > EC_NO_PAYMENT_DAYS) add(e, 'no_payment', {
      severity: 'warning',
      message: `אין תשלום תואם בבנק או בכרטיסים העסקיים (${age} ימים מתאריך המסמך)`,
      fix: 'בדוק ב"הוצאה בפייפרלס בלי תשלום": שולם מהחשבון הפרטי / במזומן — סמן שם; הוזן בטעות — מחק בפייפרלס',
      evidence: { days: age },
    })
  }

  // ── 2) מע"מ ──
  for (const e of docs) { const f = vatFinding(e, vatBp); if (f) add(e, 'vat', f) }

  // ── 3) סוג מסמך (only when Paperless exposes a type; a supplier under a Repair 72 series rule is exempt) ──
  const seriesDocs = new Set((input.seriesRules ?? []).filter((r) => !r.revoked_at).map((r) => r.paperless_expense_id))
  const seriesSuppliers = new Set(docs.filter((e) => seriesDocs.has(e.id)).map(supplierIdent).filter((x): x is string => !!x))
  for (const e of docs) {
    if (e.doc_type !== 'receipt') continue
    const sid = supplierIdent(e)
    if (sid && seriesSuppliers.has(sid)) continue
    add(e, 'doc_type', {
      severity: 'warning', message: 'קבלה בלי חשבונית מס — אין קיזוז מע"מ על קבלה',
      fix: 'בקש מהספק חשבונית מס (או חשבונית מס/קבלה) והעלה לפייפרלס', evidence: {},
    })
  }

  // ── 4) כפילות (Repair 82, Oren 19/12/2026: "כל ספרה משנה לחלוטין את העסקה"): ONLY the same supplier + the EXACT same document number,
  //    or — when NEITHER document has a number — the same supplier + the exact same total + the exact same date. Document numbers are never
  //    compared fuzzily (no prefix / suffix / substring / edit distance): a different number = a different document. ──
  const bySupplier = new Map<string, EcExpense[]>()
  for (const e of docs) { const s = supplierIdent(e); if (s) bySupplier.set(s, [...(bySupplier.get(s) ?? []), e]) }
  const docEv = (x: EcExpense) => ({ id: x.id, doc_date: x.doc_date, doc_number: x.doc_number, amount_total: x.amount_total, account_name: x.account_name })
  const order = (a: EcExpense, b: EcExpense) => a.doc_date.localeCompare(b.doc_date) || (a.doc_number ?? '').localeCompare(b.doc_number ?? '') || a.id.localeCompare(b.id)
  for (const list of bySupplier.values()) {
    const sorted = [...list].sort(order)
    for (let j = 1; j < sorted.length; j++) {
      const e = sorted[j]
      const twins = sorted.slice(0, j).filter((o) => sameDocNumber(e, o) || (!docNo(e) && !docNo(o) && o.amount_total === e.amount_total && o.doc_date === e.doc_date))
      if (!twins.length) continue
      const o = twins[twins.length - 1]
      const sameNo = sameDocNumber(e, o)
      // the same number on a different amount is rather a mistyped number than the same document twice → a warning
      const sev: EcSeverity = sameNo && o.amount_total !== e.amount_total ? 'warning' : 'error'
      add(e, 'duplicate', {
        severity: sev,
        message: `${sev === 'error' ? 'ייתכן שהוזן פעמיים' : 'אותו מספר מסמך בשני מסמכים בסכומים שונים'} — ${sameNo ? `מספר ${e.doc_number}` : `בלי מספר מסמך, אותו סכום ${ils(e.amount_total)} באותו תאריך`}: מסמך ${o.doc_number ?? '—'} מ-${dmy(o.doc_date)} ומסמך ${e.doc_number ?? '—'} מ-${dmy(e.doc_date)}`,
        fix: sev === 'error' ? 'תקן בפייפרלס: מחק את המסמך הכפול (אם אלה שתי רכישות שונות — סמן "לא בעיה")' : 'תקן בפייפרלס: בדוק את מספר המסמך מול החשבונית המקורית',
        evidence: { docs: [docEv(o), docEv(e)] },
      })
    }
  }

  // ── 5a) the same supplier booked under different accounts → the documents outside the most common account ──
  for (const list of bySupplier.values()) {
    const counts = new Map<string, { n: number; last: string }>()
    for (const e of list) {
      const a = (e.account_name ?? '').trim()
      if (!a) continue
      const c = counts.get(a) ?? { n: 0, last: '' }
      c.n += 1; if (e.doc_date > c.last) c.last = e.doc_date
      counts.set(a, c)
    }
    if (counts.size < 2) continue
    const ranked = [...counts.entries()].sort((a, b) => b[1].n - a[1].n || b[1].last.localeCompare(a[1].last) || a[0].localeCompare(b[0]))
    const common = ranked[0][0]
    const accounts = ranked.map(([account, c]) => ({ account, count: c.n }))
    const summary = accounts.map((a) => `"${a.account}" (${a.count})`).join(', ')
    for (const e of list) {
      const a = (e.account_name ?? '').trim()
      if (!a || a === common) continue
      add(e, 'account_supplier', {
        severity: 'warning',
        message: `הספק ${e.supplier} רשום ב-${counts.size} סעיפים ב-${e.doc_date.slice(0, 4)}: ${summary} — המסמך הזה בסעיף "${a}"`,
        fix: `תקן בפייפרלס: העבר לסעיף "${common}" (הנפוץ לספק) — אם הסעיף נכון למסמך הזה, סמן "לא בעיה"`,
        evidence: { accounts },
      })
    }
  }

  // ── 5b) the account vs the console category of the matched payment ──
  for (const e of docs) {
    const r = expRes.get(e.id)
    if (r?.status !== 'matched' || !e.account_name) continue
    const cats = new Set(r.movementIds.map((id) => movRes.get(id)?.m.category).filter((c): c is string => !!c && !!CATEGORY_ACCOUNTS[c]))
    for (const cat of cats) {
      if (CATEGORY_ACCOUNTS[cat].test(e.account_name)) continue
      add(e, 'account_category', {
        severity: 'warning',
        message: `המסמך בסעיף "${e.account_name}" אבל התשלום שלו בקטגוריה "${cat}"`,
        fix: `תקן בפייפרלס: בדוק את הסעיף — לתשלום מקטגוריית "${cat}" הסעיף הצפוי שונה`,
        evidence: { category: cat, payments: r.movementIds.map((id) => movRes.get(id)?.m).filter((m): m is ReconMovement => !!m).map(pay) },
      })
      break
    }
  }

  // ── 6) תאריך ──
  for (const e of docs) {
    const issues: string[] = []
    const ev: EcEvidence = {}
    if (e.doc_date > today) issues.push(`תאריך עתידי (${dmy(e.doc_date)})`)
    const r = expRes.get(e.id)
    if (r?.status === 'matched') {
      const ms = r.movementIds.filter((id) => { const h = howOf(id); return h !== 'covered_series' && h !== 'series' && h !== 'installments' })
        .map((id) => movRes.get(id)?.m).filter((m): m is ReconMovement => !!m)
      const far = ms.map((m) => ({ m, d: Math.abs(days(e.doc_date, m.txn_date)) })).filter((x) => x.d > EC_DATE_DAYS).sort((a, b) => b.d - a.d)[0]
      if (far) { issues.push(`${far.d} ימים בין תאריך המסמך (${dmy(e.doc_date)}) לתאריך התשלום (${dmy(far.m.txn_date)})`); ev.days = far.d; ev.payments = [pay(far.m)] }
      const later = ms.find((m) => Number(m.txn_date.slice(0, 4)) > Number(e.doc_date.slice(0, 4)))
      if (later) { issues.push(`מסמך משנת המס ${e.doc_date.slice(0, 4)} על תשלום של ${later.txn_date.slice(0, 4)}`); ev.payments = [...(ev.payments ?? []), pay(later)] }
    }
    if (issues.length) add(e, 'date', {
      severity: 'warning', message: issues.join(' · '),
      fix: 'תקן בפייפרלס: בדוק את תאריך המסמך מול החשבונית המקורית', evidence: ev,
    })
  }

  // ── 7) פרטי מול עסקי: a document tied to a charge marked "פרטי" ──
  const linkTo = new Map<string, string[]>() // expense → movements Oren tied to it (confirm_match / covered link)
  for (const d of active) if (d.decision === 'confirm_match' && d.paperless_expense_id && d.movement_id) linkTo.set(d.paperless_expense_id, [...(linkTo.get(d.paperless_expense_id) ?? []), d.movement_id])
  for (const l of (input.links ?? []).filter((x) => !x.revoked_at)) linkTo.set(l.paperless_expense_id, [...(linkTo.get(l.paperless_expense_id) ?? []), l.movement_id])
  // Repair 82: only charges OREN marked "פרטי" (his decision) — never a category / rule the console applied
  const privates = input.recon.movements.filter((x) => x.status === 'private' && x.flags.some((f) => f.decision === 'private'))
  const privIds = new Set(privates.map((x) => x.m.id))
  for (const e of docs) {
    const r = expRes.get(e.id)
    let hit: ReconMovement | null = null
    for (const mid of linkTo.get(e.id) ?? []) if (privIds.has(mid)) { hit = movRes.get(mid)!.m; break }
    if (!hit && (r?.status === 'no_payment' || r?.status === 'suggested')) {
      for (const x of privates) {
        const m = x.m
        const fx = !!m.original_currency && m.original_currency !== 'ILS'
        const amtOk = fx ? Math.abs(m.amount - e.amount_total) * 10000 <= m.amount * 300 : Math.abs(m.amount - e.amount_total) <= EC_AMOUNT_TOL
        const dd = days(m.txn_date, e.doc_date)
        if (amtOk && dd >= -20 && dd <= 10 && nameSig(m, e)) { hit = m; break }
      }
    }
    if (!hit) continue
    const p = pay(hit)
    const why = movRes.get(hit.id)?.why
    add(e, 'private', {
      severity: 'error',
      message: `הוצאה פרטית הוזנה כעסקית — את החיוב ${payText(p)} סימנת "${why === 'סומן כפרטי' || !why ? 'פרטי' : why}" בהתאמת הוצאות`,
      fix: 'תקן בפייפרלס: מחק את המסמך מההוצאות העסקיות (או בטל את הסימון "פרטי" אם החיוב עסקי)',
      evidence: { payments: [p] },
    })
  }

  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1)
    || (docDate(input.expenses, b.expense_id)).localeCompare(docDate(input.expenses, a.expense_id)) || a.code.localeCompare(b.code))
}
/** Repair 82: the document number exactly as typed (only surrounding spaces dropped) — never normalised further */
export const docNo = (e: Pick<EcExpense, 'doc_number'>) => (e.doc_number ?? '').trim()
export const sameDocNumber = (a: Pick<EcExpense, 'doc_number'>, b: Pick<EcExpense, 'doc_number'>) => !!docNo(a) && docNo(a) === docNo(b)
const docDate = (all: EcExpense[], id: string) => all.find((e) => e.id === id)?.doc_date ?? ''

// ── storing: what a run changes in entry_checks ──
export type EcRow = {
  id: string
  paperless_expense_id: string
  check_code: EcCode
  severity: EcSeverity
  message: string
  fix: string | null
  evidence: unknown
  status: 'open' | 'dismissed' | 'fixed'
  fix_reported_at: string | null
  first_seen_at: string
  closed_at: string | null
}
export type EcPlan = {
  insert: { paperless_expense_id: string; check_code: EcCode; severity: EcSeverity; message: string; fix: string; evidence: EcEvidence; status: 'open'; first_seen_at: string; last_seen_at: string }[]
  /** a still-failing finding: refresh its text / evidence; a fixed one comes back open (a dismissed one stays dismissed) */
  update: { id: string; patch: Record<string, unknown> }[]
  /** open findings whose check passes now (or whose document is gone) → fixed */
  close: string[]
  /** findings seen for the first time in this run (for the digest) */
  newCount: number
}
const keyOf = (expenseId: string, code: string) => `${expenseId}|${code}`
export function planEntryChecks(existing: EcRow[], findings: EcFinding[], nowIso: string): EcPlan {
  const ex = new Map(existing.map((r) => [keyOf(r.paperless_expense_id, r.check_code), r]))
  const seen = new Set<string>()
  const plan: EcPlan = { insert: [], update: [], close: [], newCount: 0 }
  for (const f of findings) {
    const k = keyOf(f.expense_id, f.code)
    if (seen.has(k)) continue
    seen.add(k)
    const r = ex.get(k)
    if (!r) {
      plan.insert.push({ paperless_expense_id: f.expense_id, check_code: f.code, severity: f.severity, message: f.message, fix: f.fix, evidence: f.evidence, status: 'open', first_seen_at: nowIso, last_seen_at: nowIso })
      plan.newCount += 1
      continue
    }
    const patch: Record<string, unknown> = { severity: f.severity, message: f.message, fix: f.fix, evidence: f.evidence, last_seen_at: nowIso }
    if (r.status === 'fixed') { patch.status = 'open'; patch.closed_at = null; patch.first_seen_at = nowIso; patch.notified_at = null; patch.fix_reported_at = null; patch.fix_reported_by = null; plan.newCount += 1 }
    // "תוקן בפייפרלס" was clicked but the check still fails → stays open, marked so the row says so
    if (r.status === 'open' && r.fix_reported_at) patch.recheck_failed_at = nowIso
    plan.update.push({ id: r.id, patch })
  }
  for (const r of existing) if (r.status === 'open' && !seen.has(keyOf(r.paperless_expense_id, r.check_code))) plan.close.push(r.id)
  return plan
}

/** Sunday-morning digest: open findings first seen in the last 7 days and not yet in a digest */
export function digestItems<T extends { status: string; first_seen_at: string; notified_at?: string | null }>(rows: T[], nowIso: string): T[] {
  const since = Date.parse(nowIso) - 7 * 86400000
  return rows.filter((r) => r.status === 'open' && !r.notified_at && Date.parse(r.first_seen_at) >= since)
}

/** The digest is due on Sunday from 09:30 Asia/Jerusalem, once per ISO week (key = the Sunday's date). */
export function digestDue(now: Date, lastWeek: string | null): { due: boolean; week: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(now).map((x) => [x.type, x.value]))
  const week = `${p.year}-${p.month}-${p.day}`
  const mins = Number(p.hour) * 60 + Number(p.minute)
  const due = p.weekday === 'Sun' && mins >= 9 * 60 + 30 && mins < 17 * 60 && lastWeek !== week
  return { due, week }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
export type DigestLine = { severity: EcSeverity; code: EcCode; doc_date: string; supplier: string; doc_number: string | null; amount_total: number; message: string; fix: string | null }
/** Repair 85: a forward made by a per-supplier rule Oren approved ("העבר אוטומטית") — listed in the weekly e-mail */
export type AutoForwardLine = { date: string; supplier: string; amount: number; subject: string | null; forwarded_at: string }
/** subject + RTL HTML of the weekly e-mail (no emoji). Repair 85: + the automatic forwards of the week (additive; without any → unchanged) */
export function digestMail(lines: DigestLine[], link: string, autoForwards: AutoForwardLine[] = []): { subject: string; html: string } {
  const errors = lines.filter((l) => l.severity === 'error').length
  const subject = lines.length
    ? `בדיקת הזנות — ${lines.length} חדשות${errors ? ` (${errors} שגיאות)` : ''}${autoForwards.length ? ` · ${autoForwards.length} הועברו אוטומטית לפייפרלס` : ''}`
    : `הועברו אוטומטית לפייפרלס — ${autoForwards.length}`
  const rows = [...lines].sort((a, b) => (a.severity === b.severity ? b.doc_date.localeCompare(a.doc_date) : a.severity === 'error' ? -1 : 1)).map((l) =>
    `<tr><td style="padding:4px 6px;border-bottom:1px solid #eee;color:${l.severity === 'error' ? '#b91c1c' : '#92400e'}">${l.severity === 'error' ? 'שגיאה' : 'אזהרה'}</td>`
    + `<td style="padding:4px 6px;border-bottom:1px solid #eee;white-space:nowrap">${dmy(l.doc_date)}</td>`
    + `<td style="padding:4px 6px;border-bottom:1px solid #eee">${esc(l.supplier)}${l.doc_number ? ` · ${esc(l.doc_number)}` : ''}</td>`
    + `<td style="padding:4px 6px;border-bottom:1px solid #eee;white-space:nowrap">${ils(l.amount_total)}</td>`
    + `<td style="padding:4px 6px;border-bottom:1px solid #eee">${esc(EC_TITLE[l.code])}: ${esc(l.message)}${l.fix ? `<br><span style="color:#555">${esc(l.fix)}</span>` : ''}</td></tr>`).join('')
  const checks = lines.length
    ? `<p style="margin:0 0 10px 0">בדיקת ההוצאות שהוזנו לפייפרלס מצאה ${lines.length} ממצאים חדשים בשבוע האחרון${errors ? ` — ${errors} מהם שגיאות` : ''}.</p>`
      + `<table style="border-collapse:collapse;width:100%;font-size:13px"><thead><tr style="background:#f3f0ff">`
      + `<th style="padding:4px 6px;text-align:right">חומרה</th><th style="padding:4px 6px;text-align:right">תאריך</th><th style="padding:4px 6px;text-align:right">ספק · מסמך</th><th style="padding:4px 6px;text-align:right">סכום</th><th style="padding:4px 6px;text-align:right">הבעיה · תיקון מוצע</th>`
      + `</tr></thead><tbody>${rows}</tbody></table>`
    : ''
  const auto = autoForwards.length
    ? `<p style="margin:${lines.length ? '14px' : '0'} 0 6px 0">הועברו אוטומטית לפייפרלס השבוע (לפי הכללים שאישרת — "העבר אוטומטית חשבוניות מ-…"): ${autoForwards.length}</p>`
      + `<table style="border-collapse:collapse;width:100%;font-size:13px"><thead><tr style="background:#eef6ff"><th style="padding:4px 6px;text-align:right">תאריך חיוב</th><th style="padding:4px 6px;text-align:right">ספק</th><th style="padding:4px 6px;text-align:right">סכום</th><th style="padding:4px 6px;text-align:right">המייל שהועבר</th></tr></thead><tbody>`
      + autoForwards.map((f) => `<tr><td style="padding:4px 6px;border-bottom:1px solid #eee;white-space:nowrap">${dmy(f.date)}</td><td style="padding:4px 6px;border-bottom:1px solid #eee">${esc(f.supplier)}</td><td style="padding:4px 6px;border-bottom:1px solid #eee;white-space:nowrap">${ils(f.amount)}</td><td style="padding:4px 6px;border-bottom:1px solid #eee">${esc(f.subject ?? '')}</td></tr>`).join('')
      + `</tbody></table>`
    : ''
  const html = `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:14px;color:#111">`
    + checks + auto
    + `<p style="margin:12px 0 0 0"><a href="${esc(link)}">${lines.length ? 'פתח את "בדיקת הזנות" בקונסול' : 'פתח את התאמת ההוצאות בקונסול'}</a></p>`
    + `<p style="margin:8px 0 0 0;color:#888;font-size:11px">BHR Console · נשלח אוטומטית בימי ראשון. הקונסול לא משנה דבר בפייפרלס.</p></div>`
  return { subject, html }
}
