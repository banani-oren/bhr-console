// Repair 69 — monthly expense reconciliation: business card + bank payments ↔ Paperless expense documents (pure, agorot).
//
// Candidates: finance_movements kind 'spend' with amount > 0 (card rows + direct bank debits). Never card_settlement,
// income, transfer, balance_row. A refund (amount < 0) is not a candidate.
// Groups by category: מסים ורשויות, שכר, פנסיה וקופות, הלוואות, ריבית ועמלות בנק, חיסכון/קרן כספית → "לא דורש חשבונית";
// "פרטי בכרטיס העסקי" → "פרטי". Oren's decisions override (private / no_invoice).
// Match a movement ↔ a Paperless expense when (1) amount incl. VAT within ₪1 (a foreign-currency charge: within 3% of
// the charged ILS amount), (2) the document date is −20…+10 days from the movement's txn_date, and (3) supplier
// similarity (normalised names or a learned alias) — or the ONLY amount + date candidate on both sides when no name
// signal exists (then in ILS and to the agora). One-to-one, globally (a document is never used twice). N movements ↔ 1 document (installments / one
// invoice paid by several charges): same merchant, name signal, inside 60 days, Σ within ₪1.
// A candidate below the bar (amount + date but several candidates and no name, or name + date with an amount within
// 20%) is "התאמה מוצעת". Everything else is "חסרה חשבונית" — or "טרם התקבלו נתוני פייפרלס" for a month no sync covers
// yet (shown apart, never counted in "מע"מ בסיכון").

export type ReconMovement = {
  id: string
  source: string
  account_ref: string
  txn_date: string
  charge_date: string
  description: string
  merchant_norm: string
  amount: number // agorot, > 0 = money out
  kind: string
  category: string | null
  original_currency?: string | null
}
export type ReconExpense = {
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
}
export type ReconDecision = {
  id: string
  movement_id: string | null
  paperless_expense_id: string | null
  group_id?: string | null
  decision: 'confirm_match' | 'reject_match' | 'private' | 'no_invoice' | 'invoice_requested' | 'uploaded' | 'paid_private' | 'cash' | 'duplicate'
  reason: string | null
  created_at: string
  revoked_at?: string | null
}
export type ReconAlias = { merchant_norm: string; supplier_key: string }
/** Repair 72: "אשר והחל" — a movement covered by ONE tax invoice (many movements → one document) */
export type ReconLink = { movement_id: string; paperless_expense_id: string; revoked_at?: string | null }
/** Repair 72: later payments of the same amount (±₪1) of these merchants are linked to the same document while its balance lasts */
export type ReconSeriesRule = { id: string; paperless_expense_id: string; merchant_norms: string[]; payment_amount: number; revoked_at?: string | null }

export type MovementStatus = 'documented' | 'suggested' | 'missing' | 'pending_source' | 'not_required' | 'private'
export type ExpenseStatus = 'matched' | 'suggested' | 'no_payment' | 'paid_private' | 'cash' | 'duplicate' | 'removed'
export type MatchHow = 'confirmed' | 'amount_date_name' | 'alias' | 'unique_amount_date' | 'installments' | 'suggested' | 'covered_series' | 'series'

export type MovementResult = {
  m: ReconMovement
  status: MovementStatus
  /** the matched / suggested document(s) */
  expenseIds: string[]
  how?: MatchHow
  /** Oren's open decisions on this movement (requested / uploaded / no_invoice reason …) */
  flags: { decision: ReconDecision['decision']; reason: string | null; id: string }[]
  /** why it needs no invoice: the category or Oren's reason */
  why?: string | null
  /** Repair 71: set when the status came from an automatic rule (owner withdrawal B1 / payroll B6), not from Oren or a category */
  auto?: 'owner' | 'payroll' | null
  /** Repair 72: covered by a consolidated tax invoice — 'link' = Oren applied it, 'rule' = a later payment of the same series */
  covered?: 'link' | 'rule' | null
  /** Repair 72: a payment of a series whose document is already used up ("התשלומים עברו את סכום חשבונית N") */
  seriesNote?: string | null
}
export type ExpenseResult = {
  e: ReconExpense
  status: ExpenseStatus
  movementIds: string[]
  decisionId?: string | null
}
export type ReconResult = { movements: MovementResult[]; expenses: ExpenseResult[] }

