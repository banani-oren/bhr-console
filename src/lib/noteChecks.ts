// Repair 72 — "הערה שלי" + "בדוק": Oren writes a note on a row of התאמת הוצאות; Claude only ROUTES it to one intent of a closed
// list (+ parameters); this module VERIFIES it deterministically against the console's own sources (pure, agorot, no I/O).
// Shared by the browser and the recon-note-check edge function (sync:edge). `npm run test:note-checks`.
//
// Intents: covered_by_one_invoice · invoice_in_paperless_other_name · invoice_in_mail · private · no_invoice_needed ·
//          paid_by_other_party · refund_or_reversal · unknown ("לא הבנתי מה לבדוק").
// The model never decides a status. Nothing here writes: the result carries an `apply` plan that only Oren's click executes.

import { nameSimilar, normName, supplierKey, AMOUNT_TOL, type MovementStatus, type ReconAlias } from './expenseMatch'

export const INTENTS = ['covered_by_one_invoice', 'invoice_in_paperless_other_name', 'invoice_in_mail', 'private', 'no_invoice_needed', 'paid_by_other_party', 'refund_or_reversal', 'unknown'] as const
export type NoteIntent = typeof INTENTS[number]
export const INTENT_LABEL: Record<NoteIntent, string> = {
  covered_by_one_invoice: 'חשבונית מס אחת על כמה תשלומים', invoice_in_paperless_other_name: 'המסמך בפייפרלס בשם אחר',
  invoice_in_mail: 'החשבונית במייל', private: 'הוצאה פרטית', no_invoice_needed: 'לא דורש חשבונית', paid_by_other_party: 'שולם / הוחזר ע״י צד אחר',
  refund_or_reversal: 'בוטל / זוכה', unknown: 'לא ברור',
}
export const NOTE_MAX = 1000
export const LOOKBACK_MONTHS = 18
export const WINDOW_BEFORE_DAYS = 183 // −6 months from the document date
export const WINDOW_AFTER_DAYS = 366 // +12 months
export const OTHER_NAME_DAYS = 45
export const OTHER_PARTY_DAYS = 60
export const REFUND_DAYS = 90
export const UNKNOWN_EXAMPLES = [
  'יש חשבונית מס אחת על כל התשלומים לספק הזה — בדוק בפייפרלס',
  'החשבונית נמצאת במייל מהספק',
]

export type NoteParams = {
  supplier?: string | null
  /** agorot */
  amount?: number | null
  doc_number?: string | null
  period_from?: string | null
  period_to?: string | null
  whole_amount?: boolean | null
  mail_hint?: string | null
  reason?: string | null
  other_name?: string | null
}
export type NcMovement = {
  id: string; source: string; account_ref: string; txn_date: string; description: string; merchant_norm: string
  amount: number; kind: string; category?: string | null; original_currency?: string | null
}
export type NcExpense = { id: string; doc_date: string; supplier: string; doc_number: string | null; amount_total: number; account_name?: string | null; removed_at?: string | null }
export type MailEvidence = { status: 'found' | 'not_found' | 'unavailable'; subject?: string | null; sender?: string | null; received_at?: string | null; web_link?: string | null; attachment_names?: string[]; error?: string | null }

export type CheckInput = {
  intent: NoteIntent
  params: NoteParams
  noteText: string
  scope: 'row' | 'supplier'
  row: NcMovement
  today: string
  movements: NcMovement[]
  expenses: NcExpense[]
  aliases: ReconAlias[]
  /** the tab's current status per movement (to pick the open rows of a supplier) */
  statusOf?: Map<string, MovementStatus>
  /** Paperless documents already matched to some movement → expense id → movement ids */
  takenExpense?: Map<string, string[]>
  mail?: MailEvidence | null
}
export type CoverApply = { kind: 'cover'; expenseId: string; docNumber: string | null; movementIds: string[]; paymentAmount: number; merchantNorms: string[]; supplierKey: string }
export type DecisionApply = { kind: 'decision'; decision: 'private' | 'no_invoice'; reason: string | null; movementIds: string[] }
export type MatchApply = { kind: 'match'; movementId: string; candidates: { expenseId: string; supplier: string; docNumber: string | null; docDate: string; amount: number }[] }
export type CheckApply = CoverApply | DecisionApply | MatchApply
export type Verdict = 'confirmed' | 'refuted' | 'unclear' | 'unknown'
export type CheckResult = {
  v: 1
  intent: NoteIntent
  verdict: Verdict
  /** the Hebrew answer shown above the buttons */
  answer: string
  /** exactly what was searched (sources + period) */
  searched: string
  /** evidence lines */
  lines: string[]
  apply: CheckApply | null
  cover?: { expenseId: string; docNumber: string | null; docDate: string; total: number; payments: { id: string; date: string; amount: number; source: string }[]; paid: number; remaining: number; over: boolean; widened: boolean } | null
}

