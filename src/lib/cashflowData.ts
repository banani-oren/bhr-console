// Repair 62 — data layer of /cashflow (admin only; RLS lets nobody else read the cashflow_* tables).
// One query key per table; the page builds the forecast from them with the pure engine in cashflow.ts.
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { fetchBonusEvents, type BonusEvent } from '@/lib/bonus'
import type { HoursRow } from '@/lib/hoursForecast'
import { DEFAULT_SETTINGS, addMonths, bonusInputs, buildCashflow, type CfBalance, type CfClient, type CfDeal, type CfEvent, type CfExpense, type CfInput, type CfSettings } from '@/lib/cashflow'
import {
  RECOVER_DEFAULT, clampRecover, currentMonthTarget, planHorizon, recoverByMonth, requiredRevenuePlan, type CfScenarioItem,
} from '@/lib/cashflowPlan'
import { jerusalemYearMonth } from '@/lib/finance'
import { cardSchedules, decToAgorot, upcomingSettlements, type FinCat, type FinMov } from '@/lib/financeMoney'
import type { Profile } from '@/lib/types'
import { usePayrollMonths } from '@/lib/pnlData'
import { salaryPayslips } from '@/lib/payroll'

export const CF_KEYS = {
  settings: ['cashflow', 'settings'] as const,
  expenses: ['cashflow', 'expenses'] as const,
  balances: ['cashflow', 'balances'] as const,
  sources: ['cashflow', 'sources'] as const,
  scenario: ['cashflow', 'scenario'] as const, // Repair 63
  movements: ['cashflow', 'finance-movements'] as const, // Repair 68
  finCategories: ['cashflow', 'finance-categories'] as const,
  finSync: ['cashflow', 'finance-sync'] as const,
}

// ── Repair 68: imported bank + card movements (admin only by RLS) ──
const MOV_COLS = 'id, source, account_ref, txn_date, charge_date, description, merchant_norm, amount, kind, category_id, original_amount, original_currency, provider_category, value_date, reference, balance_after, txn_type, provider_note, fx_rate, pay_method' // Repair 71: + row details
/** Every movement (paged — PostgREST returns at most 1000 rows per request). */
export async function fetchFinanceMovements(): Promise<FinMov[]> {
  const out: FinMov[] = []
  for (let from = 0; ; from += 1000) {
    const rows = must(await supabase.from('finance_movements').select(MOV_COLS).order('charge_date').order('id').range(from, from + 999)) as (Omit<FinMov, 'amount' | 'original_amount' | 'balance_after'> & { amount: string; original_amount: string | null; balance_after: string | null })[]
    for (const r of rows) out.push({ ...r, amount: decToAgorot(r.amount), original_amount: r.original_amount == null ? null : decToAgorot(r.original_amount), balance_after: r.balance_after == null ? null : decToAgorot(r.balance_after) })
    if (rows.length < 1000) return out
  }
}
export const useFinanceMovements = () => useQuery({ queryKey: CF_KEYS.movements, queryFn: fetchFinanceMovements })
export const useFinanceCategories = () => useQuery({
  queryKey: CF_KEYS.finCategories,
  queryFn: async () => must(await supabase.from('finance_categories').select('id, name, savable, sort, hint').order('sort')) as FinCat[],
})
export type FinSyncState = { last_synced_at: string | null; lastRun: { finished_at: string | null; trigger: string; rows_inserted: number; errors: unknown[] } | null }
export const useFinanceSyncState = () => useQuery({
  queryKey: CF_KEYS.finSync,
  queryFn: async (): Promise<FinSyncState> => {
    const [st, run] = await Promise.all([
      supabase.from('finance_sync_settings').select('last_synced_at').maybeSingle(),
      supabase.from('finance_sync_runs').select('finished_at, trigger, rows_inserted, errors').order('started_at', { ascending: false }).limit(1),
    ])
    return { last_synced_at: (must(st) as { last_synced_at: string | null } | null)?.last_synced_at ?? null, lastRun: ((must(run) as FinSyncState['lastRun'][]) ?? [])[0] ?? null }
  },
})
/** "לא משויך" → a category for one merchant (rule + every movement of that merchant; audited). */
export async function assignMerchantCategory(merchant: string, categoryId: string): Promise<{ movements: number }> {
  const r = await supabase.rpc('finance_assign_merchant', { p_merchant: merchant, p_category: categoryId })
  if (r.error) throw new Error(r.error.message)
  return r.data as { movements: number }
}

/** Repair 64: + recover_months (THE plan decision, 1–24) and its server-stamped recover_months_set_at */
export type CfSettingsRow = CfSettings & {
  id: string; recover_months?: number | null; recover_months_set_at?: string | null
  /** Repair 66: the business account's credit line (agorot, null = not set) — the "מסגרת" line in Block 1 */
  credit_limit_agorot?: number | string | null
}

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

