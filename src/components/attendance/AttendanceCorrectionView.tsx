import { useMemo, useState } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { formatHours, formatTime, formatWorkDate, type AttendancePair } from '@/lib/attendance'
import { approvalBlockers, HE_DAYS, monthBounds, monthLabel, type MonthDay, type MonthTotals } from '@/lib/attendanceMonth'
import { Button } from '@/components/ui/button'
import AttendanceMonthTable, { AbsencePicker } from './AttendanceMonthTable'
import AttendanceReportDialog, { type ReportDialogState } from './AttendanceReportDialog'
import MonthBonusSection from './MonthBonusSection'
import type { MonthBonusResult } from './useMonthBonus'
import type { MonthEditApi } from './monthEditApi'

// Repair 55 (Part C2) — THE "השלמה ואישור" screen of one month, shared by the console (the banner opens it in a
// full-height dialog, AttendanceCorrectionDialog) and the public fill link (/fill/:token, FillPage). Same month model
// (buildMonthDays / monthTotals / approvalBlockers), same table, same pair dialog, same bonus block; the only
// difference is the MonthEditApi behind the writes (console client + RLS, or the attendance-fill Edge Function).
//
//   summary bar → "מה נשאר להשלים" (every missing workday + every open pair, fixable on its own line; a line goes away
//   once resolved) → the full day-by-day table (editable) → the bonus block (לידיעה) → the approve button, sticky.

