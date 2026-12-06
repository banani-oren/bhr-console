import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Pencil, Plus, Trash2, ShieldCheck } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { formatHours, formatWorkDate, todayIsrael, type AttendancePair } from '@/lib/attendance'
import { approvalBlockers, buildMonthDays, monthLabel, monthTotals, shiftMonthKey, HE_MONTHS } from '@/lib/attendanceMonth'
import {
  approveMonth, employeeMonthOpen, fetchMonthAbsences, fetchMonthApproval, fetchMonthEntries, fmtDateTimeIL, type MonthApproval,
} from '@/lib/attendanceApproval'
import { STANDARD_WORKDAY_HOURS } from '@/lib/workHours'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import AttendanceMonthTable from '@/components/attendance/AttendanceMonthTable'
import AttendanceReportDialog, { type ReportDialogState } from '@/components/attendance/AttendanceReportDialog'
import MonthBonusSection from '@/components/attendance/MonthBonusSection'
import { useMyMonthBonus } from '@/components/attendance/useMonthBonus'

// Repair 32 (Part D) — an employee's own attendance, organised by month (default: the current month), one row per
// calendar day so gaps are visible. Repair 52: the same month model as the admin report (absences, open pairs, every
// day ascending), shown to recruiters AND מנהלה employees, and the edit window that replaces D5: the current month, or
// a past month that admin sent for approval ("requested") until she approves it. The window is enforced in the
// database (RLS, bhr_attendance_month_open); the UI just doesn't offer what the server would refuse. No amounts here.

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

