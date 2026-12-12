// Repair 71 — "מי זה?": the best-known counterpart of a bank / card movement, with its evidence (pure, agorot).
// Every line says where it came from. Sources (Oren 12/12/2026):
//   B1 owner   — the same date + amount (usually the same אסמכתא) arrived as a CREDIT in the owner's private account
//                (private_credit_fingerprints: date, amount, אסמכתא only) → "→ לחשבון הפרטי שלך (משיכת בעלים)"; auto-applied
//   B2 bit     — the card provider's note "למי: <name>" / "הועבר ל: <name>"
//   B3 paperless — a Paperless expense within ₪10 and ±30 days → "ייתכן: …" + "זה זה"
//   B4 recurrence — same merchant, same amount (±₪1), same day of month (±3), ≥ 3 times (+ Oren's earlier label)
//   B5 cheque  — cheque number + its series (same amount, nearby numbers)
//   B6 payroll — "תשלום משכורות" → "משכורות" (auto-applied; already not-required by its category)
//   B7 label   — Oren's own "מי זה?" (movement_labels); offered on future rows of the same pattern, never auto-applied

import { OWNER_WHY, PAYROLL_WHY, PAYROLL_DESC_RE } from '@/lib/expenseMatch'

export type EvMovement = {
  id: string
  source: string
  account_ref: string
  txn_date: string
  charge_date: string
  description: string
  merchant_norm: string
  amount: number // agorot, > 0 = money out
  kind: string
  reference?: string | null
  provider_note?: string | null
}
export type EvExpense = { id: string; doc_date: string; supplier: string; doc_number: string | null; amount_total: number; removed_at?: string | null }
export type Fingerprint = { id: string; txn_date: string; amount: number; reference: string | null }
export type MovementLabel = { movement_id: string; label: string }

export { OWNER_WHY, PAYROLL_WHY }
export const OWNER_LINE = '→ לחשבון הפרטי שלך (משיכת בעלים)'
export const PAPERLESS_AMOUNT_TOL = 1000 // ₪10
export const PAPERLESS_DAYS = 30
export const RECUR_AMOUNT_TOL = 100 // ₪1
export const RECUR_DAY_TOL = 3
export const RECUR_MIN = 3

const day = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86400000
const days = (a: string, b: string) => day(b) - day(a)
const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '')
const normRef = (s: string | null | undefined) => digits(s).replace(/^0+/, '')

export const PAYROLL_RE = PAYROLL_DESC_RE
export const CHEQUE_RE = /שיק|צ'ק|צ׳ק|המחאה/
/** A business payment that could be a transfer to the owner: bank debits only (transfers, cheques, standing orders). */
const ownerCandidate = (m: EvMovement) => m.source === 'bank' && m.amount > 0 && m.kind === 'spend'

/** B1 — business bank debits whose date + amount appear as a credit in the private account. One-to-one; same אסמכתא first,
 *  then same date + amount, then the same אסמכתא within ±1 day. Returns movement id → { fingerprint id, same reference }. */
export function ownerTransfers(movements: EvMovement[], fingerprints: Fingerprint[]): Map<string, { fingerprintId: string; sameRef: boolean }> {
  const out = new Map<string, { fingerprintId: string; sameRef: boolean }>()
  const used = new Set<string>()
  const cands = movements.filter(ownerCandidate).sort((a, b) => a.txn_date.localeCompare(b.txn_date) || a.id.localeCompare(b.id))
  const byAmt = new Map<number, Fingerprint[]>()
  for (const f of fingerprints) byAmt.set(f.amount, [...(byAmt.get(f.amount) ?? []), f])
  const pass = (ok: (m: EvMovement, f: Fingerprint) => boolean, sameRef: boolean) => {
    for (const m of cands) {
      if (out.has(m.id)) continue
      const f = (byAmt.get(m.amount) ?? []).filter((x) => !used.has(x.id) && ok(m, x)).sort((a, b) => Math.abs(days(m.txn_date, a.txn_date)) - Math.abs(days(m.txn_date, b.txn_date)) || a.id.localeCompare(b.id))[0]
      if (f) { out.set(m.id, { fingerprintId: f.id, sameRef }); used.add(f.id) }
    }
  }
  const refEq = (m: EvMovement, f: Fingerprint) => !!normRef(m.reference) && normRef(m.reference) === normRef(f.reference)
  pass((m, f) => f.txn_date === m.txn_date && refEq(m, f), true)
  pass((m, f) => f.txn_date === m.txn_date, false)
  pass((m, f) => Math.abs(days(m.txn_date, f.txn_date)) <= 1 && refEq(m, f), true)
  return out
}

