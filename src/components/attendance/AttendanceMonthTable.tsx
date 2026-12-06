import { Fragment, useState, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { formatHours, formatTime, formatWorkDate, type AttendancePair } from '@/lib/attendance'
import { ABSENCE_KINDS, ABSENCE_LABEL, HE_DAYS, type AbsenceKind, type MonthDay } from '@/lib/attendanceMonth'
import { clearAbsence, saveAbsence } from '@/lib/attendanceApproval'
import { EREV_HOLIDAY_HOURS } from '@/lib/workHours'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

// Repair 52 — THE month view: one row per calendar day, ascending, the date + weekday on EVERY row, a day's pairs
// stacked inside its own row (never anonymous rows), weekends greyed, holidays named, a missing workday amber
// ("אין דיווח"), an open pair red ("פתוח — חסרה יציאה"), an absence as a badge. Used by the employee view
// ("הדיווחים שלי לפי חודש") and by the admin report's single-employee month view. No amounts anywhere.

const DAY_NAME_SHORT = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
const ABSENCE_BADGE: Record<AbsenceKind, string> = {
  vacation: 'bg-sky-100 text-sky-900',
  sick: 'bg-violet-100 text-violet-900',
  unexcused: 'bg-rose-100 text-rose-900',
}

export type MonthTableLabels = { hours: string; note: string; actions: string }
const EMPLOYEE_LABELS: MonthTableLabels = { hours: 'סה״כ', note: 'הערה', actions: 'פעולה' }

export function StatusBadge({ d, needReason = false }: { d: MonthDay; needReason?: boolean }) {
  if (d.status === 'open_pair') {
    return <span className="inline-flex rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800" data-testid="status-open">פתוח — חסרה יציאה</span>
  }
  if (d.status === 'present') {
    if (d.type === 'weekend') return <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">{DAY_NAME_SHORT[d.weekday]} · דווח</span>
    if (d.type === 'holiday') return <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">חג · {d.holidayName} · דווח</span>
    return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800"><Check className="h-3 w-3" aria-hidden /> נוכח</span>
  }
  if (d.status.startsWith('absence:') && d.absence) {
    return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${ABSENCE_BADGE[d.absence.kind]}`} data-testid="status-absence" data-kind={d.absence.kind}>{ABSENCE_LABEL[d.absence.kind]}</span>
  }
  if (d.status === 'missing') return <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900" data-testid="status-missing">{needReason ? 'אין דיווח — יש לבחור סיבה' : 'אין דיווח'}</span>
  if (d.status === 'holiday') return <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700" data-testid="status-holiday">חג{d.holidayName ? ` · ${d.holidayName}` : ''}</span>
  if (d.status === 'weekend') return <span className="text-xs font-medium text-slate-500" data-testid="status-weekend">{DAY_NAME_SHORT[d.weekday]}</span>
  if (d.erev) return <span className="inline-flex rounded-full bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-800">ערב חג{d.isToday ? ' · היום' : ''} · {EREV_HOLIDAY_HOURS} שעות צפויות</span>
  return <span className="text-xs text-muted-foreground">{d.isToday ? 'היום' : 'עתיד'}</span>
}

const LINE = 'flex min-h-8 items-center'

export default function AttendanceMonthTable({
  days, profileId, canEdit, canMarkAbsence, onAddReport, renderPairActions, onChanged, labels = EMPLOYEE_LABELS,
  closedNote, highlight, loading = false, emptyText = 'אין ימים להצגה',
}: {
  days: MonthDay[]
  profileId: string
  /** may add a report on a missing / open day */
  canEdit: boolean
  /** may set / change / clear an absence */
  canMarkAbsence: boolean
  onAddReport?: (date: string) => void
  renderPairActions?: (pair: AttendancePair, day: MonthDay) => ReactNode
  onChanged: () => void
  labels?: MonthTableLabels
  /** shown on a missing day when the month can't be changed */
  closedNote?: string
  highlight?: string | null
  loading?: boolean
  emptyText?: string
}) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <Table data-testid="month-table">
        <TableHeader>
          <TableRow>
            <TableHead className="text-right">תאריך</TableHead>
            <TableHead className="text-right">סטטוס</TableHead>
            <TableHead className="text-right">כניסה</TableHead>
            <TableHead className="text-right">יציאה</TableHead>
            <TableHead className="text-right">{labels.hours}</TableHead>
            <TableHead className="text-right">{labels.note}</TableHead>
            <TableHead className="text-right">{labels.actions}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground" data-testid="month-loading">טוען...</TableCell></TableRow>
          ) : days.length === 0 ? (
            <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground" data-testid="month-empty">{emptyText}</TableCell></TableRow>
          ) : (
            days.map((d) => (
              <DayRow key={d.date} d={d} profileId={profileId} canEdit={canEdit} canMarkAbsence={canMarkAbsence}
                onAddReport={onAddReport} renderPairActions={renderPairActions} onChanged={onChanged} closedNote={closedNote}
                highlighted={highlight === d.date} />
            ))
          )}
        </TableBody>
      </Table>
    </div>
  )
}

function DayRow({
  d, profileId, canEdit, canMarkAbsence, onAddReport, renderPairActions, onChanged, closedNote, highlighted,
}: {
  d: MonthDay
  profileId: string
  canEdit: boolean
  canMarkAbsence: boolean
  onAddReport?: (date: string) => void
  renderPairActions?: (pair: AttendancePair, day: MonthDay) => ReactNode
  onChanged: () => void
  closedNote?: string
  highlighted: boolean
}) {
  const rowClass =
    d.status === 'missing' ? 'bg-amber-50/60'
      : d.status === 'open_pair' ? 'bg-red-50/50'
        : d.type === 'weekend' || d.type === 'holiday' ? 'bg-muted/40 text-slate-600'
          : ''
  const pairs = d.pairs
  const dash = <span className="text-muted-foreground">—</span>
  const canAdd = canEdit && !!onAddReport

  return (
    <TableRow id={`day-${d.date}`} className={`${rowClass} ${highlighted ? 'ring-2 ring-inset ring-purple-500' : ''} [&>td]:align-top`}
      data-testid="day-row" data-date={d.date} data-status={d.status} data-type={d.type}>
      <TableCell className="text-right whitespace-nowrap font-medium">
        <div className={LINE}><span>{HE_DAYS[d.weekday]}</span>&nbsp;<span dir="ltr">{formatWorkDate(d.date).slice(0, 5)}</span></div>
      </TableCell>
      <TableCell className="text-right"><div className={LINE}><StatusBadge d={d} needReason={canMarkAbsence} /></div></TableCell>
      <TableCell className="text-right">
        {pairs.length === 0 ? <div className={LINE}>{dash}</div> : pairs.map((p) => (
          <div key={p.inEntry.id} className={LINE} dir="ltr"><span className="block w-full text-right">{formatTime(p.inEntry.logged_at)}</span></div>
        ))}
      </TableCell>
      <TableCell className="text-right">
        {pairs.length === 0 ? <div className={LINE}>{dash}</div> : pairs.map((p) => (
          <div key={p.inEntry.id} className={LINE}>
            {p.outEntry ? <span dir="ltr" className="block w-full text-right">{formatTime(p.outEntry.logged_at)}</span>
              : d.checked ? <span className="text-xs font-semibold text-red-700" data-testid="open-pair">פתוח — חסרה יציאה</span>
                : <span className="text-xs text-amber-700">פתוח</span>}
          </div>
        ))}
      </TableCell>
      <TableCell className="text-right whitespace-nowrap">
        {pairs.length === 0 ? <div className={LINE}>{dash}</div> : (
          <>
            {pairs.map((p) => <div key={p.inEntry.id} className={LINE}>{p.open ? '—' : `${formatHours(Math.round(p.hours * 100) / 100)} ש׳`}</div>)}
            {pairs.filter((p) => !p.open).length > 1 && (
              <div className={`${LINE} text-xs font-semibold text-purple-900`} data-testid="day-total">סה״כ {formatHours(Math.round(d.hours * 100) / 100)} ש׳</div>
            )}
          </>
        )}
      </TableCell>
      <TableCell className="text-right max-w-[16rem]">
        {pairs.length === 0
          ? <div className={`${LINE} text-xs text-muted-foreground`}>{d.absence?.note ?? ''}</div>
          : pairs.map((p) => {
            const note = p.outEntry?.notes ?? p.inEntry.notes ?? ''
            return <div key={p.inEntry.id} className={`${LINE} truncate text-xs`} title={note}>{note}</div>
          })}
      </TableCell>
      <TableCell className="text-right">
        {renderPairActions && pairs.map((p) => <div key={p.inEntry.id} className={LINE}>{renderPairActions(p, d)}</div>)}
        <DayActions d={d} profileId={profileId} canAdd={canAdd} canMarkAbsence={canMarkAbsence} onAddReport={onAddReport}
          onChanged={onChanged} closedNote={closedNote} />
      </TableCell>
    </TableRow>
  )
}

function DayActions({
  d, profileId, canAdd, canMarkAbsence, onAddReport, onChanged, closedNote,
}: {
  d: MonthDay
  profileId: string
  canAdd: boolean
  canMarkAbsence: boolean
  onAddReport?: (date: string) => void
  onChanged: () => void
  closedNote?: string
}) {
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  if (d.absence) {
    if (!canMarkAbsence) return null
    if (picking) return <AbsencePicker d={d} profileId={profileId} onDone={() => { setPicking(false); onChanged() }} onCancel={() => setPicking(false)} />
    return (
      <div className={`${LINE} gap-2 text-xs`}>
        <button type="button" className="text-purple-700 underline" data-testid="absence-change" onClick={() => setPicking(true)}>שנה</button>
        <button type="button" className="text-muted-foreground hover:text-red-600 underline" data-testid="absence-clear" disabled={busy}
          onClick={async () => {
            setBusy(true); setErr(null)
            const e = await clearAbsence(d.absence!.id!)
            setBusy(false)
            if (e) setErr(e); else onChanged()
          }}>{busy ? '...' : 'נקה'}</button>
        {err && <span className="text-red-600" data-testid="absence-error">{err}</span>}
      </div>
    )
  }

  const missingLike = d.status === 'missing'
  const todayEmpty = d.isToday && d.pairs.length === 0 && d.type !== 'weekend' && d.type !== 'holiday'
  if (!missingLike && !(canAdd && todayEmpty)) return null
  if (missingLike && !canAdd && !canMarkAbsence) {
    return closedNote ? <div className={LINE}><span className="text-xs text-muted-foreground" data-testid="month-closed-note">{closedNote}</span></div> : null
  }

  if (picking) return <AbsencePicker d={d} profileId={profileId} onDone={() => { setPicking(false); onChanged() }} onCancel={() => setPicking(false)} />

  return (
    <div className={`${LINE} flex-wrap gap-1.5 py-0.5`}>
      {canAdd && missingLike && (
        <Button size="sm" variant="outline" className="h-7 border-amber-400 text-amber-900" data-testid="report-missing" onClick={() => onAddReport?.(d.date)}>הוסף דיווח</Button>
      )}
      {canAdd && todayEmpty && (
        <Button size="sm" variant="outline" className="h-7" data-testid="report-today" onClick={() => onAddReport?.(d.date)}>הוסף דיווח</Button>
      )}
      {canMarkAbsence && missingLike && (
        <Button size="sm" variant="outline" className="h-7" data-testid="absence-open" onClick={() => setPicking(true)}>חופש / מחלה / היעדרות</Button>
      )}
    </div>
  )
}

function AbsencePicker({ d, profileId, onDone, onCancel }: { d: MonthDay; profileId: string; onDone: () => void; onCancel: () => void }) {
  const [kind, setKind] = useState<AbsenceKind | null>(d.absence?.kind ?? null)
  const [note, setNote] = useState(d.absence?.note ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!kind) return setErr('יש לבחור סוג היעדרות')
    setBusy(true); setErr(null)
    const e = await saveAbsence(profileId, d.date, kind, note, d.absence?.id)
    setBusy(false)
    if (e) setErr(e); else onDone()
  }
  return (
    <div className="w-64 space-y-1.5 rounded-md border bg-white p-2 text-xs shadow-sm" data-testid="absence-picker">
      <div className="flex flex-wrap gap-1">
        {ABSENCE_KINDS.map((k) => (
          <Fragment key={k}>
            <button type="button" onClick={() => setKind(k)} data-testid={`absence-kind-${k}`} aria-pressed={kind === k}
              className={`rounded-full border px-2 py-0.5 ${kind === k ? 'border-purple-600 bg-purple-600 text-white' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}>
              {ABSENCE_LABEL[k]}
            </button>
          </Fragment>
        ))}
      </div>
      <input type="text" dir="rtl" maxLength={250} value={note} onChange={(e) => setNote(e.target.value)} placeholder="הערה (אופציונלי)"
        className="w-full rounded border px-2 py-1" data-testid="absence-note" />
      {err && <p className="text-red-600" data-testid="absence-error">{err}</p>}
      <div className="flex gap-1">
        <button type="button" disabled={busy} onClick={() => void save()} className="flex-1 rounded bg-purple-600 px-2 py-1 text-white disabled:opacity-50" data-testid="absence-save">{busy ? '...' : 'שמור'}</button>
        <button type="button" onClick={onCancel} className="rounded border px-2 py-1 text-muted-foreground">ביטול</button>
      </div>
    </div>
  )
}