export default function RecruiterAttendanceMonth() {
  const { profile } = useAuth()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const today = todayIsrael()
  const currentMonth = today.slice(0, 7)

  const rawMonth = params.get('month') ?? ''
  const month = MONTH_RE.test(rawMonth) && rawMonth <= currentMonth ? rawMonth : currentMonth
  const missingOnly = params.get('missing') === '1'
  const isCurrent = month === currentMonth

  // Earliest month with any report or approval request — bounds the "previous" arrow.
  const firstQ = useQuery<string | null>({
    queryKey: ['attendance-first-month', profile?.id],
    enabled: !!profile?.id,
    queryFn: async () => {
      const [a, b] = await Promise.all([
        supabase.from('attendance_log').select('work_date').eq('profile_id', profile!.id).order('work_date', { ascending: true }).limit(1),
        supabase.from('attendance_month_approvals').select('month').eq('profile_id', profile!.id).order('month', { ascending: true }).limit(1),
      ])
      if (a.error) throw a.error
      const m1 = (a.data?.[0] as { work_date: string } | undefined)?.work_date?.slice(0, 7) ?? null
      const m2 = (b.data?.[0] as { month: string } | undefined)?.month?.slice(0, 7) ?? null
      return [m1, m2].filter(Boolean).sort()[0] ?? null
    },
  })
  const earliest = firstQ.data && firstQ.data < currentMonth ? firstQ.data : currentMonth

  const entriesQ = useQuery({
    queryKey: ['recruiter-attendance-month', profile?.id, month],
    enabled: !!profile?.id,
    queryFn: () => fetchMonthEntries(profile!.id, month),
  })
  const absencesQ = useQuery({
    queryKey: ['attendance-absences', profile?.id, month],
    enabled: !!profile?.id,
    queryFn: () => fetchMonthAbsences(profile!.id, month),
  })
  const approvalQ = useQuery<MonthApproval | null>({
    queryKey: ['attendance-approval', profile?.id, month],
    enabled: !!profile?.id,
    queryFn: () => fetchMonthApproval(profile!.id, month),
  })
  const approval = approvalQ.data ?? null
  const monthBonus = useMyMonthBonus(profile?.id, month)
  const editable = !approvalQ.isLoading && employeeMonthOpen(month, currentMonth, approval)

  const days = useMemo(() => buildMonthDays(month, entriesQ.data ?? [], today, absencesQ.data ?? []), [entriesQ.data, absencesQ.data, month, today])
  const totals = useMemo(() => monthTotals(days), [days])
  const blockers = useMemo(() => approvalBlockers(days), [days])
  const visible = missingOnly ? days.filter((d) => d.missing) : days

  const setMonth = (m: string) =>
    setParams((prev) => {
      const n = new URLSearchParams(prev)
      if (m === currentMonth) n.delete('month'); else n.set('month', m)
      return n
    }, { replace: true })
  const setMissing = (on: boolean) =>
    setParams((prev) => {
      const n = new URLSearchParams(prev)
      if (on) n.set('missing', '1'); else n.delete('missing')
      return n
    }, { replace: true })

  const [dlg, setDlg] = useState<ReportDialogState>({ open: false, date: today, pair: null })
  const [highlight, setHighlight] = useState<string | null>(null)
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['recruiter-attendance-month'] })
    void queryClient.invalidateQueries({ queryKey: ['attendance-absences'] })
    void queryClient.invalidateQueries({ queryKey: ['attendance-approval'] })
    void queryClient.invalidateQueries({ queryKey: ['attendance-pending-approvals'] })
    void queryClient.invalidateQueries({ queryKey: ['attendance_today'] })
    void queryClient.invalidateQueries({ queryKey: ['attendance-first-month'] })
  }

  const jumpTo = (date: string) => {
    if (missingOnly) setMissing(false)
    setHighlight(date)
    setTimeout(() => document.getElementById(`day-${date}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50)
  }
  useEffect(() => { setHighlight(null) }, [month])

  const [y, m] = month.split('-').map(Number)
  const loading = entriesQ.isLoading || absencesQ.isLoading
  const isError = entriesQ.isError || absencesQ.isError || approvalQ.isError

  return (
    <div className="space-y-4" data-testid="recruiter-attendance-month">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold text-purple-900">הדיווחים שלי לפי חודש</h2>
        <div className="flex items-center gap-1 mr-auto" dir="rtl">
          {/* RTL: "next" points left, "previous" points right */}
          <Button variant="outline" size="icon" className="h-8 w-8" aria-label="חודש קודם" data-testid="month-prev"
            disabled={month <= earliest} onClick={() => setMonth(shiftMonthKey(month, -1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <span className="min-w-[8.5rem] text-center text-sm font-semibold" data-testid="month-label">{HE_MONTHS[m - 1]} {y}</span>
          <Button variant="outline" size="icon" className="h-8 w-8" aria-label="חודש הבא" data-testid="month-next"
            disabled={isCurrent} onClick={() => setMonth(shiftMonthKey(month, 1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
        </div>
        {editable && (
          <Button size="sm" className="bg-purple-600 hover:bg-purple-700 text-white" data-testid="add-report"
            onClick={() => setDlg({ open: true, date: isCurrent ? today : `${month}-01`, pair: null })}>
            <Plus className="h-4 w-4 ml-1" /> הוספת דיווח
          </Button>
        )}
      </div>

      <div className="grid grid-cols-3 gap-3 max-w-xl" data-testid="month-totals">
        <Card className="p-3"><p className="text-xs text-muted-foreground">סה״כ שעות</p><p className="text-xl font-bold" data-testid="total-hours">{formatHours(Math.round(totals.hours * 100) / 100)}</p></Card>
        <Card className="p-3"><p className="text-xs text-muted-foreground">ימים מדווחים</p><p className="text-xl font-bold" data-testid="total-reported">{totals.presentDays}</p></Card>
        <Card className={`p-3 ${totals.missingDays > 0 ? 'border-amber-300 bg-amber-50/60' : ''}`}>
          <p className={`text-xs ${totals.missingDays > 0 ? 'text-amber-800' : 'text-muted-foreground'}`}>ימים חסרים</p>
          <p className={`text-xl font-bold ${totals.missingDays > 0 ? 'text-amber-900' : ''}`} data-testid="total-missing">{totals.missingDays}</p>
        </Card>
      </div>
      <p className="text-xs text-muted-foreground" data-testid="month-totals-extra">
        ימי עבודה בחודש: {totals.workdays} · שעות צפויות: {formatHours(totals.expectedHours)} · חופש: {totals.vacation} · מחלה: {totals.sick} · היעדרות ללא אישור: {totals.unexcused}
        {totals.openPairs > 0 && <span className="font-semibold text-red-700"> · כניסות ללא יציאה: {totals.openPairs}</span>}
      </p>

      {/* Repair 53: the month's bonus, information only (hidden when she has no bonus model) */}
      <MonthBonusSection result={monthBonus} viewer="employee" />

      <ApprovalPanel month={month} approval={approval} blockers={blockers} onJump={jumpTo} onApproved={refresh} today={today} />

      <div className="flex items-center gap-3 text-sm">
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={missingOnly} onChange={(e) => setMissing(e.target.checked)} data-testid="missing-filter" />
          הצג רק ימים חסרים
        </label>
        {!editable && !approvalQ.isLoading && approval?.status !== 'approved' && <span className="text-xs text-muted-foreground">החודש נסגר — לקריאה בלבד</span>}
        {editable && !isCurrent && <span className="text-xs font-medium text-purple-800" data-testid="month-open-note">החודש פתוח להשלמה עד שתאשר/י אותו</span>}
      </div>

      {isError ? (
        <p className="text-sm text-destructive py-6 text-center" data-testid="month-error">שגיאה בטעינת הדיווחים.</p>
      ) : (
        <AttendanceMonthTable
          days={visible}
          profileId={profile?.id ?? ''}
          loading={loading}
          canEdit={editable}
          canMarkAbsence={editable}
          highlight={highlight}
          emptyText={missingOnly ? 'אין ימים חסרים בחודש הזה' : 'אין ימים להצגה'}
          closedNote={approval?.status === 'approved' ? undefined : 'החודש נסגר — לא ניתן לדווח'}
          onAddReport={(date) => setDlg({ open: true, date, pair: null })}
          onChanged={refresh}
          renderPairActions={editable ? (p) => (
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" className="h-7 w-7 text-purple-600" aria-label="עריכה" data-testid="edit-pair" onClick={() => setDlg({ open: true, date: p.inEntry.work_date, pair: p })}>
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <DeletePair pair={p} onDeleted={refresh} />
            </div>
          ) : undefined}
        />
      )}

      {dlg.open && profile && (
        <AttendanceReportDialog
          key={`${dlg.date}-${dlg.pair?.inEntry.id ?? 'new'}`}
          state={dlg}
          profileId={profile.id}
          minDate={`${month}-01`}
          maxDate={isCurrent ? today : days[days.length - 1].date}
          footnote={`יום עבודה רגיל = ${STANDARD_WORKDAY_HOURS} שעות בממוצע. ניתן לדווח ולתקן בחודש הנוכחי, ובחודש שנשלח אלייך לאישור עד שתאשר/י אותו.`}
          failMessage="השמירה נכשלה — החודש סגור לשינויים או שהתאריך מחוץ לטווח. נסה שוב."
          onClose={() => setDlg((s) => ({ ...s, open: false }))}
          onSaved={() => { setDlg((s) => ({ ...s, open: false })); refresh() }}
        />
      )}
    </div>
  )
}

function ApprovalPanel({
  month, approval, blockers, onJump, onApproved, today,
}: {
  month: string
  approval: MonthApproval | null
  blockers: { missing: string[]; open: string[] }
  onJump: (date: string) => void
  onApproved: () => void
  today: string
}) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setConfirming(false); setErr(null) }, [month])
  if (!approval) return null
  const name = monthLabel(month)
  if (approval.status === 'approved') {
    return (
      <Card className="flex items-center gap-2 border-emerald-300 bg-emerald-50/70 p-3 text-sm text-emerald-900" data-testid="approved-line">
        <ShieldCheck className="h-4 w-4" /> אושר ב-{fmtDateTimeIL(approval.approved_at!)} · החודש נעול לשינויים
      </Card>
    )
  }
  const blocked = blockers.missing.length > 0 || blockers.open.length > 0
  const approve = async () => {
    setBusy(true); setErr(null)
    const e = await approveMonth(month)
    setBusy(false)
    if (e) { setErr(e); setConfirming(false) } else { setConfirming(false); onApproved() }
  }
  const dateBtn = (d: string) => (
    <button key={d} type="button" className="rounded border border-amber-300 bg-white px-1.5 py-0.5 text-xs text-amber-900 hover:bg-amber-100" data-testid="blocker-date" onClick={() => onJump(d)}>
      {formatWorkDate(d).slice(0, 5)}
    </button>
  )
  return (
    <Card className="space-y-2 border-purple-300 bg-purple-50/60 p-4" data-testid="approval-panel">
      <p className="text-sm font-semibold text-purple-900">דוח הנוכחות של {name} ממתין לאישורך</p>
      {month === today.slice(0, 7) && <p className="text-xs text-muted-foreground">החודש הנוכחי נבדק עד אתמול.</p>}
      {blocked ? (
        <div className="space-y-1.5 text-sm" data-testid="approval-blockers">
          <p className="text-amber-900">כדי לאשר יש להשלים:</p>
          {blockers.missing.length > 0 && (
            <div className="flex flex-wrap items-center gap-1"><span className="text-xs text-amber-900">ימים ללא דיווח ({blockers.missing.length}):</span>{blockers.missing.map(dateBtn)}</div>
          )}
          {blockers.open.length > 0 && (
            <div className="flex flex-wrap items-center gap-1"><span className="text-xs text-red-800">כניסה ללא יציאה ({blockers.open.length}):</span>{blockers.open.map(dateBtn)}</div>
          )}
        </div>
      ) : (
        <p className="text-xs text-emerald-800" data-testid="approval-ready">כל הימים הושלמו — אפשר לאשר.</p>
      )}
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-purple-300 bg-white p-2" data-testid="approve-confirm">
          <span className="text-sm text-purple-900">לאחר האישור לא ניתן יהיה לשנות את החודש</span>
          <Button size="sm" className="bg-purple-700 hover:bg-purple-800 text-white" disabled={busy} onClick={() => void approve()} data-testid="approve-confirm-yes">{busy ? 'מאשר...' : 'אישור סופי'}</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>ביטול</Button>
        </div>
      ) : (
        <Button className="self-start bg-purple-600 hover:bg-purple-700 text-white" disabled={blocked} onClick={() => setConfirming(true)} data-testid="approve-btn">
          אני מאשר/ת את דוח הנוכחות של {name}
        </Button>
      )}
      {err && <p className="text-sm text-red-600" data-testid="approve-error">{err}</p>}
    </Card>
  )
}

function DeletePair({ pair, onDeleted }: { pair: AttendancePair; onDeleted: () => void }) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const del = async () => {
    setBusy(true)
    setErr(null)
    try {
      const ids = [pair.inEntry.id, pair.outEntry?.id].filter(Boolean) as string[]
      const { error } = await supabase.from('attendance_log').delete().in('id', ids)
      if (error) throw error
      onDeleted()
    } catch {
      setErr('שגיאה במחיקה')
    } finally {
      setBusy(false)
    }
  }
  if (!confirm) {
    return (
      <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-red-500" aria-label="מחיקה" data-testid="delete-pair" onClick={() => setConfirm(true)}>
        <Trash2 className="h-3.5 w-3.5" />
      </Button>
    )
  }
  return (
    <span className="flex items-center gap-1 text-xs">
      <span className="text-red-600">למחוק?</span>
      <button type="button" disabled={busy} onClick={() => void del()} className="font-medium text-red-600" data-testid="delete-confirm">{busy ? '...' : 'כן'}</button>
      <button type="button" onClick={() => setConfirm(false)} className="text-muted-foreground">ביטול</button>
      {err && <span className="text-red-600">{err}</span>}
    </span>
  )
}
