// Repair 78 — data of the "רווח והפסד" tab (admin only; RLS admin). Reuses the recon data (movements, Paperless expenses,
// decisions …) so the "חסרה חשבונית" reason runs the SAME matcher as "התאמת הוצאות". Writes: pnl_account_map only.
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { IditLineIn, PnlIncomeDoc, PnlPaidEvent } from '@/lib/pnl'

const must = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data }
const toAg = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 100)

export const PNL_KEYS = {
  income: ['pnl', 'income'] as const,
  reports: (y: number) => ['pnl', 'reports', y] as const,
  lines: (id: string | null) => ['pnl', 'lines', id] as const,
  map: ['pnl', 'map'] as const,
  syncs: ['pnl', 'syncs'] as const,
  paid: ['pnl', 'paid'] as const,
  forwards: ['pnl', 'forwards'] as const,
  payroll: ['pnl', 'payroll'] as const, // Repair 80
}
export type IditReport = { id: string; tax_year: number; as_of: string | null; received_at: string; status: 'ok' | 'mismatch' | 'parse_error'; error: string | null; attachment_name: string; pdf_path: string | null }
export type PnlSync = { kind: 'income' | 'idit' | 'payroll'; status: 'running' | 'ok' | 'error'; started_at: string; finished_at: string | null; detail: Record<string, unknown> | null; error: string | null; trigger: string }

async function pages<T>(q: (from: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let f = 0; ; f += 1000) { const rows = must(await q(f)) ?? []; out.push(...rows); if (rows.length < 1000) return out }
}

export function usePnlData(year: number) {
  const incomeQ = useQuery({
    queryKey: PNL_KEYS.income,
    queryFn: async () => (await pages<{ id: string; doc_date: string; doc_type: string; doc_number: string | null; client_name: string | null; amount_ex_vat: string }>((f) =>
      supabase.from('paperless_income_docs').select('id, doc_date, doc_type, doc_number, client_name, amount_ex_vat').is('removed_at', null).order('doc_date').range(f, f + 999)))
      .map((d): PnlIncomeDoc => ({ id: d.id, doc_date: d.doc_date, doc_type: d.doc_type, doc_number: d.doc_number, client_name: d.client_name, amount: toAg(d.amount_ex_vat) })),
  })
  const reportsQ = useQuery({
    queryKey: PNL_KEYS.reports(year),
    queryFn: async () => must(await supabase.from('idit_pnl_reports').select('id, tax_year, as_of, received_at, status, error, attachment_name, pdf_path').eq('tax_year', year).order('received_at', { ascending: false })) as IditReport[],
  })
  // the newest report of the year that passed validation is the one compared (history kept)
  const current = (reportsQ.data ?? []).find((r) => r.status === 'ok') ?? null
  const latest = (reportsQ.data ?? [])[0] ?? null
  const linesQ = useQuery({
    queryKey: PNL_KEYS.lines(current?.id ?? null),
    enabled: !!current,
    queryFn: async () => (must(await supabase.from('idit_pnl_lines').select('section, account, kind, amounts, total').eq('report_id', current!.id).order('line_no')) as { section: string; account: string; kind: IditLineIn['kind']; amounts: (string | number)[]; total: string | number }[])
      .map((l): IditLineIn => ({ section: l.section, account: l.account, kind: l.kind, amounts: l.amounts.map(Number), total: Number(l.total) })),
  })
  const mapQ = useQuery({ queryKey: PNL_KEYS.map, queryFn: async () => must(await supabase.from('pnl_account_map').select('account, section, source').order('section')) as { account: string; section: string; source: string }[] })
  const syncsQ = useQuery({ queryKey: PNL_KEYS.syncs, queryFn: async () => must(await supabase.from('pnl_syncs').select('kind, status, started_at, finished_at, detail, error, trigger').order('started_at', { ascending: false }).limit(20)) as PnlSync[] })
  const paidQ = useQuery({
    queryKey: PNL_KEYS.paid,
    queryFn: async () => (await pages<{ id: string; payment_date: string; amount: string; transaction_id: string | null; transactions: { client_name: string | null } | { client_name: string | null }[] | null }>((f) =>
      supabase.from('billing_events').select('id, payment_date, amount, transaction_id, transactions(client_name)').not('payment_date', 'is', null).neq('status', 'cancelled').order('payment_date').range(f, f + 999)))
      .map((e): PnlPaidEvent => ({ id: e.id, payment_date: e.payment_date, amount: toAg(e.amount), client_name: (Array.isArray(e.transactions) ? e.transactions[0]?.client_name : e.transactions?.client_name) ?? null, transaction_id: e.transaction_id })),
  })
  const forwardsQ = useQuery({ queryKey: PNL_KEYS.forwards, queryFn: async () => must(await supabase.from('invoice_forwards').select('movement_id, result, subject, created_at').eq('result', 'ingested')) as { movement_id: string; result: string; subject: string | null; created_at: string }[] })
  const all = [incomeQ, reportsQ, mapQ, syncsQ, paidQ, forwardsQ]
  return {
    incomeQ, reportsQ, linesQ, mapQ, syncsQ, paidQ, forwardsQ, current, latest,
    loading: all.some((q) => q.isLoading) || (!!current && linesQ.isLoading),
    error: (([...all, linesQ].find((q) => q.error)?.error) as Error | undefined) ?? null,
    refetchAll: () => Promise.all([...all, linesQ].map((q) => q.refetch())),
  }
}

