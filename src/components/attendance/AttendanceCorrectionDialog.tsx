import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { todayIsrael } from '@/lib/attendance'
import { buildMonthDays, monthLabel, monthTotals } from '@/lib/attendanceMonth'
import { approveMonth, fetchMonthAbsences, fetchMonthApproval, fetchMonthEntries } from '@/lib/attendanceApproval'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import AttendanceCorrectionView from './AttendanceCorrectionView'
import { consoleMonthApi } from './monthEditApi'
import { useMyMonthBonus } from './useMonthBonus'

// Repair 55 (Part C2, Oren 2026-12-06: "הרעיון הוא שזה יהיה המקום לתקן, לא צריך לגלול למטה") — the banner's
// "להשלמה ואישור" opens THIS full-height dialog over the page (dashboard or /attendance) instead of navigating to the
// month that is already on screen. The employee's own month: same queries (and cache keys) as "הדיווחים שלי לפי חודש",
// same RLS, same RPC (approve_attendance_month). After the approval: "תודה, הדוח אושר", then it closes and the banner
// (attendance-pending-approvals) disappears.

export default function AttendanceCorrectionDialog({ profileId, monthKey, onClose }: { profileId: string; monthKey: string; onClose: () => void }) {
  const queryClient = useQueryClient()
  const today = todayIsrael()
  const entriesQ = useQuery({ queryKey: ['recruiter-attendance-month', profileId, monthKey], queryFn: () => fetchMonthEntries(profileId, monthKey) })
  const absencesQ = useQuery({ queryKey: ['attendance-absences', profileId, monthKey], queryFn: () => fetchMonthAbsences(profileId, monthKey) })
  const approvalQ = useQuery({ queryKey: ['attendance-approval', profileId, monthKey], queryFn: () => fetchMonthApproval(profileId, monthKey) })
  const bonus = useMyMonthBonus(profileId, monthKey)
  const days = useMemo(() => buildMonthDays(monthKey, entriesQ.data ?? [], today, absencesQ.data ?? []), [entriesQ.data, absencesQ.data, monthKey, today])
  const totals = useMemo(() => monthTotals(days), [days])
  const api = useMemo(() => consoleMonthApi(profileId, 'השמירה נכשלה — החודש סגור לשינויים או שהתאריך מחוץ לטווח. נסה שוב.'), [profileId])
  const [done, setDone] = useState(false)

  const refresh = () => {
    for (const k of ['recruiter-attendance-month', 'attendance-absences', 'attendance-approval', 'attendance_today', 'attendance-first-month']) {
      void queryClient.invalidateQueries({ queryKey: [k] })
    }
  }
  const close = () => {
    void queryClient.invalidateQueries({ queryKey: ['attendance-pending-approvals'] })
    onClose()
  }
  useEffect(() => {
    if (!done) return
    const t = setTimeout(close, 2500)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done])

  const approve = async () => {
    const e = await approveMonth(monthKey)
    if (e) return e
    refresh()
    setDone(true)
    return null
  }

  const approvedAlready = approvalQ.data?.status === 'approved'
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close() }}>
      <DialogContent dir="rtl" data-testid="correction-dialog"
        className="top-0 left-0 h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 grid-rows-[auto_1fr] gap-0 rounded-none p-0 sm:max-w-none">
        <DialogHeader className="border-b px-6 py-4 text-right">
          <DialogTitle className="text-lg text-purple-900" data-testid="correction-title">השלמה ואישור — דוח נוכחות {monthLabel(monthKey)}</DialogTitle>
        </DialogHeader>
        <div className="overflow-y-auto px-6 pt-4" data-testid="correction-scroll">
          <div className="mx-auto max-w-6xl pb-2">
            {done || approvedAlready ? (
              <div className="flex flex-col items-center gap-3 py-16 text-center" data-testid="correction-done">
                <ShieldCheck className="h-10 w-10 text-emerald-600" />
                <p className="text-lg font-semibold text-emerald-900">{done ? 'תודה, הדוח אושר' : 'הדוח כבר אושר'}</p>
                <button type="button" className="text-sm text-purple-700 underline" onClick={close}>סגור</button>
              </div>
            ) : (
              <AttendanceCorrectionView
                monthKey={monthKey}
                days={days}
                totals={totals}
                today={today}
                profileId={profileId}
                api={api}
                onChanged={refresh}
                onApprove={approve}
                bonus={bonus}
                loading={entriesQ.isLoading || absencesQ.isLoading || approvalQ.isLoading}
                error={entriesQ.isError || absencesQ.isError || approvalQ.isError}
              />
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
