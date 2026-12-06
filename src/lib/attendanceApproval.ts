// Repair 52 — monthly attendance approval: the data layer shared by the admin report, the employee month view, the
// banners and the PDF. Reads go through RLS (attendance_absences / attendance_month_approvals); the three state changes
// are SECURITY DEFINER RPCs (request_attendance_approval · approve_attendance_month · reopen_attendance_month) that
// refuse with a Hebrew message, which is shown as is. Every call has a 10-second abort.
import { supabase } from '@/lib/supabase'
import type { AttendanceLog } from '@/lib/types'
import { shiftMonthKey, type AbsenceKind, type AttendanceAbsence } from '@/lib/attendanceMonth'

export type MonthApproval = {
  id: string
  profile_id: string
  month: string // YYYY-MM-01
  status: 'requested' | 'approved'
  requested_by: string | null
  requested_at: string
  approved_at: string | null
  approved_snapshot: Record<string, unknown> | null
  changed_after_approval: boolean
  changed_at: string | null
}

export const monthStart = (monthKey: string) => `${monthKey}-01`
export const monthKeyOf = (isoDate: string) => isoDate.slice(0, 7)

const withTimeout = async <T,>(run: (signal: AbortSignal) => PromiseLike<T>): Promise<T> => {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(new DOMException('timeout', 'AbortError')), 10000)
  try {
    return await run(c.signal)
  } finally {
    clearTimeout(t)
  }
}

export async function fetchMonthEntries(profileId: string, monthKey: string): Promise<AttendanceLog[]> {
  const { data, error } = await withTimeout((s) =>
    supabase.from('attendance_log').select('*').eq('profile_id', profileId)
      .gte('work_date', monthStart(monthKey)).lt('work_date', monthStart(shiftMonthKey(monthKey, 1)))
      .order('logged_at', { ascending: true }).abortSignal(s))
  if (error) throw error
  return (data ?? []) as AttendanceLog[]
}

export async function fetchMonthAbsences(profileId: string, monthKey: string): Promise<AttendanceAbsence[]> {
  const { data, error } = await withTimeout((s) =>
    supabase.from('attendance_absences').select('id, profile_id, work_date, kind, note').eq('profile_id', profileId)
      .gte('work_date', monthStart(monthKey)).lt('work_date', monthStart(shiftMonthKey(monthKey, 1)))
      .order('work_date', { ascending: true }).abortSignal(s))
  if (error) throw error
  return (data ?? []) as AttendanceAbsence[]
}

export async function fetchMonthApproval(profileId: string, monthKey: string): Promise<MonthApproval | null> {
  const { data, error } = await withTimeout((s) =>
    supabase.from('attendance_month_approvals').select('*').eq('profile_id', profileId).eq('month', monthStart(monthKey))
      .abortSignal(s).maybeSingle())
  if (error) throw error
  return (data as MonthApproval | null) ?? null
}

/** The employee's own months waiting for her approval (banner). */
export async function fetchMyPendingApprovals(profileId: string): Promise<MonthApproval[]> {
  const { data, error } = await withTimeout((s) =>
    supabase.from('attendance_month_approvals').select('*').eq('profile_id', profileId).eq('status', 'requested')
      .order('month', { ascending: true }).abortSignal(s))
  if (error) throw error
  return (data ?? []) as MonthApproval[]
}

const MSG_FAILED = 'הפעולה נכשלה — נסה שוב'
const errText = (e: unknown): string => {
  if (e instanceof DOMException && e.name === 'AbortError') return 'הפעולה לא הושלמה — פג זמן. בדוק חיבור לאינטרנט ונסה שנית.'
  const m = (e as { message?: string } | null)?.message ?? ''
  return /[֐-׿]/.test(m) ? m : MSG_FAILED
}

/** Runs an RPC; returns null on success or a Hebrew error. */
async function rpc(fn: string, args: Record<string, unknown>): Promise<string | null> {
  try {
    const { error } = await withTimeout((s) => supabase.rpc(fn, args).abortSignal(s))
    if (error) return errText(error)
    return null
  } catch (e) {
    return errText(e)
  }
}

export const requestApproval = (profileId: string, monthKey: string) =>
  rpc('request_attendance_approval', { p_profile_id: profileId, p_month: monthStart(monthKey) })
export const approveMonth = (monthKey: string) => rpc('approve_attendance_month', { p_month: monthStart(monthKey) })
export const reopenMonth = (profileId: string, monthKey: string) =>
  rpc('reopen_attendance_month', { p_profile_id: profileId, p_month: monthStart(monthKey) })

/** Sets (insert or change) the absence of a day. Returns null or a Hebrew error (e.g. the DB's workday / has-report refusal). */
export async function saveAbsence(profileId: string, workDate: string, kind: AbsenceKind, note: string | null, existingId?: string): Promise<string | null> {
  try {
    const clean = note?.trim().slice(0, 250) || null
    const { error } = await withTimeout((s) =>
      existingId
        ? supabase.from('attendance_absences').update({ kind, note: clean }).eq('id', existingId).abortSignal(s)
        : supabase.from('attendance_absences').insert({ profile_id: profileId, work_date: workDate, kind, note: clean }).abortSignal(s))
    if (error) return /row-level security/i.test(error.message) ? 'לא ניתן לשנות את החודש הזה' : errText(error)
    return null
  } catch (e) {
    return errText(e)
  }
}

export async function clearAbsence(id: string): Promise<string | null> {
  try {
    const { error } = await withTimeout((s) => supabase.from('attendance_absences').delete().eq('id', id).abortSignal(s))
    if (error) return errText(error)
    return null
  } catch (e) {
    return errText(e)
  }
}

/** dd/MM/yyyy HH:mm in Asia/Jerusalem. */
export function fmtDateTimeIL(iso: string): string {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(iso))
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? ''
  return `${g('day')}/${g('month')}/${g('year')} ${g('hour')}:${g('minute')}`
}
/** dd/MM in Asia/Jerusalem. */
export const fmtDayMonthIL = (iso: string) => fmtDateTimeIL(iso).slice(0, 5)

/** The employee may change this month (mirror of bhr_attendance_month_open; the DB is the control). */
export function employeeMonthOpen(monthKey: string, currentMonthKey: string, approval: MonthApproval | null): boolean {
  if (approval?.status === 'approved') return false
  if (monthKey === currentMonthKey) return true
  return monthKey < currentMonthKey && approval?.status === 'requested'
}

/** Admin strip status line. */
export function approvalStatusText(a: MonthApproval | null, employeeName: string): string {
  if (!a) return 'טרם נשלח לאישור'
  if (a.status === 'requested') return `ממתין לאישור ${employeeName} מ-${fmtDayMonthIL(a.requested_at)}`
  // Repair 55: approved by the employee through her fill link
  if (a.approved_snapshot?.via === 'fill_link') {
    return `אושר ע״י ${String(a.approved_snapshot.approved_by_name ?? employeeName)} דרך קישור מילוי בתאריך ${fmtDateTimeIL(a.approved_at!)}`
  }
  return `אושר ב-${fmtDateTimeIL(a.approved_at!)}`
}
