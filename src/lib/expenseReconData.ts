// Repair 69 — data layer of "התאמת הוצאות" (/cashflow?tab=recon): react-query reads + the writes (all admin-only by RLS).
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { CF_KEYS, useFinanceCategories, useFinanceMovements } from '@/lib/cashflowData'
import { supplierKey, type ReconAlias, type ReconDecision, type ReconExpense, type ReconLink, type ReconSeriesRule } from '@/lib/expenseMatch'
import type { CheckApply, CheckResult } from '@/lib/noteChecks'
import type { Fingerprint, MovementLabel } from '@/lib/movementEvidence'

export const RECON_KEYS = {
  expenses: ['recon', 'paperless-expenses'] as const,
  decisions: ['recon', 'decisions'] as const,
  aliases: ['recon', 'aliases'] as const,
  syncs: ['recon', 'syncs'] as const,
  months: ['recon', 'months'] as const,
  fingerprints: ['recon', 'private-fingerprints'] as const, // Repair 71
  labels: ['recon', 'movement-labels'] as const, // Repair 71
  notes: ['recon', 'notes'] as const, // Repair 72
  links: ['recon', 'document-links'] as const, // Repair 72
  rules: ['recon', 'series-rules'] as const, // Repair 72
}
const must = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data }
/** "1234.56" → 123456 agorot without floating point */
export function decToAg(v: string | number | null | undefined): number {
  const s = String(v ?? '0').trim()
  const neg = s.startsWith('-')
  const [i, f = ''] = s.replace('-', '').split('.')
  const ag = Number(i || '0') * 100 + Number((f + '00').slice(0, 2))
  return neg ? -ag : ag
}

export type PaperlessExpenseView = ReconExpense & { account_name: string | null; currency: string | null; amount_currency: number | null; supplier_ref: string | null }
export async function fetchPaperlessExpenses(): Promise<PaperlessExpenseView[]> {
  const out: PaperlessExpenseView[] = []
  for (let from = 0; ; from += 1000) {
    const rows = must(await supabase.from('paperless_expenses')
      .select('id, doc_date, supplier, supplier_ref, doc_number, account_name, amount_total, vat, currency, amount_currency, removed_at')
      .order('doc_date').order('id').range(from, from + 999)) as Record<string, string | null>[]
    for (const r of rows) out.push({
      id: r.id as string, doc_date: r.doc_date as string, supplier: r.supplier as string, supplier_ref: r.supplier_ref, doc_number: r.doc_number,
      account_name: r.account_name, amount_total: decToAg(r.amount_total), vat: decToAg(r.vat), currency: r.currency,
      amount_currency: r.amount_currency == null ? null : decToAg(r.amount_currency), removed_at: r.removed_at,
    })
    if (rows.length < 1000) return out
  }
}
export type ReconSync = { id: string; started_at: string; finished_at: string | null; status: 'running' | 'ok' | 'error'; window_from: string | null; window_to: string | null; fetched: number | null; inserted: number | null; removed: number | null; error: string | null }
export type ReconMonthRow = { id: string; month: string; closed_at: string; closed_by: string | null; snapshot: Record<string, unknown>; updated_at: string }

export function useReconData() {
  const movementsQ = useFinanceMovements()
  const categoriesQ = useFinanceCategories()
  const expensesQ = useQuery({ queryKey: RECON_KEYS.expenses, queryFn: fetchPaperlessExpenses })
  const decisionsQ = useQuery({ queryKey: RECON_KEYS.decisions, queryFn: async () => must(await supabase.from('expense_recon_decisions').select('*').order('created_at')) as ReconDecision[] })
  const aliasesQ = useQuery({ queryKey: RECON_KEYS.aliases, queryFn: async () => must(await supabase.from('supplier_aliases').select('merchant_norm, supplier_key')) as ReconAlias[] })
  const syncsQ = useQuery({ queryKey: RECON_KEYS.syncs, queryFn: async () => must(await supabase.from('paperless_expense_syncs').select('*').order('started_at', { ascending: false }).limit(20)) as ReconSync[] })
  const monthsQ = useQuery({ queryKey: RECON_KEYS.months, queryFn: async () => must(await supabase.from('expense_recon_months').select('*')) as ReconMonthRow[] })
  // Repair 71: private-account credit fingerprints (date, amount, אסמכתא — used only to recognise owner withdrawals) + Oren's labels
  const fingerprintsQ = useQuery({ queryKey: RECON_KEYS.fingerprints, queryFn: fetchFingerprints })
  const labelsQ = useQuery({ queryKey: RECON_KEYS.labels, queryFn: async () => must(await supabase.from('movement_labels').select('movement_id, label')) as MovementLabel[] })
  // Repair 72: Oren's notes (+ check results) and the consolidated-invoice links / supplier rules
  const notesQ = useQuery({ queryKey: RECON_KEYS.notes, queryFn: async () => must(await supabase.from('recon_notes').select('*').order('created_at', { ascending: false })) as ReconNote[] })
  const linksQ = useQuery({ queryKey: RECON_KEYS.links, queryFn: async () => must(await supabase.from('movement_document_links').select('id, movement_id, paperless_expense_id, note_id, revoked_at').is('revoked_at', null)) as (ReconLink & { id: string; note_id: string | null })[] })
  const rulesQ = useQuery({ queryKey: RECON_KEYS.rules, queryFn: async () => (must(await supabase.from('recon_series_rules').select('id, paperless_expense_id, merchant_norms, payment_amount, supplier_key, note_id, revoked_at').is('revoked_at', null)) as (Omit<ReconSeriesRule, 'payment_amount'> & { payment_amount: string; supplier_key: string; note_id: string | null })[]).map((r) => ({ ...r, payment_amount: decToAg(r.payment_amount) })) })
  const all = [movementsQ, categoriesQ, expensesQ, decisionsQ, aliasesQ, syncsQ, monthsQ, fingerprintsQ, labelsQ, notesQ, linksQ, rulesQ]
  return {
    movementsQ, categoriesQ, expensesQ, decisionsQ, aliasesQ, syncsQ, monthsQ, fingerprintsQ, labelsQ, notesQ, linksQ, rulesQ,
    loading: all.some((q) => q.isLoading),
    error: (all.find((q) => q.error)?.error as Error | undefined) ?? null,
    refetchAll: () => Promise.all(all.map((q) => q.refetch())),
  }
}
export const RECON_INVALIDATE = [RECON_KEYS.decisions, RECON_KEYS.aliases, RECON_KEYS.months, RECON_KEYS.expenses, RECON_KEYS.syncs, CF_KEYS.movements, RECON_KEYS.labels, RECON_KEYS.fingerprints, RECON_KEYS.notes, RECON_KEYS.links, RECON_KEYS.rules]

