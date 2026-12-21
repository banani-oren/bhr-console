// Repair 70 — browser side of "חשבוניות חסרות במייל": react-query reads of the invoice_* tables (admin SELECT only) and the
// ONE caller of the invoice-mail-search edge function. One call per click — no polling, no automatic retry. Never throws.
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'

export type InvoiceCandidate = {
  movement_id: string; month: string; status: 'found' | 'not_found'; score: number; message_id: string | null; sender: string | null
  sender_name: string | null; subject: string | null; received_at: string | null; attachment_names: string[]; web_link: string | null; searched_at: string
  // Repair 73: what Paperless can read + whether Oren already sent it there
  attachments?: { name: string; contentType: string; size: number; isInline: boolean; kind: string }[]
  doc_kind?: 'document' | 'no_document' | null; supplier_link?: string | null; prior_forward_at?: string | null; prior_forward_subject?: string | null
  // Repair 85: why it was found (domain / supplier / amount / exact_amount / keyword / document) + who found it
  match_reasons?: string[] | null; found_by?: 'manual' | 'auto' | 'scan' | null
}
export type ForwardResult = 'pending' | 'ingested' | 'no_document' | 'duplicate' | 'unknown'
export type InvoiceForward = { id: string; movement_id: string; message_id: string; to_address: string; graph_status: string; created_at: string
  // Repair 73: Paperless's answer (notifications@paperless.tax)
  subject?: string | null; attachment_names?: string[]; result?: ForwardResult | null; result_at?: string | null
  result_detail?: { count: number | null; files: { name: string; reason: string }[]; received_at?: string } | null
  auto?: boolean } // Repair 85: forwarded by a per-supplier rule Oren approved
export type InvoiceMailSettings = { paperless_inbox: string; notify_email: string; idit_email: string | null; idit_name: string | null; idit_confirmed_at: string | null; last_monthly_run_month: string | null
  last_auto_search_at?: string | null; last_inbox_scan_at?: string | null } // Repair 85
export type InvoiceMailRun = { id: string; kind: 'search' | 'monthly' | 'auto'; month: string; trigger: string; step: string | null; status: string; started_at: string; finished_at: string | null; summary: Record<string, unknown> | null; error: string | null }
export type InvoiceOutbox = { id: string; kind: 'missing_list' | 'idit_draft'; month: string; trigger: string; status: string; send_after: string | null; graph_status: string | null; web_link: string | null; created_at: string; sent_at: string | null; subject: string }
export type MonthSummary = {
  month: string; missing: { count: number; amount: number }; found: { count: number; amount: number }; forwarded: { count: number; amount: number }
  notFound: { count: number; amount: number }; searched: number; vatAtRisk: number; vatNotFound: number; vatAfterForward: number
  noDocument?: { count: number; amount: number }; alreadyForwarded?: { count: number; amount: number } // Repair 73
}

export const IM_KEYS = {
  candidates: (month: string) => ['invoice-mail', 'candidates', month] as const,
  forwards: ['invoice-mail', 'forwards'] as const,
  settings: ['invoice-mail', 'settings'] as const,
  runs: ['invoice-mail', 'runs'] as const,
  outbox: (month: string) => ['invoice-mail', 'outbox', month] as const,
  conn: ['invoice-mail', 'conn'] as const,
  inbox: ['invoice-mail', 'inbox-events'] as const, // Repair 85
}
export const IM_INVALIDATE = [['invoice-mail']] as const
const must = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data }

export function useInvoiceMail(month: string) {
  const candidatesQ = useQuery({ queryKey: IM_KEYS.candidates(month), queryFn: async () => must(await supabase.from('invoice_candidates').select('*').eq('month', month)) as InvoiceCandidate[] })
  const forwardsQ = useQuery({ queryKey: IM_KEYS.forwards, queryFn: async () => must(await supabase.from('invoice_forwards').select('id, movement_id, message_id, to_address, graph_status, created_at, subject, attachment_names, result, result_at, result_detail, auto').order('created_at', { ascending: false }).limit(1000)) as InvoiceForward[] })
  const settingsQ = useQuery({ queryKey: IM_KEYS.settings, queryFn: async () => (must(await supabase.from('invoice_mail_settings').select('paperless_inbox, notify_email, idit_email, idit_name, idit_confirmed_at, last_monthly_run_month, last_auto_search_at, last_inbox_scan_at').limit(1)) as InvoiceMailSettings[])[0] ?? null })
  const runsQ = useQuery({ queryKey: IM_KEYS.runs, queryFn: async () => must(await supabase.from('invoice_mail_runs').select('*').order('started_at', { ascending: false }).limit(30)) as InvoiceMailRun[] })
  const outboxQ = useQuery({ queryKey: IM_KEYS.outbox(month), queryFn: async () => must(await supabase.from('invoice_mail_outbox').select('id, kind, month, trigger, status, send_after, graph_status, web_link, created_at, sent_at, subject').eq('month', month).order('created_at', { ascending: false }).limit(20)) as InvoiceOutbox[] })
  const connQ = useQuery({ queryKey: IM_KEYS.conn, queryFn: async () => { const { data } = await supabase.rpc('get_my_mail_connection'); return (data ?? null) as { connected: boolean; last_error: string | null; connected_at: string | null } | null } })
  const all = [candidatesQ, forwardsQ, settingsQ, runsQ, outboxQ]
  return {
    candidatesQ, forwardsQ, settingsQ, runsQ, outboxQ, connQ,
    loading: all.some((q) => q.isLoading),
    error: (all.find((q) => q.error)?.error as Error | undefined) ?? null,
  }
}

