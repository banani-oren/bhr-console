// Repair 55 — the secure one-time fill link of an employee's month ("שלח קישור למילוי").
// Admin side: the 32-byte random token is generated HERE, in the admin's browser; only its SHA-256 (hex) goes to the
// database (create_attendance_fill_link). The full URL is shown to him once — it cannot be recovered later.
// Public side: /fill/:token calls the attendance-fill Edge Function with the token in the POST body.
import { supabase } from '@/lib/supabase'
import type { AttendanceAbsence, MonthDay, MonthTotals } from '@/lib/attendanceMonth'
import type { MonthBonus } from '@/lib/bonusMonth'
import { fmtDateTimeIL, monthStart, type MonthApproval } from '@/lib/attendanceApproval'

export const FILL_BASE_URL = 'https://app.banani-hr.com/fill/'
const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/attendance-fill`
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY as string

export type FillLink = {
  id: string
  profile_id: string
  month: string
  created_at: string
  expires_at: string
  used_at: string | null
  revoked_at: string | null
  last_opened_at: string | null
  open_count: number
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** 32 random bytes, base64url (43 characters). */
export function newFillToken(): string {
  const b = new Uint8Array(32)
  crypto.getRandomValues(b)
  return b64url(b)
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

const errText = (m: string | undefined) => (m && /[֐-׿]/.test(m) ? m : 'יצירת הקישור נכשלה — נסה שוב')

/** Creates the link (revokes the previous live one, opens the month for edits). The URL exists only in the result. */
export async function createFillLink(profileId: string, monthKey: string): Promise<{ url: string; expiresAt: string } | { error: string }> {
  try {
    const token = newFillToken()
    const hash = await sha256Hex(token)
    const { data, error } = await supabase.rpc('create_attendance_fill_link', { p_profile_id: profileId, p_month: monthStart(monthKey), p_token_hash: hash })
    if (error) return { error: errText(error.message) }
    return { url: FILL_BASE_URL + token, expiresAt: (data as { expires_at: string }).expires_at }
  } catch (e) {
    return { error: errText((e as Error)?.message) }
  }
}

/** The latest link of this employee + month (admin RLS). */
export async function fetchLatestFillLink(profileId: string, monthKey: string): Promise<FillLink | null> {
  const { data, error } = await supabase.from('attendance_fill_links')
    .select('id, profile_id, month, created_at, expires_at, used_at, revoked_at, last_opened_at, open_count')
    .eq('profile_id', profileId).eq('month', monthStart(monthKey)).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  return (data as FillLink | null) ?? null
}

export async function revokeFillLink(id: string): Promise<string | null> {
  const { error } = await supabase.from('attendance_fill_links').update({ revoked_at: new Date().toISOString() }).eq('id', id).is('used_at', null)
  return error ? 'ביטול הקישור נכשל — נסה שוב' : null
}

export type FillLinkState = 'live' | 'expired' | 'revoked' | 'used'
export function fillLinkState(l: FillLink, now = new Date()): FillLinkState {
  if (l.used_at) return 'used'
  if (l.revoked_at) return 'revoked'
  if (new Date(l.expires_at) <= now) return 'expired'
  return 'live'
}

/** The strip's link line. */
export function fillLinkStatusText(l: FillLink, approval: MonthApproval | null): string {
  const s = fillLinkState(l)
  if (s === 'used') return `שומש — אושר ב-${fmtDateTimeIL(approval?.approved_at ?? l.used_at!)}`
  if (s === 'revoked') return 'בוטל'
  if (s === 'expired') return 'פג תוקף'
  const opened = l.open_count === 1 ? 'נפתח פעם אחת' : `נפתח ${l.open_count} פעמים`
  return `קישור נשלח ${fmtDateTimeIL(l.created_at).slice(0, 5)} · ${opened} · בתוקף עד ${fmtDateTimeIL(l.expires_at)}`
}

/** The approval came through a fill link (approved_snapshot.via). */
export const approvedViaLink = (a: MonthApproval | null) => a?.status === 'approved' && a.approved_snapshot?.via === 'fill_link'

export function whatsappText(firstName: string, monthName: string, url: string, expiresAt: string): string {
  return `היי ${firstName}, מצרף קישור לדוח הנוכחות של ${monthName}. נא להשלים ימים חסרים ולאשר: ${url} (הקישור בתוקף עד ${fmtDateTimeIL(expiresAt).slice(0, 10)})`
}
export const whatsappHref = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`

// ── public page ────────────────────────────────────────────────────────────────────────────────────────────
export type FillModel = {
  ok: true
  first_name: string
  month: string // YYYY-MM
  days: MonthDay[]
  totals: MonthTotals
  bonus: MonthBonus | null
  computed_at: string
}
export type FillError = { ok: false; code: string; error: string }
export type FillOp =
  | { op: 'add_pair'; date: string; in: string; out: string | null; note: string | null }
  | { op: 'edit_pair'; in_id: string; out_id: string | null; in: string; out: string | null; note: string | null }
  | { op: 'delete_pair'; in_id: string; out_id: string | null }
  | { op: 'set_absence'; date: string; kind: AttendanceAbsence['kind']; note: string | null }
  | { op: 'clear_absence'; date: string }

/** One call to attendance-fill; never throws. */
export async function callFill(action: 'load' | 'save' | 'approve', token: string, changes?: FillOp): Promise<FillModel | FillError | { ok: true; approved_at?: string }> {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), 15000)
  try {
    const r = await fetch(FN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: ANON },
      body: JSON.stringify({ action, token, changes }),
      signal: c.signal,
      referrerPolicy: 'no-referrer',
    })
    const j = await r.json().catch(() => null)
    if (j && typeof j === 'object' && 'ok' in j) return j
    return { ok: false, code: 'error', error: 'הפעולה נכשלה — נסה שוב' }
  } catch {
    return { ok: false, code: 'network', error: 'אין חיבור — בדוק את החיבור לאינטרנט ונסה שוב' }
  } finally {
    clearTimeout(t)
  }
}

/** Link-level refusals: the page shows the message alone (no data). */
export const FILL_FATAL_CODES = new Set(['invalid', 'expired', 'revoked', 'used', 'approved'])
