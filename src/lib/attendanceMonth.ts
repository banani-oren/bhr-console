// Repair 32 — one month of an employee's attendance, day by day. Repair 52 extended it into THE monthly model:
// every calendar day of the month in ascending order, with its type, pairs, hours, absence and status. It feeds
// the dashboard cards (שעות החודש / ימי נוכחות חסרים), the employee month view, the admin month view and the PDF,
// so no two screens can disagree. Working-day rules: src/lib/ilCalendar.ts (D1); hours: workHours.ts (D6).
// The approval RPC (approve_attendance_month → bhr_attendance_month_check) counts the same way in SQL.
import type { AttendanceLog } from '@/lib/types'
import { dayPairs, type AttendancePair } from '@/lib/attendance'
import { IL_NON_WORKING_DAYS, addCalendarDays, isErevHoliday, isNonWorkingDay, isWorkday, weekdayOf } from '@/lib/ilCalendar'
import { EREV_HOLIDAY_HOURS, STANDARD_WORKDAY_HOURS } from '@/lib/workHours'

export type AbsenceKind = 'vacation' | 'sick' | 'unexcused'
export const ABSENCE_LABEL: Record<AbsenceKind, string> = {
  vacation: 'חופש',
  sick: 'מחלה',
  unexcused: 'היעדרות ללא אישור',
}
export const ABSENCE_KINDS: AbsenceKind[] = ['vacation', 'sick', 'unexcused']

export type AttendanceAbsence = {
  id: string
  profile_id: string
  work_date: string // YYYY-MM-DD
  kind: AbsenceKind
  note: string | null
}

export type DayType = 'workday' | 'weekend' | 'holiday' | 'erev' | 'future'

export type DayStatus =
  | 'present' // a complete in→out pair exists (and no open pair on a past day)
  | `absence:${AbsenceKind}`
  | 'missing' // workday to be reported (before today) with no complete pair and no absence
  | 'open_pair' // a past day with a check-in that has no check-out
  | 'weekend' // Friday/Saturday without a report
  | 'holiday' // official non-working day without a report
  | 'future' // later than today, or today with nothing complete yet

export type MonthDay = {
  date: string // YYYY-MM-DD
  isToday: boolean
  weekday: number // 0 = Sunday … 6 = Saturday
  type: DayType
  status: DayStatus
  workday: boolean
  erev: boolean
  holidayName: string | null
  pairs: AttendancePair[] // open pairs carry open = true
  hours: number // closed pairs only
  hasOpenPair: boolean
  absence: { kind: AbsenceKind; note: string | null; id?: string } | null
  /** a workday up to the cutoff with no complete pair and no absence (counts in totals.missingDays) */
  missing: boolean
  /** inside the checked range (past month: every day; current month: before today) */
  checked: boolean
  expectedHours: number // 0 on non-workdays
}

export const monthBounds = (monthKey: string) => {
  const [y, m] = monthKey.split('-').map(Number)
  const first = `${monthKey}-01`
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
  return { first, last }
}

