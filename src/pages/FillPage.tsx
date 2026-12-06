import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ShieldCheck } from 'lucide-react'
import BrandLogo from '@/components/BrandLogo'
import AttendanceCorrectionView from '@/components/attendance/AttendanceCorrectionView'
import type { MonthEditApi } from '@/components/attendance/monthEditApi'
import type { MonthBonusResult } from '@/components/attendance/useMonthBonus'
import { todayIsrael } from '@/lib/attendance'
import { monthLabel } from '@/lib/attendanceMonth'
import { callFill, FILL_FATAL_CODES, type FillModel, type FillOp } from '@/lib/attendanceFill'

// Repair 55 — /fill/:token: the PUBLIC page of an employee's monthly attendance fill link (no sidebar, no login, no
// auth bootstrap — App.tsx renders it outside AuthProvider, and it is exempt from the mobile hard lock). Same
// correction view as the console's "השלמה ואישור" (AttendanceCorrectionView); every read and write goes through the
// attendance-fill Edge Function, scoped by the token. noindex, no referrer, no analytics; the token is never logged.

type Phase =
  | { kind: 'loading' }
  | { kind: 'fatal'; message: string }
  | { kind: 'ready'; model: FillModel }
  | { kind: 'approved'; model: FillModel }

function useNoIndex() {
  useEffect(() => {
    const metas = [
      Object.assign(document.createElement('meta'), { name: 'robots', content: 'noindex, nofollow' }),
      Object.assign(document.createElement('meta'), { name: 'referrer', content: 'no-referrer' }),
    ]
    metas.forEach((m) => document.head.appendChild(m))
    const prevTitle = document.title
    document.title = 'דוח נוכחות — BANANI HR'
    return () => { metas.forEach((m) => m.remove()); document.title = prevTitle }
  }, [])
}

export default function FillPage() {
  useNoIndex()
  const { token = '' } = useParams()
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  const today = todayIsrael()

  useEffect(() => {
    let alive = true
    void callFill('load', token).then((r) => {
      if (!alive) return
      if (r.ok && 'days' in r) setPhase({ kind: 'ready', model: r })
      else setPhase({ kind: 'fatal', message: !r.ok ? r.error : 'הקישור אינו תקין' })
    })
    return () => { alive = false }
  }, [token])

  // One change → the fresh model from the server. A link-level refusal ends the page; anything else goes back to
  // the line / dialog that made the change.
  const save = useCallback(async (op: FillOp): Promise<string | null> => {
    const r = await callFill('save', token, op)
    if (r.ok && 'days' in r) { setPhase({ kind: 'ready', model: r }); return null }
    if (!r.ok && FILL_FATAL_CODES.has(r.code)) { setPhase({ kind: 'fatal', message: r.error }); return null }
    return !r.ok ? r.error : 'הפעולה נכשלה — נסה שוב'
  }, [token])

  const api = useMemo<MonthEditApi>(() => ({
    savePair: ({ date, inIso, outIso, note, pair }) => save(pair
      ? { op: 'edit_pair', in_id: pair.inEntry.id, out_id: pair.outEntry?.id ?? null, in: inIso, out: outIso, note }
      : { op: 'add_pair', date, in: inIso, out: outIso, note }),
    deletePair: (pair) => save({ op: 'delete_pair', in_id: pair.inEntry.id, out_id: pair.outEntry?.id ?? null }),
    saveAbsence: (date, kind, note) => save({ op: 'set_absence', date, kind, note }),
    clearAbsence: (date) => save({ op: 'clear_absence', date }),
  }), [save])

  const approve = async (): Promise<string | null> => {
    const r = await callFill('approve', token)
    if (r.ok) {
      setPhase((p) => (p.kind === 'ready' ? { kind: 'approved', model: p.model } : p))
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return null
    }
    if (FILL_FATAL_CODES.has(r.code)) { setPhase({ kind: 'fatal', message: r.error }); return null }
    return r.error
  }

  const model = phase.kind === 'ready' || phase.kind === 'approved' ? phase.model : null
  const bonus: MonthBonusResult | null = model?.bonus
    ? { data: model.bonus, computedAt: model.computed_at, loading: false, error: false }
    : null

  return (
    <div dir="rtl" className="min-h-[100dvh] bg-slate-50" data-testid="fill-page" data-phase={phase.kind}>
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
          <BrandLogo variant="navy" size={34} />
          <span className="text-sm font-semibold tracking-wide text-[#150c82]">BANANI HR</span>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-3 py-5 sm:px-4">
        {phase.kind === 'loading' && <p className="py-20 text-center text-muted-foreground" data-testid="fill-loading">טוען את הדוח...</p>}

        {phase.kind === 'fatal' && (
          <div className="mx-auto mt-10 max-w-md rounded-xl border bg-white p-6 text-center shadow-sm" data-testid="fill-message">
            <p className="text-lg font-semibold text-slate-800">{phase.message}</p>
          </div>
        )}

        {model && (
          <div className="space-y-4">
            <div className="space-y-1">
              <h1 className="text-xl font-bold text-purple-900 sm:text-2xl" data-testid="fill-title">דוח נוכחות — {monthLabel(model.month)}</h1>
              {phase.kind === 'ready' && (
                <p className="text-sm text-slate-700" data-testid="fill-greeting">שלום {model.first_name}, נא לעבור על הדוח, להשלים ימים חסרים ולאשר.</p>
              )}
            </div>
            {phase.kind === 'approved' && (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-emerald-900" data-testid="fill-approved">
                <ShieldCheck className="h-5 w-5 shrink-0" />
                <span className="font-semibold">תודה, הדוח אושר ונשלח</span>
              </div>
            )}
            <AttendanceCorrectionView
              monthKey={model.month}
              days={model.days}
              totals={model.totals}
              today={today}
              profileId=""
              api={api}
              onChanged={() => {}}
              onApprove={approve}
              bonus={bonus}
              readOnly={phase.kind === 'approved'}
            />
          </div>
        )}
      </main>
    </div>
  )
}
