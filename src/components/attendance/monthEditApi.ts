import { supabase } from '@/lib/supabase'
import type { AttendancePair } from '@/lib/attendance'
import type { AbsenceKind } from '@/lib/attendanceMonth'
import { clearAbsence, saveAbsence } from '@/lib/attendanceApproval'

// Repair 55 — the write side of the month view as ONE interface, so the same components (AttendanceMonthTable,
// AttendanceReportDialog, AttendanceCorrectionView) edit a month either in the console (the signed-in user, RLS —
// exactly the Repair 52 writes) or on the public fill page (the attendance-fill Edge Function, token-scoped).
// Every method resolves to null on success or a Hebrew error to show.

export type PairInput = {
  /** YYYY-MM-DD */
  date: string
  /** ISO instants (Israel wall clock converted with israelToIso) */
  inIso: string
  outIso: string | null
  note: string | null
  /** the pair being edited; null = a new pair */
  pair: AttendancePair | null
}

export type MonthEditApi = {
  savePair: (input: PairInput) => Promise<string | null>
  deletePair: (pair: AttendancePair) => Promise<string | null>
  saveAbsence: (date: string, kind: AbsenceKind, note: string | null, existingId?: string) => Promise<string | null>
  clearAbsence: (date: string, existingId?: string) => Promise<string | null>
}

const SAVE_FAILED = 'השמירה נכשלה — נסה שוב.'

/** The Repair 52 console writes (moved verbatim out of AttendanceReportDialog / RecruiterAttendanceMonth). */
export async function consoleSavePair(profileId: string, { inIso, outIso, note, pair }: PairInput): Promise<void> {
  if (pair) {
    const { error: e1 } = await supabase.from('attendance_log').update({ logged_at: inIso }).eq('id', pair.inEntry.id)
    if (e1) throw e1
    if (pair.outEntry && outIso) {
      const { error: e2 } = await supabase.from('attendance_log').update({ logged_at: outIso, notes: note }).eq('id', pair.outEntry.id)
      if (e2) throw e2
    } else if (!pair.outEntry && outIso) {
      const { error: e3 } = await supabase.from('attendance_log').insert({ profile_id: pair.inEntry.profile_id, action: 'check_out', logged_at: outIso, notes: note })
      if (e3) throw e3
    }
  } else {
    const { error: e } = await supabase.from('attendance_log').insert([
      { profile_id: profileId, action: 'check_in', logged_at: inIso },
      { profile_id: profileId, action: 'check_out', logged_at: outIso, notes: note },
    ])
    if (e) throw e
  }
}

export function consoleMonthApi(profileId: string, failMessage = SAVE_FAILED): MonthEditApi {
  return {
    savePair: async (input) => {
      try {
        await consoleSavePair(profileId, input)
        return null
      } catch (e) {
        console.error('attendance save error:', e)
        return failMessage
      }
    },
    deletePair: async (pair) => {
      try {
        const ids = [pair.inEntry.id, pair.outEntry?.id].filter(Boolean) as string[]
        const { error } = await supabase.from('attendance_log').delete().in('id', ids)
        if (error) throw error
        return null
      } catch {
        return 'שגיאה במחיקה'
      }
    },
    saveAbsence: (date, kind, note, existingId) => saveAbsence(profileId, date, kind, note, existingId),
    clearAbsence: async (_date, existingId) => (existingId ? clearAbsence(existingId) : 'שגיאה במחיקה'),
  }
}