// ── Repair 80: עידית's payslips (payroll_months, admin RLS) ──
export type PayrollMonth = {
  id: string; employee_key: string; profile_id: string | null; employee_name: string; work_month: string; status: 'ok' | 'mismatch'; error: string | null
  gross: number; deductions: number; net: number; employer_bl: number; employer_pension: number; employer_severance: number; employer_study_fund: number; employer_other: number
  final_payslip: boolean; received_at: string; is_current: boolean
  /** the console person's name when matched ("נועה פולק"), else the printed name */
  display_name: string
}
const PAYROLL_COLS = 'id, employee_key, profile_id, employee_name, work_month, status, error, gross, deductions, net, employer_bl, employer_pension, employer_severance, employer_study_fund, employer_other, final_payslip, received_at, is_current, profiles(full_name)'
type PayrollRaw = { profiles: { full_name: string | null } | { full_name: string | null }[] | null } & Omit<PayrollMonth, 'display_name' | 'gross' | 'deductions' | 'net' | 'employer_bl' | 'employer_pension' | 'employer_severance' | 'employer_study_fund' | 'employer_other'> & Record<'gross' | 'deductions' | 'net' | 'employer_bl' | 'employer_pension' | 'employer_severance' | 'employer_study_fund' | 'employer_other', string>
/** every payslip row (current + history + mismatches), amounts in agorot */
export async function fetchPayrollMonths(): Promise<PayrollMonth[]> {
  return (await pages<PayrollRaw>((f) => supabase.from('payroll_months').select(PAYROLL_COLS).order('work_month').order('received_at').range(f, f + 999)))
    .map(({ profiles, ...r }) => ({ ...r, display_name: (Array.isArray(profiles) ? profiles[0]?.full_name : profiles?.full_name) || r.employee_name, gross: toAg(r.gross), deductions: toAg(r.deductions), net: toAg(r.net), employer_bl: toAg(r.employer_bl), employer_pension: toAg(r.employer_pension), employer_severance: toAg(r.employer_severance), employer_study_fund: toAg(r.employer_study_fund), employer_other: toAg(r.employer_other) }))
}
export const usePayrollMonths = () => useQuery({ queryKey: PNL_KEYS.payroll, queryFn: fetchPayrollMonths })
/** employer costs other than ב"ל = עידית's "נלוות לשכר עבודה" */
export const employerRelated = (p: Pick<PayrollMonth, 'employer_pension' | 'employer_severance' | 'employer_study_fund' | 'employer_other'>) => p.employer_pension + p.employer_severance + p.employer_study_fund + p.employer_other

/** Repair 80: "טען תלושים" — pnl-sync load_payslips, repeated while the server says `more` (≤ 25 calls; each call reads at
 *  most 6 attachments). Never throws. */
export async function loadPayslipsAll(onProgress?: (read: number) => void): Promise<{ ok: boolean; error?: string; read: number; new: number; replaced: number; mismatch: number; other: number }> {
  const tot = { read: 0, new: 0, replaced: 0, mismatch: 0, other: 0 }
  for (let k = 0; k < 25; k++) {
    let r: { ok?: boolean; error?: string; more?: boolean } & Partial<typeof tot>
    try {
      const { data, error } = await supabase.functions.invoke('pnl-sync', { body: { action: 'load_payslips' } })
      if (error || !data) return { ok: false, error: 'לא ניתן לטעון תלושים כרגע — נסה שוב בעוד רגע', ...tot }
      r = data
    } catch { return { ok: false, error: 'לא ניתן לטעון תלושים כרגע — נסה שוב בעוד רגע', ...tot } }
    if (!r.ok) return { ok: false, error: r.error ?? 'שגיאה', ...tot }
    for (const key of Object.keys(tot) as (keyof typeof tot)[]) tot[key] += Number(r[key] ?? 0)
    onProgress?.(tot.read)
    if (!r.more) return { ok: true, ...tot }
  }
  return { ok: true, ...tot }
}

/** ONE call to pnl-sync (load_idit = Graph read-only; sync_income = ONE Paperless search). Never throws. */
export async function callPnlSync(action: 'load_idit' | 'sync_income'): Promise<{ ok: boolean; error?: string; code?: string; [k: string]: unknown }> {
  const fail = action === 'load_idit' ? 'לא ניתן לטעון את הדוח מעידית כרגע — נסה שוב בעוד רגע' : 'לא ניתן לסנכרן מפייפרלס כרגע — נסה שוב בעוד כמה דקות'
  try {
    const { data, error } = await supabase.functions.invoke('pnl-sync', { body: { action } })
    if (error) return { ok: false, error: fail }
    return (data ?? { ok: false, error: fail }) as { ok: boolean; error?: string }
  } catch {
    return { ok: false, error: fail }
  }
}

export async function saveAccountSection(account: string, section: string) {
  must(await supabase.from('pnl_account_map').upsert({ account, section: section.trim(), source: 'manual', updated_at: new Date().toISOString() }, { onConflict: 'account' }))
}

export async function downloadIditPdf(path: string, name: string) {
  const { data, error } = await supabase.storage.from('idit-reports').createSignedUrl(path, 120)
  if (error || !data?.signedUrl) throw new Error('לא ניתן להוריד את הקובץ')
  const blob = await (await fetch(data.signedUrl)).blob()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