/** B2 — "למי: X" / "הועבר ל: X" (MAX notes on BIT / PayBox transfers); "עבור: Y" kept as the purpose. */
export function noteRecipient(note: string | null | undefined): { to: string; for: string | null } | null {
  const s = (note ?? '').replace(/\s+/g, ' ').trim()
  const m = /(?:למי|הועבר\s*ל|הועבר\s*אל)\s*:?\s*(.+)$/.exec(s)
  if (!m) return null
  const [to, purpose] = m[1].split(/\s*עבור\s*:\s*/)
  const name = to.trim()
  return name ? { to: name, for: purpose?.trim() || null } : null
}

/** B3 — Paperless expenses within ₪10 and ±30 days, closest amount first (at most 3). `taken` = documents already matched elsewhere. */
export function paperlessCandidates(m: EvMovement, expenses: EvExpense[], taken?: Set<string>): EvExpense[] {
  if (m.amount <= 0) return []
  return expenses
    .filter((e) => !e.removed_at && !(taken?.has(e.id)) && Math.abs(e.amount_total - m.amount) <= PAPERLESS_AMOUNT_TOL && Math.abs(days(m.txn_date, e.doc_date)) <= PAPERLESS_DAYS)
    .sort((a, b) => Math.abs(a.amount_total - m.amount) - Math.abs(b.amount_total - m.amount) || Math.abs(days(m.txn_date, a.doc_date)) - Math.abs(days(m.txn_date, b.doc_date)) || a.id.localeCompare(b.id))
    .slice(0, 3)
}

const dom = (iso: string) => Number(iso.slice(8, 10))
/** circular day-of-month distance (31 → 1 is 1 day) */
const domDist = (a: number, b: number) => { const d = Math.abs(a - b); return Math.min(d, 31 - d) }

export type Recurrence = { count: number; since: string; day: number; ids: string[]; earlierLabels: string[] }
/** B4 — same source + account + merchant, amount within ₪1, day of month within ±3, at least 3 occurrences (this one included). */
export function recurrence(m: EvMovement, all: EvMovement[], labels?: Map<string, string>): Recurrence | null {
  if (m.amount <= 0) return null
  const sib = all.filter((x) => x.source === m.source && x.account_ref === m.account_ref && x.merchant_norm === m.merchant_norm && x.kind === m.kind
    && x.amount > 0 && Math.abs(x.amount - m.amount) <= RECUR_AMOUNT_TOL && domDist(dom(x.txn_date), dom(m.txn_date)) <= RECUR_DAY_TOL)
    .sort((a, b) => a.txn_date.localeCompare(b.txn_date) || a.id.localeCompare(b.id))
  if (sib.length < RECUR_MIN) return null
  const ds = sib.map((x) => dom(x.txn_date)).sort((a, b) => a - b)
  const earlier = sib.filter((x) => x.id !== m.id && x.txn_date <= m.txn_date).reverse()
  const earlierLabels = [...new Set(earlier.map((x) => labels?.get(x.id)).filter((x): x is string => !!x))]
  return { count: sib.length, since: sib[0].txn_date.slice(0, 7), day: ds[Math.floor((ds.length - 1) / 2)], ids: sib.map((x) => x.id), earlierLabels }
}

export type ChequeInfo = { number: string; series: { from: string; to: string; count: number; amount: number; since: string } | null }
/** B5 — a cheque: its number (the bank אסמכתא) and the series of cheques with the same amount (±₪1) and numbers within 30. */
export function chequeInfo(m: EvMovement, all: EvMovement[]): ChequeInfo | null {
  if (m.source !== 'bank' || !CHEQUE_RE.test(m.description)) return null
  const n = normRef(m.reference)
  if (!n) return { number: '', series: null }
  const num = Number(n)
  const sib = all.filter((x) => x.source === 'bank' && CHEQUE_RE.test(x.description) && normRef(x.reference) && Math.abs(x.amount - m.amount) <= RECUR_AMOUNT_TOL
    && Math.abs(Number(normRef(x.reference)) - num) <= 30)
  if (sib.length < 2) return { number: n, series: null }
  const nums = sib.map((x) => Number(normRef(x.reference))).sort((a, b) => a - b)
  return { number: n, series: { from: String(nums[0]), to: String(nums[nums.length - 1]), count: sib.length, amount: m.amount, since: sib.map((x) => x.txn_date).sort()[0].slice(0, 7) } }
}