// ── Repair 72: "הערה שלי" + "בדוק" + "אשר והחל" ──
export type ReconNote = {
  id: string; movement_id: string | null; supplier_key: string | null; scope: 'row' | 'supplier'; text: string
  status: 'new' | 'checking' | 'confirmed' | 'refuted' | 'unclear' | 'unknown' | 'error' | 'applied'
  intent: string | null; last_check_result: (CheckResult & { params?: unknown }) | null; checked_at: string | null; applied_at: string | null
  author: string | null; created_at: string; updated_at: string
}
export async function addNote(row: { movement_id: string; merchant_norm: string; scope: 'row' | 'supplier'; text: string }): Promise<string> {
  const r = await supabase.from('recon_notes').insert({ movement_id: row.movement_id, supplier_key: row.merchant_norm, scope: row.scope, text: row.text.trim().slice(0, 1000) }).select('id').single()
  if (r.error) throw new Error(r.error.message)
  return (r.data as { id: string }).id
}
/** editing the text resets the check (DB trigger) */
export async function updateNoteText(id: string, text: string) {
  const r = await supabase.from('recon_notes').update({ text: text.trim().slice(0, 1000) }).eq('id', id).select('id')
  if (r.error) throw new Error(r.error.message)
}
/** ONE call to recon-note-check (interpret + verify). Never throws. */
export async function checkReconNote(noteId: string): Promise<{ ok: boolean; error?: string; result?: CheckResult }> {
  try {
    const { data, error } = await supabase.functions.invoke('recon-note-check', { body: { action: 'check', note_id: noteId } })
    if (error) return { ok: false, error: 'הבדיקה לא זמינה כרגע — נסה שוב בעוד רגע' }
    return data as { ok: boolean; error?: string; result?: CheckResult }
  } catch {
    return { ok: false, error: 'הבדיקה לא זמינה כרגע — נסה שוב בעוד רגע' }
  }
}
const agToDec = (ag: number) => `${Math.floor(ag / 100)}.${String(ag % 100).padStart(2, '0')}`
/** "אשר והחל" — executes the verified plan of the note's last check, under Oren's own session (RLS + audit). */
export async function applyNotePlan(note: ReconNote, plan: CheckApply, opts: { pickExpenseId?: string; merchantNorm?: string } = {}) {
  if (plan.kind === 'cover') {
    const existing = must(await supabase.from('movement_document_links').select('movement_id').in('movement_id', plan.movementIds).is('revoked_at', null)) as { movement_id: string }[]
    const have = new Set(existing.map((x) => x.movement_id))
    const rows = plan.movementIds.filter((id) => !have.has(id)).map((movement_id) => ({ movement_id, paperless_expense_id: plan.expenseId, note_id: note.id }))
    if (rows.length) { const r = await supabase.from('movement_document_links').insert(rows).select('id'); if (r.error) throw new Error(r.error.message) }
    const rule = must(await supabase.from('recon_series_rules').select('id').eq('paperless_expense_id', plan.expenseId).is('revoked_at', null)) as { id: string }[]
    if (!rule.length) {
      const r = await supabase.from('recon_series_rules').insert({ supplier_key: plan.supplierKey.slice(0, 200) || 'ספק', merchant_norms: plan.merchantNorms, paperless_expense_id: plan.expenseId, payment_amount: agToDec(plan.paymentAmount), note_id: note.id }).select('id')
      if (r.error) throw new Error(r.error.message)
    }
  } else if (plan.kind === 'decision') {
    for (const movement_id of plan.movementIds) await addDecision({ movement_id, decision: plan.decision, reason: plan.decision === 'no_invoice' ? (plan.reason || 'לפי הערה') : null })
  } else {
    const c = plan.candidates.find((x) => x.expenseId === (opts.pickExpenseId ?? plan.candidates[0]?.expenseId))
    if (!c) throw new Error('לא נבחר מסמך')
    await addDecision({ movement_id: plan.movementId, paperless_expense_id: c.expenseId, decision: 'confirm_match' })
    if (opts.merchantNorm) await addAlias(opts.merchantNorm, supplierKey({ supplier: c.supplier }), c.supplier)
  }
  const r = await supabase.from('recon_notes').update({ status: 'applied', applied_at: new Date().toISOString() }).eq('id', note.id).select('id')
  if (r.error) throw new Error(r.error.message)
}
/** undo a consolidated-invoice link ("בטל כיסוי") / a supplier rule ("בטל כלל") */
export async function revokeLink(movementId: string) {
  const r = await supabase.from('movement_document_links').update({ revoked_at: new Date().toISOString() }).eq('movement_id', movementId).is('revoked_at', null).select('id')
  if (r.error) throw new Error(r.error.message)
}
export async function revokeRule(id: string) {
  const r = await supabase.from('recon_series_rules').update({ revoked_at: new Date().toISOString() }).eq('id', id).is('revoked_at', null).select('id')
  if (r.error) throw new Error(r.error.message)
}