// ── formatting ──
const DAY = 86400000
const dnum = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY
const days = (a: string, b: string) => dnum(b) - dnum(a)
export const addMonthsIso = (iso: string, n: number) => {
  const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)) - 1 + n, d = Number(iso.slice(8, 10))
  const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate()
  return `${yy}-${String(mm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}
/** ₪16,248.60 · ₪0 (whole shekels without agorot) */
export function shekel(ag: number): string {
  const neg = ag < 0, a = Math.abs(ag)
  const whole = Math.floor(a / 100).toLocaleString('en-US')
  const frac = a % 100
  return `${neg ? '-' : ''}₪${whole}${frac ? '.' + String(frac).padStart(2, '0') : ''}`
}
export const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const my = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const shortDates = (isos: string[]) => {
  const sameYear = new Set(isos.map((d) => d.slice(0, 4))).size <= 1
  return isos.map((d) => (sameYear ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}`)).join(', ')
}
/** "שקנאי נט בעמ" → "שקנאי נט" */
export const displaySupplier = (s: string) => s.replace(/\s*(בע"?מ|בעמ|ltd\.?|inc\.?|llc)\s*$/i, '').replace(/["׳״]+$/, '').trim() || s.trim()
/** "מ" + a Hebrew name, "מ-" + anything else */
export const fromName = (n: string) => (/^[א-ת]/.test(n) ? `מ${n}` : `מ-${n}`)
const payerOf = (m: NcMovement) => (m.source === 'bank' ? 'בנק' : `${m.source === 'max' ? 'מקס' : m.source === 'cal' ? 'כאל' : m.source === 'amex' ? 'אמקס' : m.source} ${m.account_ref}`)

// ── sources ──
const isPay = (m: NcMovement) => m.kind === 'spend' && m.amount > 0
const lookbackFrom = (today: string) => addMonthsIso(today, -LOOKBACK_MONTHS)

/** Paperless documents of the row's supplier: name signal with the row / the note's supplier, a learned alias, or the doc number named in the note. */
export function supplierDocs(inp: Pick<CheckInput, 'row' | 'params' | 'expenses' | 'aliases' | 'today'>): NcExpense[] {
  const from = lookbackFrom(inp.today)
  const alias = new Set(inp.aliases.filter((a) => a.merchant_norm === inp.row.merchant_norm).map((a) => a.supplier_key))
  const names = [inp.row.description, inp.row.merchant_norm, inp.params.supplier ?? ''].filter(Boolean)
  const num = (inp.params.doc_number ?? '').replace(/\D/g, '')
  return inp.expenses.filter((e) => !e.removed_at && e.doc_date >= from
    && ((num && (e.doc_number ?? '').replace(/\D/g, '') === num) || alias.has(supplierKey(e)) || names.some((n) => nameSimilar(n, e.supplier))))
}
/** Every payment of the supplier (all cards + bank) from the look-back start: same merchant as the row, or a name signal with the document's supplier / the note's supplier. */
export function supplierPayments(inp: Pick<CheckInput, 'row' | 'params' | 'movements' | 'today'>, docSupplier?: string | null): NcMovement[] {
  const from = lookbackFrom(inp.today)
  const names = [docSupplier ?? '', inp.params.supplier ?? ''].filter(Boolean)
  return inp.movements.filter((m) => isPay(m) && m.txn_date >= from && m.txn_date <= inp.today
    && (m.merchant_norm === inp.row.merchant_norm || names.some((n) => nameSimilar(m.description, n) || nameSimilar(m.merchant_norm, n))))
    .sort((a, b) => a.txn_date.localeCompare(b.txn_date) || a.id.localeCompare(b.id))
}

/** The subset of `items` (must include `forced` when given) whose Σ equals `target` within ₪1. Earliest-date preference; bounded. */
export function exactSubset(items: NcMovement[], target: number, forced?: NcMovement | null): NcMovement[] | null {
  const pool = items.filter((m) => m.id !== forced?.id).slice(0, 30)
  const goal = target - (forced?.amount ?? 0)
  if (goal < -AMOUNT_TOL) return null
  if (Math.abs(goal) <= AMOUNT_TOL) return forced ? [forced] : null
  // reachable sum → indices (first found = earliest items)
  const reach = new Map<number, number[]>([[0, []]])
  for (let i = 0; i < pool.length; i++) {
    for (const [s, idx] of [...reach]) {
      const ns = s + pool[i].amount
      if (ns > goal + AMOUNT_TOL || reach.has(ns)) continue
      const next = [...idx, i]
      if (Math.abs(ns - goal) <= AMOUNT_TOL) return [...(forced ? [forced] : []), ...next.map((k) => pool[k])].sort((a, b) => a.txn_date.localeCompare(b.txn_date))
      reach.set(ns, next)
      if (reach.size > 200000) return null
    }
  }
  return null
}

