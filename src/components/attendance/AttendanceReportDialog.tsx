import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { formatTime, type AttendancePair } from '@/lib/attendance'
import { STANDARD_WORKDAY_HOURS } from '@/lib/workHours'
import { Button } from '@/components/ui/button'
import { DateInput } from '@/components/ui/date-input'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

// Repair 32's recruiter report dialog, moved here in Repair 52 so the employee month view AND the admin month view
// ("הוסף דיווח" on a missing day) share it. Add = one check_in + one check_out; edit = change the pair's times / add
// the missing check-out. The allowed range is enforced by RLS (bhr_attendance_month_open / admin); the dialog only
// mirrors it with min/max.

/** Israel wall-clock date+time → ISO instant, independent of the browser's timezone. */
export function israelToIso(date: string, time: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const target = Date.UTC(y, m - 1, d, hh, mm)
  let guess = target
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(new Date(guess))
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
    const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'))
    guess += target - wall
  }
  return new Date(guess).toISOString()
}

const timeValue = (iso: string) => formatTime(iso) // HH:MM Israel time

export type ReportDialogState = { open: boolean; date: string; pair: AttendancePair | null }

export default function AttendanceReportDialog({
  state, profileId, minDate, maxDate, lockDate = false, onClose, onSaved, footnote, failMessage,
}: {
  state: ReportDialogState
  profileId: string
  minDate: string
  maxDate: string
  lockDate?: boolean
  onClose: () => void
  onSaved: () => void
  footnote?: string
  failMessage?: string
}) {
  const editing = state.pair
  const [date, setDate] = useState(state.date)
  const [inTime, setInTime] = useState(editing ? timeValue(editing.inEntry.logged_at) : '09:00')
  const [outTime, setOutTime] = useState(editing?.outEntry ? timeValue(editing.outEntry.logged_at) : editing ? '' : '17:00')
  const [notes, setNotes] = useState(editing?.outEntry?.notes ?? editing?.inEntry.notes ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    setError(null)
    if (!date || date < minDate || date > maxDate) return setError(`ניתן לדווח רק על תאריכים בטווח ${fmt(minDate)}–${fmt(maxDate)}`)
    if (!inTime) return setError('יש להזין שעת כניסה')
    if (outTime && outTime <= inTime) return setError('שעת היציאה חייבת להיות אחרי שעת הכניסה')
    if (!editing && !outTime) return setError('יש להזין שעת יציאה')
    setSaving(true)
    try {
      const inIso = israelToIso(date, inTime)
      const outIso = outTime ? israelToIso(date, outTime) : null
      const note = notes.trim().slice(0, 250) || null
      if (editing) {
        const { error: e1 } = await supabase.from('attendance_log').update({ logged_at: inIso }).eq('id', editing.inEntry.id)
        if (e1) throw e1
        if (editing.outEntry && outIso) {
          const { error: e2 } = await supabase.from('attendance_log').update({ logged_at: outIso, notes: note }).eq('id', editing.outEntry.id)
          if (e2) throw e2
        } else if (!editing.outEntry && outIso) {
          const { error: e3 } = await supabase.from('attendance_log').insert({ profile_id: editing.inEntry.profile_id, action: 'check_out', logged_at: outIso, notes: note })
          if (e3) throw e3
        }
      } else {
        const { error: e } = await supabase.from('attendance_log').insert([
          { profile_id: profileId, action: 'check_in', logged_at: inIso },
          { profile_id: profileId, action: 'check_out', logged_at: outIso, notes: note },
        ])
        if (e) throw e
      }
      onSaved()
    } catch (e) {
      console.error('attendance save error:', e)
      setError(failMessage ?? 'השמירה נכשלה — נסה שוב.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent dir="rtl" className="max-w-sm" data-testid="report-dialog">
        <DialogHeader><DialogTitle>{editing ? 'עריכת דיווח נוכחות' : 'דיווח נוכחות'}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label>תאריך</Label>
            <DateInput value={date} min={minDate} max={maxDate} disabled={!!editing || lockDate} onChange={(e) => setDate(e.target.value)} data-testid="report-date" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>כניסה</Label>
              <Input type="time" dir="ltr" value={inTime} onChange={(e) => setInTime(e.target.value)} data-testid="report-in" />
            </div>
            <div className="space-y-1">
              <Label>יציאה</Label>
              <Input type="time" dir="ltr" value={outTime} onChange={(e) => setOutTime(e.target.value)} data-testid="report-out" />
            </div>
          </div>
          <div className="space-y-1">
            <Label>הערה (אופציונלי)</Label>
            <Input maxLength={250} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="תיאור קצר של הפעילות" data-testid="report-notes" />
          </div>
          <p className="text-xs text-muted-foreground">{footnote ?? `יום עבודה רגיל = ${STANDARD_WORKDAY_HOURS} שעות בממוצע.`}</p>
          {error && <p className="text-sm text-red-600" data-testid="report-error">{error}</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>ביטול</Button>
          <Button className="bg-purple-600 hover:bg-purple-700 text-white" onClick={() => void save()} disabled={saving} data-testid="report-save">
            {saving ? 'שומר...' : 'שמירה'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const fmt = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