export function shiftMonthKey(key: string, delta: number): string {
  const [y, m] = key.split('-').map(Number)
  const idx = y * 12 + (m - 1) + delta
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`
}

/**
 * Every calendar day of `monthKey`, ascending. `today` is the Asia/Jerusalem date. A day is "checked" (can be
 * missing / open) only BEFORE today — today is still being reported. A pair entered on a weekend or holiday still
 * shows and is counted (hours, days present), but such a day is never missing.
 */
export function buildMonthDays(
  monthKey: string,
  entries: AttendanceLog[],
  today: string,
  absences: Array<{ work_date: string; kind: AbsenceKind; note?: string | null; id?: string }> = [],
): MonthDay[] {
  const { first, last } = monthBounds(monthKey)
  const byDate = new Map<string, AttendanceLog[]>()
  for (const e of entries) {
    const arr = byDate.get(e.work_date)
    if (arr) arr.push(e)
    else byDate.set(e.work_date, [e])
  }
  const absByDate = new Map<string, { kind: AbsenceKind; note: string | null; id?: string }>()
  for (const a of absences) absByDate.set(a.work_date, { kind: a.kind, note: a.note ?? null, id: a.id })

  const days: MonthDay[] = []
  for (let d = first; d <= last; d = addCalendarDays(d, 1)) {
    const pairs = dayPairs(byDate.get(d) ?? [])
    const closed = pairs.filter((p) => !p.open)
    const hours = closed.reduce((s, p) => s + p.hours, 0)
    const hasOpenPair = pairs.some((p) => p.open)
    const workday = isWorkday(d)
    const erev = isErevHoliday(d)
    const holiday = isNonWorkingDay(d)
    const weekend = !holiday && !workday
    const checked = d < today
    const absence = absByDate.get(d) ?? null

    const type: DayType = holiday ? 'holiday' : weekend ? 'weekend' : d > today ? 'future' : erev ? 'erev' : 'workday'

    let status: DayStatus
    if (checked && hasOpenPair) status = 'open_pair'
    else if (closed.length > 0) status = 'present'
    else if (absence) status = `absence:${absence.kind}`
    else if (holiday) status = 'holiday'
    else if (weekend) status = 'weekend'
    else if (checked) status = 'missing'
    else status = 'future'

    days.push({
      date: d,
      isToday: d === today,
      weekday: weekdayOf(d),
      type,
      status,
      workday,
      erev,
      holidayName: IL_NON_WORKING_DAYS[d] ?? null,
      pairs,
      hours,
      hasOpenPair,
      absence,
      missing: workday && checked && closed.length === 0 && !absence,
      checked,
      expectedHours: workday ? (erev ? EREV_HOLIDAY_HOURS : STANDARD_WORKDAY_HOURS) : 0,
    })
  }
  return days
}

export type MonthTotals = {
  hours: number
  /** days (any type) with at least one complete pair */
  presentDays: number
  /** checked workdays with at least one complete pair */
  presentWorkdays: number
  /** every workday of the month */
  workdays: number
  /** workdays up to the cutoff (past month: all; current: before today) */
  workdaysToDate: number
  expectedHours: number
  vacation: number
  sick: number
  unexcused: number
  missingDays: number
  /** open pairs on checked days */
  openPairs: number
  /** kept for the Repair 32 callers (= presentDays) */
  reportedDays: number
}

/** Identity: presentWorkdays + vacation + sick + unexcused + missingDays = workdaysToDate. */
export function monthTotals(days: MonthDay[]): MonthTotals {
  const checkedWorkdays = days.filter((d) => d.workday && d.checked)
  const absent = (k: AbsenceKind) =>
    checkedWorkdays.filter((d) => d.absence?.kind === k && !d.pairs.some((p) => !p.open)).length
  const presentDays = days.filter((d) => d.pairs.some((p) => !p.open)).length
  const expected = days.reduce((s, d) => s + d.expectedHours, 0)
  return {
    hours: days.reduce((s, d) => s + d.hours, 0),
    presentDays,
    presentWorkdays: checkedWorkdays.filter((d) => d.pairs.some((p) => !p.open)).length,
    workdays: days.filter((d) => d.workday).length,
    workdaysToDate: checkedWorkdays.length,
    expectedHours: Math.round(expected * 100) / 100,
    vacation: absent('vacation'),
    sick: absent('sick'),
    unexcused: absent('unexcused'),
    missingDays: days.filter((d) => d.missing).length,
    openPairs: days.filter((d) => d.checked).reduce((s, d) => s + d.pairs.filter((p) => p.open).length, 0),
    reportedDays: presentDays,
  }
}

/** What still blocks the employee's approval: the missing workdays and the days with an open pair (dates, ascending). */
export function approvalBlockers(days: MonthDay[]): { missing: string[]; open: string[] } {
  return {
    missing: days.filter((d) => d.missing).map((d) => d.date),
    open: days.filter((d) => d.checked && d.hasOpenPair).map((d) => d.date),
  }
}

export const HE_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
export const HE_DAYS = ['יום א׳', 'יום ב׳', 'יום ג׳', 'יום ד׳', 'יום ה׳', 'יום ו׳', 'שבת']
export const monthLabel = (monthKey: string) => {
  const [y, m] = monthKey.split('-').map(Number)
  return `${HE_MONTHS[m - 1]} ${y}`
}
