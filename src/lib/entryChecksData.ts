// Repair 81 — data layer of "בדיקת הזנות" (admin only by RLS): the stored findings, the last run, the run call (ONE call to
// the entry-checks edge fn — it never calls Paperless) and Oren's two actions ("תוקן בפייפרלס" / "לא בעיה" + their undo).
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { EcCode, EcEvidence, EcSeverity } from '@/lib/entryChecks'

export const EC_KEYS = { checks: ['entry-checks', 'rows'] as const, runs: ['entry-checks', 'last-run'] as const }
export type EntryCheckRow = {
  id: string
  paperless_expense_id: string
  check_code: EcCode
  severity: EcSeverity
  message: string
  fix: string | null
  evidence: EcEvidence
  status: 'open' | 'dismissed' | 'fixed'
  dismissed_reason: string | null
  dismissed_at: string | null
  fix_reported_at: string | null
  recheck_failed_at: string | null
  first_seen_at: string
  last_seen_at: string
  closed_at: string | null
}
export type EntryCheckRun = { id: string; started_at: string; finished_at: string | null; status: 'running' | 'ok' | 'error'; trigger: string; open_errors: number | null; open_warnings: number | null; error: string | null }

const must = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data }
export function useEntryChecks(enabled = true) {
  return useQuery<EntryCheckRow[]>({
    queryKey: EC_KEYS.checks, enabled,
    queryFn: async () => {
      const out: EntryCheckRow[] = []
      for (let f = 0; ; f += 1000) {
        const r = must(await supabase.from('entry_checks').select('id, paperless_expense_id, check_code, severity, message, fix, evidence, status, dismissed_reason, dismissed_at, fix_reported_at, recheck_failed_at, first_seen_at, last_seen_at, closed_at').order('id').range(f, f + 999)) as EntryCheckRow[]
        out.push(...r)
        if (r.length < 1000) return out
      }
    },
  })
}
export function useEntryCheckRun() {
  return useQuery<EntryCheckRun | null>({
    queryKey: EC_KEYS.runs,
    queryFn: async () => ((must(await supabase.from('entry_check_runs').select('id, started_at, finished_at, status, trigger, open_errors, open_warnings, error').order('started_at', { ascending: false }).limit(1)) as EntryCheckRun[])[0] ?? null),
  })
}

/** ONE call to the entry-checks edge fn. Never throws: { ok, error }. */
export async function runEntryChecks(trigger: 'manual' | 'sync' = 'manual'): Promise<{ ok: boolean; error?: string; open_errors?: number; open_warnings?: number; new_count?: number; closed?: number }> {
  try {
    const { data, error } = await supabase.functions.invoke('entry-checks', { body: { action: 'run', trigger } })
    if (error) return { ok: false, error: 'לא ניתן להריץ את בדיקת ההזנות כרגע — נסה שוב בעוד רגע' }
    return data as { ok: boolean; error?: string }
  } catch {
    return { ok: false, error: 'לא ניתן להריץ את בדיקת ההזנות כרגע — נסה שוב בעוד רגע' }
  }
}

const upd = async (id: string, patch: Record<string, unknown>) => {
  const r = await supabase.from('entry_checks').update(patch).eq('id', id).select('id')
  if (r.error) throw new Error(/reason_required/.test(r.error.message) ? 'נא לכתוב סיבה קצרה' : /bad_status/.test(r.error.message) ? 'הפעולה לא מתאימה למצב הממצא — רענן את הדף' : r.error.message)
  if (!r.data?.length) throw new Error('אין הרשאה')
}
/** "לא בעיה" — remembered per document + check (a later run never reopens it) */
export const dismissCheck = (id: string, reason: string) => upd(id, { status: 'dismissed', dismissed_reason: reason.trim() })
export const undismissCheck = (id: string) => upd(id, { status: 'open', dismissed_reason: null })
/** "תוקן בפייפרלס" — the next run after a sync closes it when the check passes (the server stamps who / when) */
export const reportFixed = (id: string) => upd(id, { fix_reported_at: new Date().toISOString() })
export const unreportFixed = (id: string) => upd(id, { fix_reported_at: null })
