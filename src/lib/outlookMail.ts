// Repair 46 — browser side of the Outlook (Microsoft Graph) connection, the "בטל הפקה" action and the client e-mail.
// ONE call per user click (no polling, no automatic retry). Tokens never reach the browser: the connection status comes from
// the RPC get_my_mail_connection(), which returns {connected, ms_upn, connected_at, last_error} and nothing else.
import { supabase } from '@/lib/supabase'

export type MailConnection = {
  connected: boolean; ms_upn: string | null; connected_at: string | null; last_error: string | null
  /** Repair 68: the scopes granted at the last connect; files_ok = Files.Read.All granted (bank/card sync) */
  granted_scopes?: string | null; files_ok?: boolean
}
export type CallResult<T> = { ok: true; data: T } | { ok: false; code: string; error: string }

const NETWORK = 'לא התקבלה תשובה מהשרת — בדוק את החיבור ונסה שוב'

export async function fetchMailConnection(): Promise<MailConnection | null> {
  const { data, error } = await supabase.rpc('get_my_mail_connection')
  if (error || !data) return null
  return data as MailConnection
}

async function callFn<T>(name: string, body: Record<string, unknown>, timeoutMs: number): Promise<CallResult<T>> {
  const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), timeoutMs))
  let res
  try {
    res = await Promise.race([supabase.functions.invoke(name, { body }), timeout])
  } catch {
    return { ok: false, code: 'network', error: NETWORK }
  }
  if (res === 'timeout') return { ok: false, code: 'network', error: NETWORK }
  if (res.error) {
    const status = (res.error as { context?: { status?: number } }).context?.status
    return { ok: false, code: status === 403 ? 'forbidden' : 'http', error: status === 403 ? 'הפעולה זמינה למנהל המערכת בלבד' : 'שגיאה בשרת — נסה שוב בעוד כמה דקות' }
  }
  const d = res.data as ({ ok?: boolean; code?: string; error?: string } & Record<string, unknown>) | null
  if (!d?.ok) return { ok: false, code: d?.code ?? 'unknown', error: d?.error ?? 'שגיאה בשרת — נסה שוב בעוד כמה דקות' }
  return { ok: true, data: d as unknown as T }
}

/** Gets the Microsoft sign-in URL and sends the browser there (Oren signs in on Microsoft's own page). */
export async function startOutlookConnect(): Promise<string | null> {
  const r = await callFn<{ url: string }>('ms-oauth-start', {}, 30000)
  if (!r.ok) return r.error
  window.location.assign(r.data.url)
  return null
}

export type ReleaseResult = { released: true; old_invoice_number: string | null; pdf_moved_to: string | null; warning: string | null }
export const releasePaperlessIssue = (eventId: string) =>
  callFn<ReleaseResult>('release-paperless-issue', { event_id: eventId, confirmed: true }, 30000)

export type SendResult = { sent: true; marked: boolean; send_date?: string; warning?: string; to: string[]; saved_to_client?: string[]; save_warning?: string | null }
export const sendBillingEmail = (body: {
  event_id: string
  to: string[]
  body: string
  upsell_key: string | null
  report_pdf_b64: string
  /** Repair 75: ticked new recipients to append to clients.email after a successful send (server re-validates) */
  save_to_client?: string[]
  save_client_id?: string | null
}) => callFn<SendResult>('send-billing-email', body, 120000)

export function bytesToBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** Hebrew text for the ?outlook=error&reason=… the callback redirects back with. */
export const OUTLOOK_ERROR_TEXT: Record<string, string> = {
  state: 'פג תוקף ההתחברות — נסה שוב',
  denied: 'ההתחברות בוטלה',
  code: 'התשובה מ-Microsoft חסרה — נסה שוב',
  forbidden: 'החיבור זמין למנהל המערכת בלבד',
  token: 'Microsoft דחתה את ההתחברות — נסה שוב',
  no_refresh: 'לא התקבל אישור לגישה מתמשכת — נסה שוב',
  me: 'לא ניתן לאמת את החשבון — נסה שוב',
  wrong_account: 'החשבון שנבחר אינו oren@banani-hr.com — לא נשמר דבר. בחר את החשבון הנכון',
  store: 'שגיאה בשמירת החיבור — נסה שוב',
  server: 'שגיאה בשרת — נסה שוב',
}

// Repair 50 — one payment reminder per client (admin only; the server re-validates everything and builds subject + attachments).
export type ReminderSendResult = { sent: true; logged: boolean; count: number; attached: number; to: string[]; saved_to_client?: string[]; save_warning?: string | null }
export const sendPaymentReminder = (body: {
  client_id: string
  event_ids: string[]
  to: string[]
  body: string
  level: 1 | 2
  /** Repair 75: see sendBillingEmail */
  save_to_client?: string[]
  save_client_id?: string | null
}) => callFn<ReminderSendResult>('send-payment-reminder', body, 120000)

/** Repair 68: syncs the bank + card exports from the SharePoint FINANCE folder (finance-sync; read-only on Microsoft). */
export type FinanceSyncResult = { run_id: string; files_seen: number; files_changed: number; rows_inserted: number; balance_inserted: string | null; errors: string[] }
export const syncFinance = () => callFn<FinanceSyncResult>('finance-sync', { action: 'sync' }, 140000)