// ── the checks ──
const SRC_PAPERLESS = 'פייפרלס (כל מסמכי ההוצאה)'
const SRC_MOVES = 'חיובי הבנק וכל הכרטיסים העסקיים'
const searchedLine = (today: string, extra: string[] = []) => `נבדק: ${[SRC_PAPERLESS, SRC_MOVES, 'כינויי ספקים', ...extra].join(' · ')} — מ-${my(lookbackFrom(today))} עד ${dmy(today)}`

function coverCheck(inp: CheckInput): CheckResult {
  const docs = supplierDocs(inp)
  const num = (inp.params.doc_number ?? '').replace(/\D/g, '')
  const whole = !!inp.params.whole_amount || /כל\s*הסכום|כל\s*התשלומים/.test(inp.noteText)
  const supplierName = docs[0] ? displaySupplier(docs[0].supplier) : displaySupplier(inp.params.supplier || inp.row.description)
  // documents larger than one payment, the named number first, then the nearest to the row
  const ordered = docs.filter((e) => e.amount_total > inp.row.amount + AMOUNT_TOL || (num && (e.doc_number ?? '').replace(/\D/g, '') === num))
    .sort((a, b) => Number((b.doc_number ?? '').replace(/\D/g, '') === num) - Number((a.doc_number ?? '').replace(/\D/g, '') === num)
      || Math.abs(days(inp.row.txn_date, a.doc_date)) - Math.abs(days(inp.row.txn_date, b.doc_date)) || a.id.localeCompare(b.id))
  const searched = searchedLine(inp.today)
  type Found = { e: NcExpense; set: NcMovement[]; partial: boolean; over: NcMovement[]; widened: boolean }
  let found: Found | null = null
  for (const e of ordered) {
    const pays = supplierPayments(inp, e.supplier).filter((m) => !(inp.takenExpense && [...inp.takenExpense].some(([eid, ids]) => eid !== e.id && ids.includes(m.id))))
    const inWin = pays.filter((m) => days(e.doc_date, m.txn_date) >= -WINDOW_BEFORE_DAYS && days(e.doc_date, m.txn_date) <= WINDOW_AFTER_DAYS)
    const near = (a: number, b: number) => Math.abs(a - b) <= AMOUNT_TOL
    const sum = (a: NcMovement[]) => a.reduce((s, m) => s + m.amount, 0)
    const series = (list: NcMovement[]) => list.filter((m) => near(m.amount, inp.row.amount))
    // (a) "על כל הסכום": all the supplier's payments in the period
    if (whole && pays.length && near(sum(pays), e.amount_total)) { found = { e, set: pays, partial: false, over: [], widened: true }; break }
    // (b) equal payments (the row's amount): k of them make the document. In −6/+12 months: exactly k → covered; fewer → a series
    //     still being paid (remaining > 0); more → paid over the document. Over the whole look-back: exactly k → covered (widened).
    const k = Math.round(e.amount_total / inp.row.amount)
    const kFits = k >= 2 && Math.abs(k * inp.row.amount - e.amount_total) <= AMOUNT_TOL * k
    const sw = series(inWin), sAll = series(pays)
    if (kFits && sw.some((m) => m.id === inp.row.id)) {
      if (sw.length === k) { found = { e, set: sw, partial: false, over: [], widened: false }; break }
      if (sw.length > k) { found = { e, set: sw.slice(0, k), partial: false, over: sw.slice(k), widened: false }; break }
    }
    if (kFits && sAll.length === k && sAll.some((m) => m.id === inp.row.id)) { found = { e, set: sAll, partial: false, over: [], widened: true }; break }
    if (kFits && sw.some((m) => m.id === inp.row.id) && sw.length < k) { found = { e, set: sw, partial: true, over: [], widened: false }; break }
    // (c) any exact set inside −6/+12 months that includes the row (different amounts)
    const inWinSet = exactSubset(inWin, e.amount_total, inWin.find((m) => m.id === inp.row.id) ?? null)
    if (inWinSet) { found = { e, set: inWinSet, partial: false, over: [], widened: false }; break }
    // (d) any exact set over the look-back that includes the row
    const anySet = pays.some((m) => m.id === inp.row.id) ? exactSubset(pays, e.amount_total, inp.row) : null
    if (anySet) { found = { e, set: anySet, partial: false, over: [], widened: true }; break }
  }
  if (!found) {
    const pays = supplierPayments(inp, docs[0]?.supplier)
    const lines = [
      ...docs.map((e) => `מסמך ${e.doc_number ?? '—'} ${fromName(displaySupplier(e.supplier))} מ-${dmy(e.doc_date)} על ${shekel(e.amount_total)}${e.amount_total <= inp.row.amount + AMOUNT_TOL ? ' (לא מעל התשלום)' : ' — לא מסתכם בתשלומים'}`),
      pays.length ? `תשלומים לספק: ${pays.length} בסך ${shekel(pays.reduce((s, m) => s + m.amount, 0))} (${shortDates(pays.map((m) => m.txn_date))})` : 'לא נמצאו תשלומים נוספים לספק',
    ]
    return {
      v: 1, intent: 'covered_by_one_invoice', verdict: 'refuted', searched, lines, apply: null, cover: null,
      answer: `❌ לא מצאתי חשבונית מס ${fromName(supplierName)} מעל ${shekel(inp.row.amount)} ב-${LOOKBACK_MONTHS} החודשים האחרונים שמכסה את התשלום הזה.${docs.length ? ` נמצאו: ${docs.length === 1 ? 'מסמך אחד' : `${docs.length} מסמכים`} — ראה למטה.` : ''}`,
    }
  }
  const { e, set, partial, over, widened } = found
  const paid = set.reduce((s, m) => s + m.amount, 0)
  const remaining = Math.max(0, e.amount_total - paid)
  const equal = set.every((m) => Math.abs(m.amount - set[0].amount) <= AMOUNT_TOL)
  const head = `נמצאה חשבונית מס ${e.doc_number ?? ''} ${fromName(displaySupplier(e.supplier))} מ-${dmy(e.doc_date)} על ${shekel(e.amount_total)} (כולל מע"מ).`.replace('  ', ' ')
  const paysTxt = equal
    ? `שולמו ${set.length} תשלומים של ${shekel(set[0].amount)} (${shortDates(set.map((m) => m.txn_date))}) — סה"כ ${shekel(paid)}.`
    : `שולמו ${set.length} תשלומים (${set.map((m) => `${shortDates([m.txn_date])} ${shekel(m.amount)}`).join(', ')}) — סה"כ ${shekel(paid)}.`
  const tail = over.length
    ? ` ⚠️ שולם יותר מהחשבונית — ${over.length} תשלומים נוספים (${shortDates(over.map((m) => m.txn_date))}, ${shekel(over.reduce((s, m) => s + m.amount, 0))}) — ייתכן שחסרה חשבונית נוספת.`
    : ''
  const rowIn = set.some((m) => m.id === inp.row.id)
  const verdict: Verdict = rowIn ? 'confirmed' : 'refuted'
  const answer = `${head} ${paysTxt} נותר ${shekel(remaining)}.${tail} ${rowIn ? (partial ? '✅ ההערה שלך נכונה — הסדרה עדיין משולמת.' : '✅ ההערה שלך נכונה.') : '❌ התשלום הזה אינו חלק מהסדרה.'}`
  const lines = [
    ...set.map((m) => `${dmy(m.txn_date)} · ${payerOf(m)} · ${shekel(m.amount)}${m.id === inp.row.id ? ' · (השורה הזו)' : ''}`),
    ...over.map((m) => `${dmy(m.txn_date)} · ${payerOf(m)} · ${shekel(m.amount)} · מעבר לסכום החשבונית`),
    ...(widened ? [`חלק מהתשלומים מחוץ לחלון −6/+12 חודשים מתאריך המסמך — החיפוש הורחב ל-${LOOKBACK_MONTHS} חודשים`] : []),
  ]
  const apply: CoverApply | null = rowIn ? {
    kind: 'cover', expenseId: e.id, docNumber: e.doc_number, movementIds: set.map((m) => m.id),
    paymentAmount: inp.row.amount, merchantNorms: [...new Set(set.map((m) => m.merchant_norm))].slice(0, 20), supplierKey: supplierKey(e),
  } : null
  return {
    v: 1, intent: 'covered_by_one_invoice', verdict, answer, searched, lines, apply,
    cover: { expenseId: e.id, docNumber: e.doc_number, docDate: e.doc_date, total: e.amount_total, payments: set.map((m) => ({ id: m.id, date: m.txn_date, amount: m.amount, source: payerOf(m) })), paid, remaining, over: over.length > 0, widened },
  }
}