// Repair 71 (kept here, not imported, so the edge copy of this file stays self-contained)
export const OWNER_WHY = 'העברה לחשבון הפרטי (משיכת בעלים)'
export const PAYROLL_WHY = 'משכורות'
export const PAYROLL_DESC_RE = /משכורת|משכורות/
export const EXCLUDED_CATEGORIES = ['מסים ורשויות', 'שכר', 'פנסיה וקופות', 'הלוואות (החזר קרן)', 'ריבית ועמלות בנק', 'חיסכון/קרן כספית']
export const PRIVATE_CATEGORY = 'פרטי בכרטיס העסקי'
export const AMOUNT_TOL = 100 // ₪1
export const FX_TOL_BP = 300 // 3%
export const DATE_BEFORE = 20 // document up to 20 days BEFORE the charge
export const DATE_AFTER = 10 // … or up to 10 days after
export const SPLIT_DAYS = 60
/** Repair 72: N payments ↔ 1 document may span up to 12 months (suggestion only) */
export const SERIES_DAYS = 366
export const seriesExhaustedText = (docNumber: string | null) => `התשלומים עברו את סכום חשבונית ${docNumber ?? ''}`.trim()

const day = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86400000
const days = (a: string, b: string) => day(b) - day(a)

/** Lower-case, Latin + Hebrew letters and digits only, legal suffixes and noise words dropped. */
const NORM_CACHE = new Map<string, string>() // Repair 72: the matcher calls this ~10⁶ times on real data — same input, same output
export function normName(s: string): string {
  const k = s ?? ''
  const hit = NORM_CACHE.get(k)
  if (hit !== undefined) return hit
  if (NORM_CACHE.size > 20000) NORM_CACHE.clear()
  const v = normNameRaw(k)
  NORM_CACHE.set(k, v)
  return v
}
function normNameRaw(s: string): string {
  return (s ?? '').toLowerCase()
    .replace(/["'`׳״]/g, '')
    .replace(/בע"?מ|בעמ|ltd|inc|llc|pbc|gmbh|limited|co\b|com\b|www|paypal \*|paypal|\*/g, ' ')
    .replace(/[^a-z0-9א-ת]+/g, ' ')
    .split(' ').filter((t) => t.length >= 2 && !NOISE.has(t)).join(' ').trim()
}
const NOISE = new Set(['ישראל', 'israel', 'בעמ', 'חברת', 'חברה', 'קבוצת', 'מקבוצת', 'רשת', 'the', 'and', 'של', 'il', 'tlv'])
/** The supplier key an alias is stored under. */
export const supplierKey = (e: Pick<ReconExpense, 'supplier'>) => normName(e.supplier) || e.supplier.trim().toLowerCase()

/** Name signal: a shared word (≥ 2 letters, noise words dropped), or one name contained in the other (spaces ignored). */
export function nameSimilar(a: string, b: string): boolean {
  const x = normName(a), y = normName(b)
  if (!x || !y) return false
  const cx = x.replace(/ /g, ''), cy = y.replace(/ /g, '')
  if (cx.length >= 3 && cy.length >= 3 && (cx.includes(cy) || cy.includes(cx))) return true
  const tx = x.split(' ')
  const ty = new Set(y.split(' '))
  // a shared word (≥ 2 letters, e.g. "פז"), or a word of ≥ 4 letters that starts the other one
  return tx.some((t) => ty.has(t) || [...ty].some((u) => (t.length >= 4 && u.startsWith(t)) || (u.length >= 4 && t.startsWith(u))))
}

const isFx = (m: ReconMovement) => !!m.original_currency && m.original_currency !== 'ILS'
/** amount incl. VAT within ₪1; a foreign-currency charge within 3% of the charged ILS amount */
export function amountMatches(m: ReconMovement, expenseTotal: number): boolean {
  if (isFx(m)) return Math.abs(m.amount - expenseTotal) * 10000 <= m.amount * FX_TOL_BP
  return Math.abs(m.amount - expenseTotal) <= AMOUNT_TOL
}
/** the document date is −20…+10 days from the movement's txn_date */
export const dateMatches = (m: ReconMovement, docDate: string) => { const d = days(m.txn_date, docDate); return d >= -DATE_BEFORE && d <= DATE_AFTER }

export const isCandidate = (m: ReconMovement) => m.kind === 'spend' && m.amount > 0

export function reconcileExpenses(input: {
  movements: ReconMovement[]
  expenses: ReconExpense[]
  decisions: ReconDecision[]
  aliases: ReconAlias[]
  /** months ('YYYY-MM') that a Paperless sync covers; a movement of another month is "pending_source" instead of missing */
  coveredMonths?: Set<string> | null
  /** Repair 71 B1: business bank debits that arrived in the owner's private account (same date + amount) → "לא דורש חשבונית" automatically, unless Oren confirmed a document for them */
  ownerTransferIds?: Set<string> | null
  /** Repair 72: movements Oren covered with one consolidated tax invoice (+ the supplier rules for later payments) */
  links?: ReconLink[] | null
  seriesRules?: ReconSeriesRule[] | null
}): ReconResult {
  const active = input.decisions.filter((d) => !d.revoked_at).sort((a, b) => a.created_at.localeCompare(b.created_at))
  const movs = input.movements.filter(isCandidate)
  const exps = input.expenses
  const expById = new Map(exps.map((e) => [e.id, e]))
  const aliasSet = new Set(input.aliases.map((a) => `${a.merchant_norm}|${a.supplier_key}`))
  const hasAlias = (m: ReconMovement, e: ReconExpense) => aliasSet.has(`${m.merchant_norm}|${supplierKey(e)}`)
  const sigCache = new Map<string, boolean>() // Repair 72: same pair, same answer (pure)
  const nameSig = (m: ReconMovement, e: ReconExpense) => {
    const k = `${m.id}|${e.id}`
    let v = sigCache.get(k)
    if (v === undefined) { v = hasAlias(m, e) || nameSimilar(m.description, e.supplier) || nameSimilar(m.merchant_norm, e.supplier); sigCache.set(k, v) }
    return v
  }
  const rejected = new Set(active.filter((d) => d.decision === 'reject_match').map((d) => `${d.movement_id}|${d.paperless_expense_id}`))
  const flagsOf = new Map<string, MovementResult['flags']>()
  for (const d of active) if (d.movement_id && ['private', 'no_invoice', 'invoice_requested', 'uploaded'].includes(d.decision)) {
    const a = flagsOf.get(d.movement_id) ?? []; a.push({ decision: d.decision, reason: d.reason, id: d.id }); flagsOf.set(d.movement_id, a)
  }
  const expDecision = new Map<string, ReconDecision>()
  for (const d of active) if (d.paperless_expense_id && !d.movement_id) expDecision.set(d.paperless_expense_id, d)

  const res = new Map<string, MovementResult>()
  const usedExp = new Map<string, string[]>() // expense id → movement ids
  const takeExp = (eid: string, mids: string[]) => usedExp.set(eid, [...(usedExp.get(eid) ?? []), ...mids])

  // 1) groups decided by category / Oren
  const open: ReconMovement[] = []
  for (const m of movs) {
    const fl = flagsOf.get(m.id) ?? []
    const last = [...fl].reverse().find((f) => f.decision === 'private' || f.decision === 'no_invoice')
    if (last?.decision === 'private') { res.set(m.id, { m, status: 'private', expenseIds: [], flags: fl, why: 'סומן כפרטי' }); continue }
    if (last?.decision === 'no_invoice') { res.set(m.id, { m, status: 'not_required', expenseIds: [], flags: fl, why: last.reason }); continue }
    // Repair 71 B1: a transfer to the owner's private account needs no invoice (auto) — Oren's own confirm of a document wins
    if (input.ownerTransferIds?.has(m.id) && !active.some((d) => d.decision === 'confirm_match' && d.movement_id === m.id)) {
      res.set(m.id, { m, status: 'not_required', expenseIds: [], flags: fl, why: OWNER_WHY, auto: 'owner' }); continue
    }
    if (m.category === PRIVATE_CATEGORY) { res.set(m.id, { m, status: 'private', expenseIds: [], flags: fl, why: m.category }); continue }
    if (m.category && EXCLUDED_CATEGORIES.includes(m.category)) { res.set(m.id, { m, status: 'not_required', expenseIds: [], flags: fl, why: m.category }); continue }
    // Repair 71 B6: "תשלום משכורות" from the bank = salaries (normally already in the category שכר)
    if (m.source === 'bank' && PAYROLL_DESC_RE.test(m.description)) { res.set(m.id, { m, status: 'not_required', expenseIds: [], flags: fl, why: PAYROLL_WHY, auto: 'payroll' }); continue }
    open.push(m)
  }
  // 2) Oren's confirmed matches (N movements ↔ 1 document allowed)
  const openIds = new Set(open.map((m) => m.id))
  for (const d of active) {
    if (d.decision !== 'confirm_match' || !d.movement_id || !d.paperless_expense_id) continue
    const m = open.find((x) => x.id === d.movement_id)
    if (!m || res.has(m.id) || !expById.has(d.paperless_expense_id)) continue
    res.set(m.id, { m, status: 'documented', expenseIds: [d.paperless_expense_id], how: 'confirmed', flags: flagsOf.get(m.id) ?? [] })
    takeExp(d.paperless_expense_id, [m.id])
  }
  const freeExp = () => exps.filter((e) => !e.removed_at && !usedExp.has(e.id) && !expDecision.has(e.id))
  const freeMov = () => open.filter((m) => openIds.has(m.id) && !res.has(m.id))

  // 2b) Repair 72: "מכוסה בחשבונית מרוכזת" — Oren's applied links (many movements → one document)
  const seriesNotes = new Map<string, string>()
  const links = (input.links ?? []).filter((l) => !l.revoked_at)
  const movAll = new Map(movs.map((m) => [m.id, m]))
  for (const l of links) {
    const m = open.find((x) => x.id === l.movement_id)
    if (!m || res.has(m.id) || !expById.has(l.paperless_expense_id)) continue
    res.set(m.id, { m, status: 'documented', expenseIds: [l.paperless_expense_id], how: 'covered_series', covered: 'link', flags: flagsOf.get(m.id) ?? [] })
    takeExp(l.paperless_expense_id, [m.id])
  }
  // 2c) … and the supplier rule: later payments of the same amount go to the same document while its balance > 0
  for (const rule of (input.seriesRules ?? []).filter((r) => !r.revoked_at)) {
    const e = expById.get(rule.paperless_expense_id)
    if (!e || e.removed_at) continue
    const linked = links.filter((l) => l.paperless_expense_id === e.id).map((l) => movAll.get(l.movement_id)).filter((x): x is ReconMovement => !!x)
    const lastLinked = linked.map((m) => m.txn_date).sort().reverse()[0] ?? e.doc_date
    let remaining = e.amount_total - linked.reduce((s, m) => s + m.amount, 0)
    const norms = new Set(rule.merchant_norms)
    const cands = freeMov().filter((m) => norms.has(m.merchant_norm) && Math.abs(m.amount - rule.payment_amount) <= AMOUNT_TOL && m.txn_date > lastLinked
      && !rejected.has(`${m.id}|${e.id}`)).sort((a, b) => a.txn_date.localeCompare(b.txn_date) || a.id.localeCompare(b.id))
    for (const m of cands) {
      if (m.amount <= remaining + AMOUNT_TOL) {
        res.set(m.id, { m, status: 'documented', expenseIds: [e.id], how: 'covered_series', covered: 'rule', flags: flagsOf.get(m.id) ?? [] })
        takeExp(e.id, [m.id])
        remaining -= m.amount
      } else seriesNotes.set(m.id, seriesExhaustedText(e.doc_number))
    }
  }

  // 3) automatic one-to-one: strongest pairs first
  type Pair = { m: ReconMovement; e: ReconExpense; score: number; dist: number; how: MatchHow }
  const pairs: Pair[] = []
  const fe = freeExp()
  const amtDate = new Map<string, ReconExpense[]>() // movement → amount+date candidates
  const revAmtDate = new Map<string, ReconMovement[]>()
  for (const m of freeMov()) for (const e of fe) {
    if (rejected.has(`${m.id}|${e.id}`) || !dateMatches(m, e.doc_date) || !amountMatches(m, e.amount_total)) continue
    amtDate.set(m.id, [...(amtDate.get(m.id) ?? []), e])
    revAmtDate.set(e.id, [...(revAmtDate.get(e.id) ?? []), m])
  }
  for (const m of freeMov()) for (const e of amtDate.get(m.id) ?? []) {
    const dist = Math.abs(days(m.txn_date, e.doc_date)) * 100 + Math.abs(m.amount - e.amount_total)
    if (hasAlias(m, e)) pairs.push({ m, e, score: 3, dist, how: 'alias' })
    else if (nameSig(m, e)) pairs.push({ m, e, score: 2, dist, how: 'amount_date_name' })
    // a foreign-currency charge has a 3% tolerance → never matched on amount + date alone (needs a name or an alias)
    // … and without a name the amount must be exact (to the agora): ±₪1 alone paired a ₪64.43 charge with a ₪65 receipt
    else if (!isFx(m) && m.amount === e.amount_total && (amtDate.get(m.id) ?? []).length === 1 && (revAmtDate.get(e.id) ?? []).length === 1) pairs.push({ m, e, score: 1, dist, how: 'unique_amount_date' })
  }
  pairs.sort((a, b) => b.score - a.score || a.dist - b.dist || a.m.txn_date.localeCompare(b.m.txn_date) || a.m.id.localeCompare(b.m.id))
  for (const p of pairs) {
    if (res.has(p.m.id) || usedExp.has(p.e.id)) continue
    res.set(p.m.id, { m: p.m, status: 'documented', expenseIds: [p.e.id], how: p.how, flags: flagsOf.get(p.m.id) ?? [] })
    takeExp(p.e.id, [p.m.id])
  }

  // 4) N movements ↔ 1 document: same merchant, name signal, inside 60 days, Σ within ₪1
  for (const e of freeExp()) {
    const pool = freeMov().filter((m) => nameSig(m, e) && !rejected.has(`${m.id}|${e.id}`)
      && days(e.doc_date, m.txn_date) >= -DATE_BEFORE && days(e.doc_date, m.txn_date) <= SPLIT_DAYS)
      .sort((a, b) => a.txn_date.localeCompare(b.txn_date) || a.id.localeCompare(b.id))
    const byMerchant = new Map<string, ReconMovement[]>()
    for (const m of pool) byMerchant.set(m.merchant_norm, [...(byMerchant.get(m.merchant_norm) ?? []), m])
    let done = false
    for (const list of byMerchant.values()) {
      for (let i = 0; i < list.length && !done; i++) {
        let sum = 0
        for (let j = i; j < list.length; j++) {
          if (days(list[i].txn_date, list[j].txn_date) > SPLIT_DAYS) break
          sum += list[j].amount
          if (j > i && Math.abs(sum - e.amount_total) <= AMOUNT_TOL) {
            const grp = list.slice(i, j + 1)
            for (const m of grp) res.set(m.id, { m, status: 'documented', expenseIds: [e.id], how: 'installments', flags: flagsOf.get(m.id) ?? [] })
            takeExp(e.id, grp.map((m) => m.id))
            done = true
            break
          }
          if (sum > e.amount_total + AMOUNT_TOL) break
        }
      }
      if (done) break
    }
  }

  // 4b) Repair 72: a series of payments ↔ 1 document across up to 12 months (Σ within ₪1) — a SUGGESTION only, never automatic
  const seriesSug = new Map<string, string[]>() // expense id → movement ids
  const fm4 = freeMov()
  for (const e of freeExp()) {
    const pool = fm4.filter((m) => !res.has(m.id) && Math.abs(days(e.doc_date, m.txn_date)) <= SERIES_DAYS
      && nameSig(m, e) && !rejected.has(`${m.id}|${e.id}`))
      .sort((a, b) => a.txn_date.localeCompare(b.txn_date) || a.id.localeCompare(b.id))
    const byMerchant = new Map<string, ReconMovement[]>()
    for (const m of pool) byMerchant.set(m.merchant_norm, [...(byMerchant.get(m.merchant_norm) ?? []), m])
    let grp: ReconMovement[] | null = null
    for (const list of byMerchant.values()) {
      for (let i = 0; i < list.length && !grp; i++) {
        let sum = 0
        for (let j = i; j < list.length; j++) {
          if (days(list[i].txn_date, list[j].txn_date) > SERIES_DAYS) break
          sum += list[j].amount
          if (j > i && Math.abs(sum - e.amount_total) <= AMOUNT_TOL) { grp = list.slice(i, j + 1); break }
          if (sum > e.amount_total + AMOUNT_TOL) break
        }
      }
      if (grp) break
    }
    if (!grp) continue
    for (const m of grp) res.set(m.id, { m, status: 'suggested', expenseIds: [e.id], how: 'series', flags: flagsOf.get(m.id) ?? [] })
    seriesSug.set(e.id, grp.map((m) => m.id))
  }

  // 5) suggestions (below the bar): amount + date without a unique pairing, or name + date with the amount within 20%
  const sugPairs: Pair[] = []
  const fe2 = freeExp()
  for (const m of freeMov()) for (const e of fe2) {
    if (rejected.has(`${m.id}|${e.id}`) || !dateMatches(m, e.doc_date)) continue
    const amt = amountMatches(m, e.amount_total)
    const near = Math.abs(m.amount - e.amount_total) * 5 <= Math.max(m.amount, e.amount_total)
    if (!amt && !(near && nameSig(m, e))) continue
    const dist = Math.abs(days(m.txn_date, e.doc_date)) * 100 + Math.abs(m.amount - e.amount_total)
    sugPairs.push({ m, e, score: amt ? 2 : 1, dist, how: 'suggested' })
  }
  sugPairs.sort((a, b) => b.score - a.score || a.dist - b.dist || a.m.id.localeCompare(b.m.id))
  const sugUsed = new Set<string>(seriesSug.keys())
  for (const p of sugPairs) {
    if (res.has(p.m.id) || sugUsed.has(p.e.id)) continue
    res.set(p.m.id, { m: p.m, status: 'suggested', expenseIds: [p.e.id], how: 'suggested', flags: flagsOf.get(p.m.id) ?? [] })
    sugUsed.add(p.e.id)
  }

  // 6) the rest: missing (or no Paperless data yet for that month)
  for (const m of freeMov()) {
    const covered = !input.coveredMonths || input.coveredMonths.has(m.txn_date.slice(0, 7))
    res.set(m.id, { m, status: covered ? 'missing' : 'pending_source', expenseIds: [], flags: flagsOf.get(m.id) ?? [], ...(seriesNotes.has(m.id) ? { seriesNote: seriesNotes.get(m.id) } : {}) })
  }

  // reverse list: Paperless documents with no payment found
  const expenses: ExpenseResult[] = exps.map((e) => {
    if (usedExp.has(e.id)) return { e, status: 'matched', movementIds: usedExp.get(e.id)! }
    if (e.removed_at) return { e, status: 'removed', movementIds: [] }
    const d = expDecision.get(e.id)
    if (d) return { e, status: d.decision as ExpenseStatus, movementIds: [], decisionId: d.id }
    if (sugUsed.has(e.id)) return { e, status: 'suggested', movementIds: [...res.values()].filter((r) => r.status === 'suggested' && r.expenseIds[0] === e.id).map((r) => r.m.id) }
    return { e, status: 'no_payment', movementIds: [] }
  })
  return { movements: movs.map((m) => res.get(m.id)!), expenses }
}

// ── the month view ──────────────────────────────────────────────────────────
export type ReconMonth = {
  month: string
  /** business charges = every candidate of the month except "לא דורש חשבונית" and "פרטי" */
  business: number
  documented: number
  suggested: number
  missing: number
  pending: number
  notRequired: number
  privateSum: number
  /** documented ÷ business, whole percent (0 when there are no business charges) */
  pct: number
  /** input VAT inside the missing amount = round(missing × vat / (1 + vat)) */
  vatAtRisk: number
  rows: Record<MovementStatus, MovementResult[]>
  /** Paperless documents dated in the month: no payment found / resolved by Oren */
  noPayment: ExpenseResult[]
  expenseResolved: ExpenseResult[]
  /** at least one movement of the month waits for Paperless data */
  awaitingSource: boolean
}
const vatIn = (x: number, bp: number) => Math.round((x * bp) / (10000 + bp))
export function reconMonth(r: ReconResult, month: string, vatBp = 1800): ReconMonth {
  const rows: ReconMonth['rows'] = { documented: [], suggested: [], missing: [], pending_source: [], not_required: [], private: [] }
  for (const x of r.movements) if (x.m.txn_date.slice(0, 7) === month) rows[x.status].push(x)
  const sum = (a: MovementResult[]) => a.reduce((s, x) => s + x.m.amount, 0)
  const documented = sum(rows.documented), suggested = sum(rows.suggested), missing = sum(rows.missing), pending = sum(rows.pending_source)
  const business = documented + suggested + missing + pending
  const inMonth = r.expenses.filter((x) => x.e.doc_date.slice(0, 7) === month)
  return {
    month, business, documented, suggested, missing, pending,
    notRequired: sum(rows.not_required), privateSum: sum(rows.private),
    pct: business > 0 ? Math.floor((documented * 100) / business) : 0,
    vatAtRisk: vatIn(missing, vatBp),
    rows,
    noPayment: inMonth.filter((x) => x.status === 'no_payment'),
    expenseResolved: inMonth.filter((x) => x.status === 'paid_private' || x.status === 'cash' || x.status === 'duplicate'),
    awaitingSource: rows.pending_source.length > 0,
  }
}

/** The text Oren copies to ask a supplier for an invoice (no sending in this phase). */
export function invoiceRequestText(m: Pick<ReconMovement, 'description' | 'txn_date' | 'amount'> & { source?: string }): string {
  const d = `${m.txn_date.slice(8, 10)}/${m.txn_date.slice(5, 7)}/${m.txn_date.slice(0, 4)}`
  const a = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' }).format(m.amount / 100)
  const how = m.source === 'bank' ? `שולם מחשבון הבנק של BANANI HR סך ${a}` : `חויב כרטיס האשראי של BANANI HR בסך ${a}`
  return `שלום,\nבתאריך ${d} ${how} (${m.description.trim()}).\nנשמח לקבל חשבונית מס / חשבונית מס-קבלה על החיוב לכתובת oren@banani-hr.com.\nתודה,\nאורן בנני\nBANANI HR`
}

export const STATUS_LABEL: Record<MovementStatus, string> = {
  documented: 'מתועד', suggested: 'התאמה מוצעת', missing: 'חסרה חשבונית', pending_source: 'חסרה חשבונית — טרם התקבלו נתוני פייפרלס',
  not_required: 'לא דורש חשבונית', private: 'פרטי',
}
export const EXPENSE_STATUS_LABEL: Record<ExpenseStatus, string> = {
  matched: 'יש תשלום', suggested: 'התאמה מוצעת', no_payment: 'לא נמצא תשלום', paid_private: 'שולם מהחשבון הפרטי', cash: 'מזומן',
  duplicate: 'כפילות — לבדוק בפייפרלס', removed: 'נמחק בפייפרלס',
}

// Repair 70: moved here from expenseReconData.ts (pure — shared with the invoice-mail-search edge fn)
/** Months a successful sync covers (window_from … window_to), from every ok run. */
export function coveredMonths(syncs: { status: string; window_from: string | null; window_to: string | null }[]): Set<string> {
  const out = new Set<string>()
  for (const s of syncs) {
    if (s.status !== 'ok' || !s.window_from || !s.window_to) continue
    let ym = s.window_from.slice(0, 7)
    const last = s.window_to.slice(0, 7)
    for (let k = 0; k < 60 && ym <= last; k++) {
      out.add(ym)
      const [y, m] = ym.split('-').map(Number)
      ym = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
    }
  }
  return out
}
