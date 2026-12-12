// Repair 69 — data layer of "התאמת הוצאות" (/cashflow?tab=recon): react-query reads + the writes (all admin-only by RLS).
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { CF_KEYS, useFinanceCategories, useFinanceMovements } from '@/lib/cashflowData'
import type { ReconAlias, ReconDecision, ReconExpense } from '@/lib/expenseMatch'
import type { Fingerprint, MovementLabel } from '@/lib/movementEvidence'

export const RECON_KEYS = {
  expenses: ['recon', 'paperless-expenses'] as const,
  decisions: ['recon', 'decisions'] as const,
  aliases: ['recon', 'aliases'] as const,
  syncs: ['recon', 'syncs'] as const,
  months: ['recon', 'months'] as const,
  fingerprints: ['recon', 'private-fingerprints'] as const, // Repair 71
  labels: ['recon', 'movement-labels'] as const, // Repair 71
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
  const all = [movementsQ, categoriesQ, expensesQ, decisionsQ, aliasesQ, syncsQ, monthsQ, fingerprintsQ, labelsQ]
  return {
    movementsQ, categoriesQ, expensesQ, decisionsQ, aliasesQ, syncsQ, monthsQ, fingerprintsQ, labelsQ,
    loading: all.some((q) => q.isLoading),
    error: (all.find((q) => q.error)?.error as Error | undefined) ?? null,
    refetchAll: () => Promise.all(all.map((q) => q.refetch())),
  }
}
export const RECON_INVALIDATE = [RECON_KEYS.decisions, RECON_KEYS.aliases, RECON_KEYS.months, RECON_KEYS.expenses, RECON_KEYS.syncs, CF_KEYS.movements, RECON_KEYS.labels, RECON_KEYS.fingerprints]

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