/** Paperless documents of the amount (±₪1) within ±45 days of the row, regardless of supplier. */
export function amountDateCandidates(inp: Pick<CheckInput, 'row' | 'params' | 'expenses'>, dayTol = OTHER_NAME_DAYS): NcExpense[] {
  const amt = inp.params.amount ?? inp.row.amount
  const other = inp.params.other_name ?? ''
  return inp.expenses.filter((e) => !e.removed_at && Math.abs(e.amount_total - amt) <= AMOUNT_TOL && Math.abs(days(inp.row.txn_date, e.doc_date)) <= dayTol)
    .sort((a, b) => Number(!!other && nameSimilar(other, b.supplier)) - Number(!!other && nameSimilar(other, a.supplier))
      || Math.abs(days(inp.row.txn_date, a.doc_date)) - Math.abs(days(inp.row.txn_date, b.doc_date)) || a.id.localeCompare(b.id))
}

function otherNameCheck(inp: CheckInput): CheckResult {
  const all = amountDateCandidates(inp)
  const takenBy = (id: string) => (inp.takenExpense?.get(id) ?? []).filter((m) => m !== inp.row.id)
  const free = all.filter((e) => takenBy(e.id).length === 0)
  const amt = inp.params.amount ?? inp.row.amount
  const searched = `נבדק: ${SRC_PAPERLESS} — סכום ${shekel(amt)} (±₪1), ${OTHER_NAME_DAYS} יום לפני ואחרי ${dmy(inp.row.txn_date)}, בלי קשר לשם הספק`
  const lines = all.map((e) => `מסמך ${e.doc_number ?? '—'} · ${e.supplier} · ${dmy(e.doc_date)} · ${shekel(e.amount_total)}${e.account_name ? ` · ${e.account_name}` : ''}${takenBy(e.id).length ? ' · כבר מותאם לחיוב אחר' : ''}`)
  if (!free.length) return {
    v: 1, intent: 'invoice_in_paperless_other_name', verdict: 'refuted', searched, lines, apply: null,
    answer: `❌ לא מצאתי בפייפרלס מסמך פנוי על ${shekel(amt)} סביב ${dmy(inp.row.txn_date)}${all.length ? ' — המסמכים שנמצאו כבר מותאמים לחיובים אחרים' : ''}.`,
  }
  const f = free[0]
  return {
    v: 1, intent: 'invoice_in_paperless_other_name', verdict: 'confirmed', searched, lines,
    answer: free.length === 1
      ? `✅ נמצא בפייפרלס מסמך ${f.doc_number ?? ''} של "${f.supplier}" מ-${dmy(f.doc_date)} על ${shekel(f.amount_total)}. אשר כדי להתאים אותו לשורה (והשם יילמד ככינוי לספק).`.replace('  ', ' ')
      : `✅ נמצאו ${free.length} מסמכים בפייפרלס על ${shekel(amt)} — בחר את הנכון.`,
    apply: { kind: 'match', movementId: inp.row.id, candidates: free.slice(0, 5).map((e) => ({ expenseId: e.id, supplier: e.supplier, docNumber: e.doc_number, docDate: e.doc_date, amount: e.amount_total })) },
  }
}

