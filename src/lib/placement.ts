// Repair 40 — shared (non-component) pieces of the placement-status UI.
export type PlacementStatusValue = 'active' | 'not_completed'

export type PlacementEventInfo = {
  id: string
  event_index: number
  description: string | null
  amount: number
  billing_date: string | null
  status: string
  code?: string
  /** Repair 59 (warnings only): the bill or receipt Paperless issue is 'unknown'. */
  paperless_unknown?: boolean
  paperless_issue_status?: string | null
  paperless_receipt_status?: string | null
}

/** Repair 59: extra line on a kept (protected) event whose Paperless issue status is unknown. */
export const PLACEMENT_UNKNOWN_ISSUE_TEXT = 'סטטוס ההפקה בפייפרלס לא ידוע — האירוע נשמר; יש לבדוק בפייפרלס'

/** Result of set_placement_status (also returned by its dry run). */
export type PlacementResult = {
  noop: boolean
  dry_run?: boolean
  status: PlacementStatusValue
  date: string | null
  original_net?: number | null
  new_net: number | null
  kept?: PlacementEventInfo[]
  cancelled?: PlacementEventInfo[]
  restored?: PlacementEventInfo[]
  warnings: PlacementEventInfo[]
}

export const PLACEMENT_LABEL: Record<PlacementStatusValue, string> = {
  active: 'פעילה',
  not_completed: 'לא הושלמה',
}

/** 'YYYY-MM-DD' → 'dd/MM/yyyy' (string slice — no timezone drift). */
export const fmtIsoDate = (iso: string | null | undefined) =>
  iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—'

/** Maps the RPC's error codes to Hebrew. */
export function placementErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : ''
  if (raw.includes('placement_forbidden')) return 'אין הרשאה לשנות סטטוס השמה'
  if (raw.includes('placement_bad_date')) return 'תאריך הסטטוס חייב להיות מתאריך פתיחת העסקה ואילך'
  if (raw.includes('placement_not_giyus')) return 'סטטוס השמה קיים רק בעסקאות גיוס'
  if (raw.includes('placement_not_found')) return 'העסקה לא נמצאה'
  if (raw.includes('timeout') || raw.includes('AbortError')) return 'הפעולה לא הושלמה — פג זמן. בדוק חיבור לאינטרנט ונסה שנית.'
  return 'שגיאה בעדכון סטטוס ההשמה — לא בוצע שינוי'
}
