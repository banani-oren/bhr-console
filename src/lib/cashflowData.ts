// Repair 62 — data layer of /cashflow (admin only; RLS lets nobody else read the cashflow_* tables).
// One query key per table; the page builds the forecast from them with the pure engine in cashflow.ts.
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { fetchBonusEvents, type BonusEvent } from '@/lib/bonus'
import type { CfBalance, CfClient, CfDeal, CfEvent, CfExpense, CfSettings } from '@/lib/cashflow'
import type { CfScenarioItem } from '@/lib/cashflowPlan'
import type { Profile } from '@/lib/types'

export const CF_KEYS = {
  settings: ['cashflow', 'settings'] as const,
  expenses: ['cashflow', 'expenses'] as const,
  balances: ['cashflow', 'balances'] as const,
  sources: ['cashflow', 'sources'] as const,
  scenario: ['cashflow', 'scenario'] as const, // Repair 63
}

export type CfSettingsRow = CfSettings & { id: string }

const must = <T,>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message)
  return r.data as T
}

export const useCfSettings = () => useQuery({
  queryKey: CF_KEYS.settings,
  queryFn: async () => must(await supabase.from('cashflow_settings').select('*').maybeSingle()) as CfSettingsRow | null,
})
export const useCfExpenses = () => useQuery({
  queryKey: CF_KEYS.expenses,
  queryFn: async () => (must(await supabase.from('cashflow_expenses').select('*').order('category').order('created_at').order('name')) as CfExpense[])
    .map((e) => ({ ...e, amount_agorot: Number(e.amount_agorot) })),
})
export const useCfBalances = () => useQuery({
  queryKey: CF_KEYS.balances,
  queryFn: async () => (must(await supabase.from('cashflow_bank_balances').select('id, as_of, amount_agorot, note, created_at')
    .order('as_of', { ascending: false }).order('created_at', { ascending: false })) as CfBalance[])
    .map((b) => ({ ...b, amount_agorot: Number(b.amount_agorot) })),
})

export type CfSources = { events: CfEvent[]; deals: CfDeal[]; clients: CfClient[]; serviceTypes: { id: string; name: string }[] }
/** The billing data the inflows and the taxes are computed from — one batch, no per-row query. */
export const useCfSources = () => useQuery({
  queryKey: CF_KEYS.sources,
  queryFn: async (): Promise<CfSources> => {
    // Repair 63: + invoice_sent / invoice_send_date (insights), service type + close date (average per placement)
    const [ev, tx, cl, st] = await Promise.all([
      supabase.from('billing_events').select('id, transaction_id, amount, status, description, invoice_number, invoice_date, due_date, billing_date, payment_date, invoice_sent, invoice_send_date'),
      supabase.from('transactions').select('id, client_id, client_name, net_invoice_amount, placement_status, needs_approval, approved_at, position_name, candidate_name, service_type, service_type_id, close_date'),
      supabase.from('clients').select('id, name, payment_terms'),
      supabase.from('service_types').select('id, name'),
    ])
    return { events: must(ev) as CfEvent[], deals: must(tx) as CfDeal[], clients: must(cl) as CfClient[], serviceTypes: must(st) as { id: string; name: string }[] }
  },
})

/** Same query keys as BonusWidget / Bonuses, so the bonus rows read the very same cache as /bonuses. */
export const useBonusProfiles = () => useQuery<Profile[]>({
  queryKey: ['profiles-with-bonus'],
  queryFn: async () => must(await supabase.from('profiles').select('*').not('bonus_model', 'is', null)) as Profile[],
})
export const useBonusEvents = () => useQuery<BonusEvent[]>({
  queryKey: ['bonus-events'],
  queryFn: () => fetchBonusEvents(supabase),
})

export type ExpenseDraft = Omit<CfExpense, 'id'>