function mailCheck(inp: CheckInput): CheckResult {
  const m = inp.mail
  const inPaperless = amountDateCandidates(inp, OTHER_NAME_DAYS).filter((e) => !(inp.takenExpense?.get(e.id) ?? []).some((x) => x !== inp.row.id))
  const searched = `נבדק: תיבת המייל (חיפוש חדש, 30 יום לפני ו-45 אחרי ${dmy(inp.row.txn_date)}${inp.params.mail_hint ? `, רמז: ${inp.params.mail_hint}` : ''}) · תוצאות חיפוש קודמות · ${SRC_PAPERLESS} (±₪1, ±${OTHER_NAME_DAYS} יום)`
  const lines = [
    ...(m?.status === 'found' ? [`מייל: ${m.subject ?? ''} · ${m.sender ?? ''}${m.received_at ? ` · ${dmy(m.received_at.slice(0, 10))}` : ''}${m.attachment_names?.length ? ` · ${m.attachment_names.join(', ')}` : ''}`] : []),
    ...inPaperless.map((e) => `כבר בפייפרלס? מסמך ${e.doc_number ?? '—'} · ${e.supplier} · ${dmy(e.doc_date)} · ${shekel(e.amount_total)}`),
  ]
  if (!m || m.status === 'unavailable') return { v: 1, intent: 'invoice_in_mail', verdict: 'unclear', searched, lines, apply: null,
    answer: `לא ניתן היה לחפש במייל כרגע${m?.error ? ` (${m.error})` : ''}.${inPaperless.length ? ' אבל בפייפרלס יש מסמך על הסכום — ראה למטה.' : ''}` }
  if (m.status === 'found') return { v: 1, intent: 'invoice_in_mail', verdict: 'confirmed', searched, lines, apply: null,
    answer: `✅ נמצאה במייל: "${m.subject ?? ''}" ${m.sender ? fromName(m.sender) : ''}${m.received_at ? ` מ-${dmy(m.received_at.slice(0, 10))}` : ''}. אפשר להעביר אותה לפייפרלס בפאנל "חשבוניות במייל".`.replace('  ', ' ') }
  return { v: 1, intent: 'invoice_in_mail', verdict: 'refuted', searched, lines, apply: null,
    answer: `❌ לא מצאתי במייל חשבונית עם קובץ מצורף שמתאימה ל-${shekel(inp.row.amount)} מ-${dmy(inp.row.txn_date)}.${inPaperless.length ? ' בפייפרלס יש מסמך על הסכום — ראה למטה.' : ''}` }
}

