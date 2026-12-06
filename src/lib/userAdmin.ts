// Repair 54 — browser side of user deactivation (admin only). Every call: 10s AbortController + Promise.race
// (a hung request can never leave a button stuck); the caller also arms useSaveWatchdog (Repair 14).
import { supabase } from '@/lib/supabase'

export const TIMEOUT_MSG = 'השמירה לא הושלמה — פג זמן. בדוק חיבור לאינטרנט ונסה שנית.'

export type OpenDeal = {
  id: string
  client_name: string | null
  position_name: string | null
  candidate_name: string | null
  close_date: string | null
  is_open_placement: boolean
  awaiting_collection: boolean
  unpaid_amount: number
}

export type OffboardingSummary = {
  open_deals: OpenDeal[]
  unbilled_hours: { count: number; hours: number }
  pending_edit_requests: number
  record_counts: Record<string, number>
  total_records: number
}

function withTimeout<T>(p: PromiseLike<T>, controller: AbortController, ms = 10000): Promise<T> {
  const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'AbortError')), ms)
  return Promise.race([
    Promise.resolve(p),
    new Promise<never>((_, reject) => {
      if (controller.signal.aborted) { reject(new DOMException('timeout', 'AbortError')); return }
      controller.signal.addEventListener('abort', () => reject(new DOMException('timeout', 'AbortError')), { once: true })
    }),
  ]).finally(() => clearTimeout(timer))
}

export const isTimeout = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

/** Hebrew message of any error thrown by these helpers. */
export function errorText(e: unknown, fallback = 'שגיאה'): string {
  if (isTimeout(e)) return TIMEOUT_MSG
  return e instanceof Error && e.message ? e.message : fallback
}

/** functions.invoke with the timeout; a non-2xx answer throws its JSON `error` (Hebrew) + `code`. */
export async function invokeUserFn<T = Record<string, unknown>>(name: string, body: Record<string, unknown>): Promise<T> {
  const controller = new AbortController()
  const { data, error } = await withTimeout(supabase.functions.invoke(name, { body, signal: controller.signal }), controller)
  if (error) {
    let msg = error.message
    let code: string | undefined
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      try { const j = await ctx.json(); if (j?.error) msg = String(j.error); code = j?.code } catch { /* not JSON */ }
    }
    throw Object.assign(new Error(msg), { code })
  }
  if (data?.error) throw Object.assign(new Error(String(data.error)), { code: data.code })
  return data as T
}

export async function fetchOffboardingSummary(userId: string): Promise<OffboardingSummary> {
  const controller = new AbortController()
  const { data, error } = await withTimeout(
    supabase.rpc('user_offboarding_summary', { p_user_id: userId }).abortSignal(controller.signal), controller)
  if (error) throw new Error(error.message)
  return data as OffboardingSummary
}

export async function fetchRecordTotals(): Promise<Map<string, number>> {
  const controller = new AbortController()
  const { data, error } = await withTimeout(supabase.rpc('user_record_totals').abortSignal(controller.signal), controller)
  if (error) throw new Error(error.message)
  return new Map(((data ?? []) as { user_id: string; total_records: number }[]).map((r) => [r.user_id, Number(r.total_records)]))
}

export function setUserActive(userId: string, active: boolean, reassign?: { to_user_id: string; transaction_ids: string[] }) {
  return invokeUserFn<{ ok: boolean }>('set-user-active', { user_id: userId, active, ...(reassign ? { reassign } : {}) })
}