export async function saveExpense(id: string | null, draft: ExpenseDraft): Promise<void> {
  const payload = {
    name: draft.name.trim(), category: draft.category, amount_agorot: draft.amount_agorot, includes_vat: draft.includes_vat,
    frequency: draft.frequency, day_of_month: draft.day_of_month, start_month: draft.start_month, end_month: draft.end_month,
    installments_count: draft.frequency === 'installments' ? draft.installments_count : null,
    review_note: draft.review_note?.trim() ? draft.review_note.trim() : null, active: draft.active,
    // Repair 63: the optional tag travels only when the dialog sent one (undefined → column untouched)
    ...(draft.tag !== undefined ? { tag: draft.tag || null } : {}),
  }
  const r = id
    ? await supabase.from('cashflow_expenses').update(payload).eq('id', id).select('id')
    : await supabase.from('cashflow_expenses').insert(payload).select('id')
  if (r.error) throw new Error(r.error.message)
  if (!r.data?.length) throw new Error('השמירה נדחתה (אין הרשאה)')
}
export async function setExpenseActive(id: string, active: boolean) {
  const r = await supabase.from('cashflow_expenses').update({ active }).eq('id', id).select('id')
  if (r.error) throw new Error(r.error.message)
  if (!r.data?.length) throw new Error('העדכון נדחה (אין הרשאה)')
}
export async function deleteExpense(id: string) {
  const r = await supabase.from('cashflow_expenses').delete().eq('id', id).select('id')
  if (r.error) throw new Error(r.error.message)
  if (!r.data?.length) throw new Error('המחיקה נדחתה (אין הרשאה)')
}
export async function addBalance(asOf: string, amountAgorot: number, note: string | null) {
  const r = await supabase.from('cashflow_bank_balances').insert({ as_of: asOf, amount_agorot: amountAgorot, note: note?.trim() || null }).select('id')
  if (r.error) throw new Error(r.error.message)
  if (!r.data?.length) throw new Error('השמירה נדחתה (אין הרשאה)')
}
export async function updateSettings(id: string, patch: Partial<CfSettings>) {
  const r = await supabase.from('cashflow_settings').update(patch).eq('id', id).select('id')
  if (r.error) throw new Error(r.error.message)
  if (!r.data?.length) throw new Error('השמירה נדחתה (אין הרשאה)')
}

// ── Repair 63: the savings scenario (a draft — never changes a real expense until "החל") ──
export const useCfScenario = () => useQuery({
  queryKey: CF_KEYS.scenario,
  queryFn: async () => (must(await supabase.from('cashflow_scenario_items').select('id, expense_id, action, from_month, new_amount_agorot').order('created_at')) as CfScenarioItem[])
    .map((i) => ({ ...i, new_amount_agorot: i.new_amount_agorot == null ? null : Number(i.new_amount_agorot) })),
})
/** One scenario row per expense (upsert on expense_id). */
export async function saveScenarioItem(expenseId: string, action: 'pause' | 'amount', fromMonth: string, amountAgorot: number | null) {
  const r = await supabase.from('cashflow_scenario_items')
    .upsert({ expense_id: expenseId, action, from_month: fromMonth, new_amount_agorot: action === 'amount' ? amountAgorot : null }, { onConflict: 'expense_id' })
    .select('id')
  if (r.error) throw new Error(r.error.message)
  if (!r.data?.length) throw new Error('השמירה נדחתה (אין הרשאה)')
}
export async function deleteScenarioItem(expenseId: string) {
  const r = await supabase.from('cashflow_scenario_items').delete().eq('expense_id', expenseId).select('id')
  if (r.error) throw new Error(r.error.message)
}
export async function clearScenario() {
  const r = await supabase.from('cashflow_scenario_items').delete().not('id', 'is', null).select('id')
  if (r.error) throw new Error(r.error.message)
}
/** cashflow_apply_scenario(): applies every item to the real expenses (one DB transaction) and clears the scenario. */
export async function applyScenarioToExpenses(): Promise<{ paused: number; changed: number; new_rows: number }> {
  const r = await supabase.rpc('cashflow_apply_scenario')
  if (r.error) throw new Error(r.error.message)
  return r.data as { paused: number; changed: number; new_rows: number }
}

/** Hebrew text for a failed save (DB check violations included). */
export function cfErrorText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (/check constraint|violates/i.test(m)) return 'הערך אינו תקין — בדוק את השדות'
  if (/fetch|network|Failed to fetch/i.test(m)) return 'אין חיבור לשרת — נסה שוב'
  return /[֐-׿]/.test(m) ? m : 'השמירה נכשלה — נסה שוב'
}
