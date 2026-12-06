// Repair 54 — deactivated users (profiles.status = 'inactive'). One place for the label, the messages and
// the picker rules (D3): new-work pickers list ACTIVE users only; history views / filters / reports list
// everyone, inactive ones labelled "(לא פעיל)", active first.

export type UserStatus = 'active' | 'inactive'

export const INACTIVE_SUFFIX = '(לא פעיל)'
export const DEACTIVATED_MESSAGE = 'החשבון הושבת. לפרטים פנה למנהל המערכת.'
/** sessionStorage flag: the next /login render shows DEACTIVATED_MESSAGE. */
export const DEACTIVATED_FLAG = 'bhr_deactivated'

export const isInactive = (p: { status?: string | null } | null | undefined): boolean => p?.status === 'inactive'

/** "שם (לא פעיל)" for an inactive user, the plain name otherwise. */
export function nameWithStatus(name: string, status?: string | null): string {
  return status === 'inactive' ? `${name} ${INACTIVE_SUFFIX}` : name
}

/** History / filter order: active first, then inactive; by name inside each group. */
export function activeFirst<T extends { full_name: string; status?: string | null }>(rows: T[]): T[] {
  return [...rows].sort((a, b) =>
    Number(isInactive(a)) - Number(isInactive(b)) || a.full_name.localeCompare(b.full_name, 'he'))
}

/** A Supabase auth error caused by a banned (deactivated) account. */
export function isBannedAuthError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null
  return e?.code === 'user_banned' || /banned/i.test(e?.message ?? '')
}

export function markDeactivated(): void {
  try { window.sessionStorage.setItem(DEACTIVATED_FLAG, '1') } catch { /* sessionStorage blocked */ }
}

export function takeDeactivatedFlag(): boolean {
  try {
    const v = window.sessionStorage.getItem(DEACTIVATED_FLAG) === '1'
    if (v) window.sessionStorage.removeItem(DEACTIVATED_FLAG)
    return v
  } catch { return false }
}