/** Repair 71 — fingerprints only (no description exists in the table). Paged. */
export async function fetchFingerprints(): Promise<Fingerprint[]> {
  const out: Fingerprint[] = []
  for (let from = 0; ; from += 1000) {
    const rows = must(await supabase.from('private_credit_fingerprints').select('id, txn_date, amount, reference').order('id').range(from, from + 999)) as { id: string; txn_date: string; amount: string; reference: string | null }[]
    for (const r of rows) out.push({ id: r.id, txn_date: r.txn_date, amount: decToAg(r.amount), reference: r.reference })
    if (rows.length < 1000) return out
  }
}
/** Repair 71 — Oren's "מי זה?" (one label per movement; an empty text deletes it). */
export async function saveMovementLabel(movement_id: string, label: string) {
  const t = label.trim()
  const r = t
    ? await supabase.from('movement_labels').upsert({ movement_id, label: t }, { onConflict: 'movement_id' }).select('id')
    : await supabase.from('movement_labels').delete().eq('movement_id', movement_id).select('id')
  if (r.error) throw new Error(r.error.message)
}

export { coveredMonths } from '@/lib/expenseMatch'

// ── writes ──
export async function addDecision(row: { movement_id?: string | null; paperless_expense_id?: string | null; decision: ReconDecision['decision']; reason?: string | null; group_id?: string | null }) {
  const r = await supabase.from('expense_recon_decisions').insert({ movement_id: row.movement_id ?? null, paperless_expense_id: row.paperless_expense_id ?? null, decision: row.decision, reason: row.reason ?? null, group_id: row.group_id ?? null }).select('id')
  if (r.error) throw new Error(r.error.message)
}
export async function revokeDecision(id: string) {
  const r = await supabase.from('expense_recon_decisions').update({ revoked_at: new Date().toISOString() }).eq('id', id).is('revoked_at', null).select('id')
  if (r.error) throw new Error(r.error.message)
}
/** A confirmed match also teaches the alias merchant ↔ supplier (an existing alias is kept). */
export async function addAlias(merchant_norm: string, supplier_key: string, supplier_name: string) {
  const r = await supabase.from('supplier_aliases').upsert({ merchant_norm, supplier_key, supplier_name }, { onConflict: 'merchant_norm,supplier_key', ignoreDuplicates: true })
  if (r.error) throw new Error(r.error.message)
}
export async function closeMonth(month: string, snapshot: Record<string, unknown>) {
  const r = await supabase.from('expense_recon_months').upsert({ month, snapshot, closed_at: new Date().toISOString() }, { onConflict: 'month' }).select('id')
  if (r.error) throw new Error(r.error.message)
}
/** ONE Paperless call (edge function paperless-expenses). Never throws: { ok, error }. */
export async function syncPaperlessExpenses(): Promise<{ ok: boolean; error?: string; fetched?: number; inserted?: number; removed?: number }> {
  try {
    const { data, error } = await supabase.functions.invoke('paperless-expenses', { body: { action: 'sync' } })
    if (error) return { ok: false, error: 'לא ניתן לסנכרן מפייפרלס כרגע — נסה שוב בעוד כמה דקות' }
    return data as { ok: boolean; error?: string }
  } catch {
    return { ok: false, error: 'לא ניתן לסנכרן מפייפרלס כרגע — נסה שוב בעוד כמה דקות' }
  }
}
export const reconErrorText = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e)
  if (/permission|row-level|42501/i.test(m)) return 'אין הרשאה'
  if (/fetch|network/i.test(m)) return 'בעיית תקשורת — נסה שוב'
  return m
}