/** the rows a decision applies to: the row, or (scope supplier) every OPEN charge of the same merchant in the look-back */
export function targetRows(inp: CheckInput): string[] {
  if (inp.scope === 'row') return [inp.row.id]
  const from = lookbackFrom(inp.today)
  const open = new Set<MovementStatus>(['missing', 'suggested', 'pending_source'])
  const ids = inp.movements.filter((m) => isPay(m) && m.merchant_norm === inp.row.merchant_norm && m.txn_date >= from
    && (m.id === inp.row.id || !inp.statusOf || open.has(inp.statusOf.get(m.id) as MovementStatus))).map((m) => m.id)
  return ids.length ? ids : [inp.row.id]
}

function decisionCheck(inp: CheckInput): CheckResult {
  const intent = inp.intent
  const ids = targetRows(inp)
  const rows = inp.movements.filter((m) => ids.includes(m.id))
  const cands = amountDateCandidates(inp).filter((e) => !(inp.takenExpense?.get(e.id) ?? []).some((x) => x !== inp.row.id))
  const fx = !!inp.row.original_currency && inp.row.original_currency !== 'ILS'
  const scopeLine = ids.length > 1 ? `חל על ${ids.length} חיובים פתוחים של "${inp.row.description.trim()}" (${shekel(rows.reduce((s, m) => s + m.amount, 0))})` : 'חל על השורה הזו בלבד'
  const lines: string[] = [scopeLine]
  if (inp.row.category) lines.push(`קטגוריה: ${inp.row.category}`)
  lines.push(`שולם מ: ${payerOf(inp.row)}${fx ? ` · מט״ח (${inp.row.original_currency})` : ''}`)
  for (const e of cands) lines.push(`בפייפרלס יש מסמך על הסכום: ${e.doc_number ?? '—'} · ${e.supplier} · ${dmy(e.doc_date)} · ${shekel(e.amount_total)}`)
  if (intent === 'private') {
    const searched = `נבדק: ${SRC_PAPERLESS} (±₪1, ±${OTHER_NAME_DAYS} יום) · פרטי החיוב`
    return { v: 1, intent, searched, lines,
      verdict: cands.length ? 'unclear' : 'confirmed',
      answer: cands.length ? '⚠️ סימנת כפרטי, אבל בפייפרלס יש מסמך הוצאה על אותו סכום — ודא שזה באמת פרטי לפני האישור.' : `✅ לא מצאתי סתירה — אין מסמך בפייפרלס על הסכום. "אשר והחל" יסמן ${ids.length > 1 ? `${ids.length} חיובים` : 'את החיוב'} כפרטי (משיכת בעלים).`,
      apply: { kind: 'decision', decision: 'private', reason: null, movementIds: ids } }
  }
  if (intent === 'no_invoice_needed') {
    const reason = (inp.params.reason || inp.noteText).trim().slice(0, 300)
    const searched = `נבדק: ${SRC_PAPERLESS} (±₪1, ±${OTHER_NAME_DAYS} יום) · פרטי החיוב`
    if (fx) lines.push('חיוב במט״ח — ספק זר בדרך כלל לא מנפיק חשבונית מס ישראלית')
    return { v: 1, intent, searched, lines,
      verdict: cands.length ? 'unclear' : 'confirmed',
      answer: cands.length ? `⚠️ כתבת שלא נדרשת חשבונית (${reason}), אבל בפייפרלס יש מסמך על אותו סכום — אולי הוא שייך לחיוב הזה.` : `✅ לא מצאתי סתירה. "אשר והחל" יסמן ${ids.length > 1 ? `${ids.length} חיובים` : 'את החיוב'} כלא דורש חשבונית — סיבה: ${reason}.`,
      apply: { kind: 'decision', decision: 'no_invoice', reason, movementIds: ids } }
  }
  // paid_by_other_party / refund_or_reversal: look for the money coming back
  const back = inp.movements.filter((m) => m.id !== inp.row.id && (m.amount < 0 || m.kind === 'income' || m.kind === 'refund')
    && Math.abs(Math.abs(m.amount) - inp.row.amount) <= AMOUNT_TOL
    && Math.abs(days(inp.row.txn_date, m.txn_date)) <= (intent === 'refund_or_reversal' ? REFUND_DAYS : OTHER_PARTY_DAYS)
    && (intent === 'paid_by_other_party' || m.merchant_norm === inp.row.merchant_norm || nameSimilar(m.description, inp.row.description)))
  for (const m of back) lines.push(`כניסה תואמת: ${dmy(m.txn_date)} · ${m.description.trim()} · ${payerOf(m)} · ${shekel(Math.abs(m.amount))}`)
  const reason = intent === 'refund_or_reversal' ? 'בוטל / זוכה' : `שולם / הוחזר ע״י צד אחר${inp.params.reason ? ` — ${inp.params.reason}` : ''}`
  const win = intent === 'refund_or_reversal' ? REFUND_DAYS : OTHER_PARTY_DAYS
  const searched = `נבדק: ${SRC_MOVES} — כניסות / זיכויים של ${shekel(inp.row.amount)} (±₪1) עד ${win} יום מ-${dmy(inp.row.txn_date)}${intent === 'refund_or_reversal' ? ' מאותו בית עסק' : ''}`
  if (back.length) return { v: 1, intent, verdict: 'confirmed', searched, lines,
    answer: `✅ נמצא${back.length > 1 ? 'ו' : ''} ${back.length > 1 ? `${back.length} כניסות תואמות` : 'כניסה תואמת'}: ${dmy(back[0].txn_date)} · ${back[0].description.trim()} · ${shekel(Math.abs(back[0].amount))}. "אשר והחל" יסמן את החיוב כלא דורש חשבונית — ${reason}.`,
    apply: { kind: 'decision', decision: 'no_invoice', reason, movementIds: [inp.row.id] } }
  return { v: 1, intent, verdict: intent === 'refund_or_reversal' ? 'refuted' : 'unclear', searched, lines,
    answer: intent === 'refund_or_reversal'
      ? `❌ לא מצאתי זיכוי של ${shekel(inp.row.amount)} מאותו בית עסק עד ${win} יום מהחיוב.`
      : `לא מצאתי כניסה של ${shekel(inp.row.amount)} עד ${win} יום מהחיוב. אם הכסף הוחזר במזומן / לחשבון אחר — אפשר עדיין לאשר.`,
    apply: intent === 'refund_or_reversal' ? null : { kind: 'decision', decision: 'no_invoice', reason, movementIds: [inp.row.id] } }
}