export type ImResult<T> = { ok: true; data: T } | { ok: false; code: string; error: string }
const NETWORK = 'לא התקבלה תשובה מהשרת — בדוק את החיבור ונסה שוב'
/** ONE call to invoice-mail-search. Never throws. */
export async function callInvoiceMail<T>(body: Record<string, unknown>, timeoutMs = 150000): Promise<ImResult<T>> {
  const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), timeoutMs))
  let res
  try { res = await Promise.race([supabase.functions.invoke('invoice-mail-search', { body }), timeout]) } catch { return { ok: false, code: 'network', error: NETWORK } }
  if (res === 'timeout') return { ok: false, code: 'network', error: NETWORK }
  if (res.error) {
    const status = (res.error as { context?: { status?: number } }).context?.status
    return { ok: false, code: status === 403 ? 'forbidden' : 'http', error: status === 403 ? 'הפעולה זמינה למנהל המערכת בלבד' : 'שגיאה בשרת — נסה שוב בעוד כמה דקות' }
  }
  const d = res.data as ({ ok?: boolean; code?: string; error?: string } & Record<string, unknown>) | null
  if (!d?.ok) return { ok: false, code: d?.code ?? 'unknown', error: d?.error ?? 'שגיאה בשרת — נסה שוב בעוד כמה דקות' }
  return { ok: true, data: d as unknown as T }
}
/** Repair 73: a found candidate Paperless can read and Oren never sent to the inbox before = forwardable */
export const isForwardable = (c: InvoiceCandidate | undefined) => !!c && c.status === 'found' && c.doc_kind !== 'no_document' && !c.prior_forward_at
/** Repair 73: forwards still waiting for Paperless's answer made in the last `ms` */
export const recentPending = (fwds: InvoiceForward[], nowMs: number, ms: number) =>
  fwds.filter((f) => f.graph_status === 'sent' && (f.result ?? 'pending') === 'pending' && nowMs - Date.parse(f.created_at) < ms)

/** the banner: the last monthly run hit an expired Microsoft connection, or the connection itself carries an error */
export function msExpired(runs: InvoiceMailRun[], conn: { last_error: string | null; connected_at?: string | null } | null): boolean {
  if (conn?.last_error) return true
  const last = runs.find((r) => r.kind === 'monthly' || r.kind === 'auto') // Repair 85: the automatic run too
  if (last?.status !== 'ms_expired') return false
  // reconnected after that run → no banner
  return !(conn?.connected_at && Date.parse(conn.connected_at) > Date.parse(last.started_at))
}

// ── Repair 85: every answer of notifications@paperless.tax (paperless_inbox_events, admin SELECT; written by the edge function) ──
export type InboxEvent = {
  id: string; notification_id: string; received_at: string; subject: string | null; result: 'ingested' | 'no_document' | 'duplicate' | 'other'
  files: { name: string; reason: string }[]; original_sender: string | null; web_link: string | null; forward_id: string | null; movement_id: string | null
  original_message_id: string | null; original_subject: string | null; original_received_at: string | null; original_web_link: string | null
  fix_kind: 'forward_file' | 'open_link' | 'ask_pdf' | 'not_found' | null
  fix_detail: { attachment?: string; size?: number; url?: string; why?: string; draft_link?: string | null; attachments?: { name: string; size: number }[] } | null
  fix_status: 'done' | 'dismissed' | null; fix_result: string | null; fix_at: string | null
}
export const useInboxEvents = () => useQuery({
  queryKey: IM_KEYS.inbox,
  queryFn: async () => must(await supabase.from('paperless_inbox_events').select('*').gte('received_at', new Date(Date.now() - 60 * 86400000).toISOString()).order('received_at', { ascending: false }).limit(300)) as InboxEvent[],
})