export type CfSources = { events: CfEvent[]; deals: CfDeal[]; clients: CfClient[]; serviceTypes: { id: string; name: string }[]; hours: HoursRow[] }
/** The billing data the inflows and the taxes are computed from — one batch, no per-row query. */
export const useCfSources = () => useQuery({
  queryKey: CF_KEYS.sources,
  queryFn: async (): Promise<CfSources> => {
    // Repair 63: + invoice_sent / invoice_send_date (insights), service type + close date (average per placement)
    // Repair 66: + hours deals' kind / period, client hourly_rate, and every hours row not linked to a deal (unbilled hours)
    const [ev, tx, cl, st, hr] = await Promise.all([
      supabase.from('billing_events').select('id, transaction_id, amount, status, description, invoice_number, invoice_date, due_date, billing_date, payment_date, invoice_sent, invoice_send_date, advance_applied, paperless_issue_status'),
      supabase.from('transactions').select('id, client_id, client_name, net_invoice_amount, placement_status, needs_approval, approved_at, position_name, candidate_name, service_type, service_type_id, close_date, work_start_date, kind, period_start, period_end, custom_fields'),
      supabase.from('clients').select('id, name, payment_terms, hourly_rate'),
      supabase.from('service_types').select('id, name'),
      supabase.from('hours_log').select('client_id, client_name, hours, month, year').is('billed_transaction_id', null),
    ])
    return { events: must(ev) as CfEvent[], deals: must(tx) as CfDeal[], clients: must(cl) as CfClient[], serviceTypes: must(st) as { id: string; name: string }[], hours: must(hr) as HoursRow[] }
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

// ── Repair 64: the persisted plan decision + the "plan basis" shared by /cashflow, the dashboard and /m/dashboard ──
/** Saves "בכמה חודשים לסגור את המינוס?" (the server stamps recover_months_set_at; the audit trigger logs the change). */
export async function saveRecoverMonths(id: string, months: number) {
  const r = await supabase.from('cashflow_settings').update({ recover_months: clampRecover(months) }).eq('id', id).select('id, recover_months, recover_months_set_at')
  if (r.error) throw new Error(r.error.message)
  if (!r.data?.length) throw new Error('השמירה נדחתה (אין הרשאה)')
}

/**
 * THE plan every surface shows (one computation, so the dashboard target and /cashflow can never disagree):
 * input = the persisted settings (incl. the "כולל באיחור" / "כולל צפי" toggles), private expenses INCLUDED (the
 * default of the per-screen "כולל פרטי" switch), horizon = planHorizon(N); plan = requiredRevenuePlan to
 * current month + N − 1; target = the current month's numbers. Admin only (RLS): mount it only for an admin.
 */
export function usePlanBasis() {
  const today = jerusalemYearMonth().today
  const ym0 = today.slice(0, 7)
  const settingsQ = useCfSettings()
  const expensesQ = useCfExpenses()
  const balancesQ = useCfBalances()
  const sourcesQ = useCfSources()
  const profilesQ = useBonusProfiles()
  const bonusEventsQ = useBonusEvents()
  const movementsQ = useFinanceMovements() // Repair 68: card settlement rules + imported upcoming settlements
  const payrollQ = usePayrollMonths() // Repair 80: עידית's payslips → the salary rows (a failure = the fixed rows, never blocks)
  const queries = [settingsQ, expensesQ, balancesQ, sourcesQ, profilesQ, bonusEventsQ, movementsQ]
  const loading = queries.some((q) => q.isLoading) || payrollQ.isLoading
  const error = queries.find((q) => q.error)?.error ?? null
  const settings = settingsQ.data ?? null
  const recoverMonths = clampRecover(settings?.recover_months ?? RECOVER_DEFAULT)
  const horizon = planHorizon(recoverMonths)
  const input: CfInput | null = useMemo(() => {
    if (!sourcesQ.data || !expensesQ.data || !balancesQ.data || !movementsQ.data) return null
    const s = settings ?? DEFAULT_SETTINGS
    const profiles = (profilesQ.data ?? []).filter((p) => p.status !== 'inactive')
    // bonuses far enough for any decision (a bonus paid after the horizon is never placed — proven by the parity checks)
    const bonuses = bonusInputs(profiles, bonusEventsQ.data ?? [], ym0, addMonths(ym0, -24), addMonths(ym0, 30))
    return {
      today, settings: s, expenses: expensesQ.data, balances: balancesQ.data,
      events: sourcesQ.data.events, deals: sourcesQ.data.deals, clients: sourcesQ.data.clients, bonuses,
      includePrivate: true, includeOverdue: s.include_overdue_in_current_month, includePlanned: s.include_planned_not_invoiced,
      // Repair 65: resolved service names → isOpenRecruitment ("בתהליך גיוס" remainders leave the forecast)
      serviceNames: Object.fromEntries(sourcesQ.data.serviceTypes.map((t) => [t.id, t.name])),
      // Repair 66: unbilled שירות משאבי אנוש hours → inflow of the next month (hoursForecast.ts)
      hours: sourcesQ.data.hours,
      // Repair 68: a card-paid expense leaves the bank on its card's settlement date; imported settlements = actual totals
      cards: { schedules: cardSchedules(movementsQ.data, today), settlements: upcomingSettlements(movementsQ.data, today) },
      // Repair 80: a salary row pays the net of עידית's payslip of the previous month (when there is one)
      payslips: salaryPayslips(expensesQ.data, payrollQ.data ?? []),
    }
  }, [today, ym0, settings, expensesQ.data, balancesQ.data, sourcesQ.data, profilesQ.data, bonusEventsQ.data, movementsQ.data, payrollQ.data])
  const base = useMemo(() => (input ? buildCashflow({ ...input, horizon }) : null), [input, horizon])
  const plan = useMemo(() => (input ? requiredRevenuePlan({ ...input, horizon }, { recoverByMonth: recoverByMonth(today, recoverMonths) }) : null), [input, horizon, today, recoverMonths])
  const target = useMemo(() => (input && plan ? currentMonthTarget(input, plan, recoverMonths) : null), [input, plan, recoverMonths])
  return { today, settings, recoverMonths, horizon, input, base, plan, target, loading, error, sources: sourcesQ.data ?? null, movements: movementsQ.data ?? null }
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