export function unknownResult(): CheckResult {
  return { v: 1, intent: 'unknown', verdict: 'unknown', searched: 'לא בוצע חיפוש', lines: UNKNOWN_EXAMPLES.map((x) => `"${x}"`), apply: null,
    answer: `לא הבנתי מה לבדוק — נסה לנסח: "${UNKNOWN_EXAMPLES[0]}" או "${UNKNOWN_EXAMPLES[1]}".` }
}

/** THE check: one intent → its verification against the sources. Never guesses: unknown → "לא הבנתי". */
export function checkNote(inp: CheckInput): CheckResult {
  switch (inp.intent) {
    case 'covered_by_one_invoice': return coverCheck(inp)
    case 'invoice_in_paperless_other_name': return otherNameCheck(inp)
    case 'invoice_in_mail': return mailCheck(inp)
    case 'private': case 'no_invoice_needed': case 'paid_by_other_party': case 'refund_or_reversal': return decisionCheck(inp)
    default: return unknownResult()
  }
}

// ── the interpretation request (Claude) — built and parsed here so both are unit-tested ──
export const INTERPRET_SYSTEM = `You route a short Hebrew note that a business owner wrote about ONE expense row (a bank / credit-card charge) in his
monthly expense reconciliation. You do NOT decide anything and you do NOT verify anything — you only pick which check the
system should run, from a closed list, and extract parameters mentioned in the note. Choose:
- covered_by_one_invoice: one tax invoice (חשבונית מס) covers a series of payments / installments / periodic payments; later payments get receipts only (קבלה).
- invoice_in_paperless_other_name: the expense document exists in Paperless (פייפרלס) but under another supplier name / company number.
- invoice_in_mail: the invoice is in the mailbox (מייל); extract a sender / subject hint if given.
- private: a private (פרטי) expense charged on the business card.
- no_invoice_needed: no invoice is needed (fee, tax, fine, foreign service without an Israeli invoice, transfer between accounts, donation…); put the reason in "reason" (Hebrew, short).
- paid_by_other_party: someone else paid / reimbursed it.
- refund_or_reversal: the charge was cancelled / refunded (זיכוי / ביטול).
- unknown: anything else, or when unsure. Never guess.
Parameters: supplier (as written), amount (shekels as a plain number string like "16248.60", only if the note names an amount),
doc_number (digits only), period_from / period_to (YYYY-MM-DD) only if stated, whole_amount = true when the note speaks about
the whole / full amount ("על כל הסכום"), mail_hint, reason, other_name (the other supplier name, for invoice_in_paperless_other_name).
Use null for anything not in the note. The row facts are context only.`