export type EvidenceKind = 'label' | 'owner' | 'bit' | 'payroll' | 'paperless' | 'recurrence' | 'cheque'
export type EvidenceLine = { kind: EvidenceKind; text: string; from: string; expenseId?: string }
export type Evidence = {
  lines: EvidenceLine[]
  /** the one-line answer to "למי?" for the row itself (Oren's label > owner > note > payroll), null when unknown */
  who: string | null
  /** a label Oren gave an earlier occurrence of the same pattern — offered, never applied */
  suggestedLabel: string | null
  owner: boolean
  candidates: EvExpense[]
  recurrence: Recurrence | null
  cheque: ChequeInfo | null
}

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 0, maximumFractionDigits: 2 })
const money = (ag: number) => ILS.format(ag / 100)
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const my = (ym: string) => `${ym.slice(5, 7)}/${ym.slice(0, 4)}`

export type EvidenceCtx = {
  all: EvMovement[]
  expenses: EvExpense[]
  owner: Map<string, { fingerprintId: string; sameRef: boolean }>
  labels: Map<string, string>
  /** Paperless documents already matched to another movement (not offered as "ייתכן") */
  taken?: Set<string>
}

/** Every evidence line of one movement, labelled with its source. */
export function evidenceFor(m: EvMovement, ctx: EvidenceCtx, opts?: { withPaperless?: boolean }): Evidence {
  const lines: EvidenceLine[] = []
  const label = ctx.labels.get(m.id) ?? null
  if (label) lines.push({ kind: 'label', text: `מי זה: ${label}`, from: 'סימנת בעצמך' })
  const own = ctx.owner.get(m.id)
  if (own) lines.push({ kind: 'owner', text: OWNER_LINE, from: own.sameRef ? 'דף החשבון הפרטי — אותו תאריך, סכום ואסמכתא' : 'דף החשבון הפרטי — אותו תאריך וסכום' })
  const rec = noteRecipient(m.provider_note)
  if (rec) lines.push({ kind: 'bit', text: `למי: ${rec.to}${rec.for ? ` · עבור: ${rec.for}` : ''}${/bit|ביט/i.test(m.description) ? ' (BIT)' : ''}`, from: 'הערות חברת האשראי' })
  const payroll = m.source === 'bank' && PAYROLL_RE.test(m.description)
  if (payroll) lines.push({ kind: 'payroll', text: PAYROLL_WHY, from: 'תיאור התנועה בבנק' })
  const candidates = opts?.withPaperless === false ? [] : paperlessCandidates(m, ctx.expenses, ctx.taken)
  for (const e of candidates) lines.push({ kind: 'paperless', text: `ייתכן: ${e.supplier} · ${money(e.amount_total)} · מסמך ${e.doc_number ?? '—'} מ-${dmy(e.doc_date)}`, from: 'פייפרלס (±₪10, ±30 יום)', expenseId: e.id })
  const r = recurrence(m, ctx.all, ctx.labels)
  if (r) lines.push({ kind: 'recurrence', text: `חוזר: ${r.count} פעמים מאז ${my(r.since)}, בדרך כלל ב-${r.day} לחודש${r.earlierLabels[0] ? ` · בעבר סימנת: ${r.earlierLabels[0]}` : ''}`, from: 'תנועות קודמות' })
  const ch = chequeInfo(m, ctx.all)
  if (ch?.number) lines.push({ kind: 'cheque', text: `שיק ${ch.number}${ch.series ? ` · סדרה ${ch.series.from}–${ch.series.to}: ${ch.series.count} שיקים של ${money(ch.series.amount)} מ-${my(ch.series.since)}` : ''}`, from: 'אסמכתא בבנק' })
  const who = label ?? (own ? 'החשבון הפרטי שלך (משיכת בעלים)' : rec ? rec.to : payroll ? PAYROLL_WHY : null)
  const suggestedLabel = !label && r?.earlierLabels[0] ? r.earlierLabels[0] : null
  return { lines, who, suggestedLabel, owner: !!own, candidates, recurrence: r, cheque: ch }
}