export default function AttendanceCorrectionView({
  monthKey, days, totals, today, profileId, api, onChanged, onApprove, bonus, loading = false, error = false, readOnly = false,
  stickyClassName = '',
}: {
  monthKey: string
  days: MonthDay[]
  totals: MonthTotals
  today: string
  /** console: the employee's id (the table's default writes); public: '' (every write goes through `api`) */
  profileId: string
  api: MonthEditApi
  onChanged: () => void
  /** resolves to null on success or a Hebrew error */
  onApprove: () => Promise<string | null>
  bonus: MonthBonusResult | null
  loading?: boolean
  error?: boolean
  readOnly?: boolean
  stickyClassName?: string
}) {
  const blockers = useMemo(() => approvalBlockers(days), [days])
  const todo = useMemo(() => days.filter((d) => d.missing || (d.checked && d.hasOpenPair)), [days])
  const { first, last } = monthBounds(monthKey)
  const [dlg, setDlg] = useState<ReportDialogState>({ open: false, date: first, pair: null })
  const [highlight, setHighlight] = useState<string | null>(null)
  const label = monthLabel(monthKey)
  const editable = !readOnly

  const pairActions = (p: AttendancePair) => (
    <PairActions pair={p} api={api} onChanged={onChanged} onEdit={() => setDlg({ open: true, date: p.inEntry.work_date, pair: p })} />
  )

  const tile = (text: string, value: string | number, tone: '' | 'amber' | 'red' = '', testid?: string) => (
    <div className={`rounded-md border px-3 py-2 ${tone === 'amber' ? 'border-amber-300 bg-amber-50' : tone === 'red' ? 'border-red-300 bg-red-50' : 'bg-white'}`}>
      <p className="text-[11px] text-muted-foreground">{text}</p>
      <p className="text-lg font-bold" data-testid={testid}>{value}</p>
    </div>
  )

  if (error) return <p className="py-10 text-center text-sm text-destructive" data-testid="correction-error">שגיאה בטעינת הדוח — נסה שוב.</p>

  return (
    <div className="space-y-4" dir="rtl" data-testid="correction-view">
      {/* summary bar */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="correction-summary">
        {tile('סה״כ שעות', loading ? '…' : formatHours(Math.round(totals.hours * 100) / 100), '', 'sum-hours')}
        {tile('ימים מדווחים', loading ? '…' : totals.presentDays, '', 'sum-reported')}
        {tile('ימים חסרים', loading ? '…' : totals.missingDays, totals.missingDays > 0 ? 'amber' : '', 'sum-missing')}
        {tile('כניסות ללא יציאה', loading ? '…' : totals.openPairs, totals.openPairs > 0 ? 'red' : '', 'sum-open')}
      </div>

      {/* what is left */}
      {editable && !loading && (
        <section className="space-y-2 rounded-lg border border-purple-200 bg-purple-50/40 p-3" data-testid="todo-list">
          <h3 className="text-sm font-semibold text-purple-900">מה נשאר להשלים {todo.length > 0 && `(${todo.length})`}</h3>
          {todo.length === 0 ? (
            <p className="text-sm text-emerald-800" data-testid="todo-empty">הכל הושלם — אפשר לאשר את הדוח.</p>
          ) : todo.map((d) => (
            <TodoLine key={d.date} d={d} profileId={profileId} api={api} onChanged={onChanged}
              onAdd={() => setDlg({ open: true, date: d.date, pair: null })}
              onEdit={(p) => setDlg({ open: true, date: d.date, pair: p })}
              onJump={() => {
                setHighlight(d.date)
                setTimeout(() => document.getElementById(`day-${d.date}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50)
              }} />
          ))}
        </section>
      )}

      {/* the whole month, for review */}
      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-purple-900">כל ימי החודש</h3>
        <AttendanceMonthTable
          days={days}
          profileId={profileId}
          loading={loading}
          canEdit={editable}
          canMarkAbsence={editable}
          highlight={highlight}
          api={api}
          mode={profileId ? 'console' : 'public'}
          cards
          onAddReport={(date) => setDlg({ open: true, date, pair: null })}
          onChanged={onChanged}
          renderPairActions={editable ? pairActions : undefined}
        />
        <p className="text-xs text-muted-foreground" data-testid="correction-totals-extra">
          ימי עבודה בחודש: {totals.workdays} · שעות צפויות: {formatHours(totals.expectedHours)} · חופש: {totals.vacation} · מחלה: {totals.sick} · היעדרות ללא אישור: {totals.unexcused}
        </p>
      </section>

      {bonus && <MonthBonusSection result={bonus} viewer="employee" />}

      {editable && (
        <ApproveBar label={label} blockers={blockers} onApprove={onApprove} disabled={loading} className={stickyClassName} />
      )}

      {dlg.open && (
        <AttendanceReportDialog
          key={`${dlg.date}-${dlg.pair?.inEntry.id ?? 'new'}`}
          state={dlg}
          profileId={profileId}
          minDate={first}
          maxDate={last < today ? last : today}
          lockDate
          api={api}
          onClose={() => setDlg((s) => ({ ...s, open: false }))}
          onSaved={() => { setDlg((s) => ({ ...s, open: false })); onChanged() }}
        />
      )}
    </div>
  )
}

function TodoLine({
  d, profileId, api, onChanged, onAdd, onEdit, onJump,
}: {
  d: MonthDay
  profileId: string
  api: MonthEditApi
  onChanged: () => void
  onAdd: () => void
  onEdit: (p: AttendancePair) => void
  onJump: () => void
}) {
  const [picking, setPicking] = useState(false)
  const open = d.checked && d.hasOpenPair
  return (
    <div className={`rounded-md border bg-white px-3 py-2 ${open ? 'border-red-300' : 'border-amber-300'}`} data-testid="todo-line" data-date={d.date} data-kind={open ? 'open' : 'missing'}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="text-sm font-semibold underline-offset-2 hover:underline" onClick={onJump}>
          {HE_DAYS[d.weekday]} <span dir="ltr">{formatWorkDate(d.date)}</span>
        </button>
        {open
          ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">פתוח — חסרה יציאה</span>
          : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">אין דיווח — יש לבחור סיבה</span>}
      </div>
      {open ? (
        <div className="mt-1.5 space-y-1">
          {d.pairs.filter((p) => p.open).map((p) => (
            <div key={p.inEntry.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span>כניסה <b dir="ltr">{formatTime(p.inEntry.logged_at)}</b> · יציאה חסרה</span>
              <PairActions pair={p} api={api} onChanged={onChanged} onEdit={() => onEdit(p)} labelled />
            </div>
          ))}
        </div>
      ) : picking ? (
        <div className="mt-1.5"><AbsencePicker d={d} profileId={profileId} api={api} onDone={() => { setPicking(false); onChanged() }} onCancel={() => setPicking(false)} /></div>
      ) : (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" className="h-8" data-testid="todo-absence" onClick={() => setPicking(true)}>חופש / מחלה / היעדרות</Button>
          <Button size="sm" variant="outline" className="h-8 border-amber-400 text-amber-900" data-testid="todo-add" onClick={onAdd}>הוסף דיווח</Button>
        </div>
      )}
    </div>
  )
}

function PairActions({ pair, api, onChanged, onEdit, labelled = false }: { pair: AttendancePair; api: MonthEditApi; onChanged: () => void; onEdit: () => void; labelled?: boolean }) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const del = async () => {
    setBusy(true); setErr(null)
    const e = await api.deletePair(pair)
    setBusy(false)
    if (e) setErr(e); else { setConfirm(false); onChanged() }
  }
  if (confirm) {
    return (
      <span className="flex items-center gap-1.5 text-xs">
        <span className="text-red-600">למחוק?</span>
        <button type="button" disabled={busy} onClick={() => void del()} className="font-medium text-red-600" data-testid="delete-confirm">{busy ? '...' : 'כן'}</button>
        <button type="button" onClick={() => setConfirm(false)} className="text-muted-foreground">ביטול</button>
        {err && <span className="text-red-600" data-testid="delete-error">{err}</span>}
      </span>
    )
  }
  return (
    <span className="flex items-center gap-1">
      <Button variant={labelled ? 'outline' : 'ghost'} size={labelled ? 'sm' : 'icon'} className={labelled ? 'h-8' : 'h-7 w-7 text-purple-600'} aria-label="עריכה" data-testid="edit-pair" onClick={onEdit}>
        <Pencil className="h-3.5 w-3.5" />{labelled && <span className="mr-1">השלם יציאה</span>}
      </Button>
      <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-red-500" aria-label="מחיקה" data-testid="delete-pair" onClick={() => setConfirm(true)}>
        <Trash2 className="h-3.5 w-3.5" />
      </Button>
    </span>
  )
}

function ApproveBar({
  label, blockers, onApprove, disabled, className,
}: {
  label: string
  blockers: { missing: string[]; open: string[] }
  onApprove: () => Promise<string | null>
  disabled: boolean
  className: string
}) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const blocked = blockers.missing.length > 0 || blockers.open.length > 0
  const dm = (d: string) => formatWorkDate(d).slice(0, 5)
  const approve = async () => {
    setBusy(true); setErr(null)
    const e = await onApprove()
    setBusy(false)
    if (e) { setErr(e); setConfirming(false) }
  }
  return (
    <div className={`sticky bottom-0 z-10 -mx-1 space-y-2 border-t bg-white/95 px-1 py-3 backdrop-blur ${className}`} data-testid="approve-bar">
      {blocked && (
        <p className="text-xs text-amber-900" data-testid="approve-blockers">
          כדי לאשר יש להשלים:
          {blockers.missing.length > 0 && <> ימים ללא דיווח ({blockers.missing.length}): <span dir="ltr">{blockers.missing.map(dm).join(', ')}</span></>}
          {blockers.open.length > 0 && <> · כניסה ללא יציאה ({blockers.open.length}): <span dir="ltr">{blockers.open.map(dm).join(', ')}</span></>}
        </p>
      )}
      {confirming && !blocked ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-purple-300 bg-white p-2" data-testid="approve-confirm">
          <span className="text-sm text-purple-900">לאחר האישור לא ניתן יהיה לשנות את החודש</span>
          <Button size="sm" className="bg-purple-700 text-white hover:bg-purple-800" disabled={busy} onClick={() => void approve()} data-testid="approve-confirm-yes">{busy ? 'מאשר...' : 'אישור סופי'}</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>ביטול</Button>
        </div>
      ) : (
        <Button className="w-full bg-purple-600 text-white hover:bg-purple-700 sm:w-auto" disabled={blocked || disabled} onClick={() => setConfirming(true)} data-testid="approve-btn">
          אני מאשר/ת את דוח הנוכחות של {label}
        </Button>
      )}
      {err && <p className="text-sm text-red-600" data-testid="approve-error">{err}</p>}
    </div>
  )
}