export const INTERPRET_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['intent', 'supplier', 'amount', 'doc_number', 'period_from', 'period_to', 'whole_amount', 'mail_hint', 'reason', 'other_name'],
  properties: {
    intent: { type: 'string', enum: [...INTENTS] },
    supplier: { type: ['string', 'null'] },
    amount: { type: ['string', 'null'] },
    doc_number: { type: ['string', 'null'] },
    period_from: { type: ['string', 'null'] },
    period_to: { type: ['string', 'null'] },
    whole_amount: { type: ['boolean', 'null'] },
    mail_hint: { type: ['string', 'null'] },
    reason: { type: ['string', 'null'] },
    other_name: { type: ['string', 'null'] },
  },
} as const

/** The user message: the note + the row facts (no account numbers — the card's last 4 digits only). */
export function interpretUserText(note: string, row: NcMovement, scope: 'row' | 'supplier'): string {
  return [
    `Note (Hebrew): ${note.slice(0, NOTE_MAX)}`,
    `Scope: ${scope === 'supplier' ? 'all charges of this supplier' : 'this row only'}`,
    'Row facts:',
    `- merchant: ${row.description.trim()}`,
    `- amount: ${(row.amount / 100).toFixed(2)} ILS${row.original_currency && row.original_currency !== 'ILS' ? ` (foreign currency ${row.original_currency})` : ''}`,
    `- date: ${row.txn_date}`,
    `- paid from: ${row.source === 'bank' ? 'bank account' : `${row.source} card ending ${row.account_ref.slice(-4)}`}`,
    `- category: ${row.category ?? 'none'}`,
  ].join('\n')
}

/** "16,248.60" / "16248.6" / "₪ 3,249.72" → agorot; null when not a positive amount (no floating point). */
export function shekelsToAgorot(s: string | null | undefined): number | null {
  const t = String(s ?? '').replace(/[₪,\s]/g, '')
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(t)
  if (!m) return null
  const ag = Number(m[1]) * 100 + Number(((m[2] ?? '') + '00').slice(0, 2))
  return ag > 0 ? ag : null
}
const isoOrNull = (s: unknown) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null)
const strOrNull = (s: unknown, max = 200) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, max) : null)

/** Validate the model's JSON; anything off the closed list → unknown (never guessed). */
export function parseInterpretation(raw: unknown): { intent: NoteIntent; params: NoteParams } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const intent = (INTENTS as readonly string[]).includes(String(o.intent)) ? (o.intent as NoteIntent) : 'unknown'
  const docDigits = typeof o.doc_number === 'string' ? o.doc_number.replace(/\D/g, '').slice(0, 20) : ''
  return {
    intent,
    params: {
      supplier: strOrNull(o.supplier), amount: shekelsToAgorot(typeof o.amount === 'string' ? o.amount : null), doc_number: docDigits || null,
      period_from: isoOrNull(o.period_from), period_to: isoOrNull(o.period_to), whole_amount: o.whole_amount === true,
      mail_hint: strOrNull(o.mail_hint), reason: strOrNull(o.reason, 300), other_name: strOrNull(o.other_name),
    },
  }
}

/** The note status stored after a check. */
export const noteStatusOf = (v: Verdict) => (v === 'unknown' ? 'unknown' : v)
export const NOTE_STATUS_LABEL: Record<string, string> = {
  new: 'טרם נבדק', checking: 'בבדיקה…', confirmed: 'אושר בבדיקה', refuted: 'הבדיקה לא אישרה', unclear: 'לא חד-משמעי', unknown: 'לא הובן', error: 'שגיאה בבדיקה', applied: 'הוחל',
}
/** a short one-line form of a result, for the PDF / the עידית draft */
export const resultLine = (r: CheckResult | null | undefined) => (r ? r.answer.replace(/\s+/g, ' ').trim() : 'טרם נבדק')
export { normName }
