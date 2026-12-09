// Repair 40 — סטטוס השמה (גיוס only): פעילה / לא הושלמה, with a status date.
// The status changes ONLY through the set_placement_status RPC (one DB transaction); the dialog's
// שמור never writes it. Every change goes through the confirmation dialog below, fed by the RPC's
// dry-run so the user sees exactly which billing events stay / are cancelled / are restored.
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { DateInput } from '@/components/ui/date-input'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import { jerusalemYearMonth } from '@/lib/finance'
import {
  PLACEMENT_LABEL, PLACEMENT_UNKNOWN_ISSUE_TEXT, fmtIsoDate, placementErrorMessage,
  type PlacementEventInfo, type PlacementResult, type PlacementStatusValue,
} from '@/lib/placement'

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' })

const EVENT_STATUS_LABEL: Record<string, string> = {
  pending: 'ממתין', to_bill: 'לחיוב', billed: 'חויב', paid: 'שולם', cancelled: 'מבוטל',
}

async function callRpc(id: string, status: PlacementStatusValue, date: string | null, dryRun: boolean): Promise<PlacementResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'AbortError')), 10000)
  try {
    const { data, error } = await supabase
      .rpc('set_placement_status', { p_transaction_id: id, p_status: status, p_date: date, p_dry_run: dryRun })
      .abortSignal(controller.signal)
    if (error) throw error
    return data as PlacementResult
  } finally {
    clearTimeout(timer)
  }
}

function EventList({ title, tone, events }: { title: string; tone: 'ok' | 'bad' | 'warn'; events: PlacementEventInfo[] }) {
  if (events.length === 0) return null
  const cls = tone === 'bad' ? 'border-red-200 bg-red-50/60' : tone === 'warn' ? 'border-amber-300 bg-amber-50' : 'border-emerald-200 bg-emerald-50/50'
  return (
    <div className={`rounded-md border p-3 space-y-1 ${cls}`}>
      <p className="text-sm font-semibold">{title}</p>
      <ul className="space-y-0.5">
        {events.map((e) => (
          <li key={e.id} className="text-sm flex flex-wrap items-center gap-x-3">
            <span className="text-muted-foreground">#{e.event_index}</span>
            <span>{e.description ?? '—'}</span>
            <span className="font-medium">{ILS.format(e.amount)}</span>
            <span className="text-xs text-muted-foreground">מתוכנן {fmtIsoDate(e.billing_date)} · {EVENT_STATUS_LABEL[e.status] ?? e.status}</span>
            {tone === 'warn' && e.paperless_unknown && (
              <span className="basis-full text-xs font-medium text-amber-800" data-testid="placement-warning-unknown">{PLACEMENT_UNKNOWN_ISSUE_TEXT}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

type Target = { status: PlacementStatusValue; date: string | null }

function PlacementConfirmDialog({
  transactionId, target, currentNet, onClose, onApplied,
}: {
  transactionId: string
  target: Target | null
  currentNet: number | null
  onClose: () => void
  onApplied: (r: PlacementResult) => void
}) {
  // Mounted per target (key) so the date state starts from the target — no reset effect.
  return target ? (
    <ConfirmBody key={`${target.status}|${target.date ?? ''}`} transactionId={transactionId} target={target} currentNet={currentNet} onClose={onClose} onApplied={onApplied} />
  ) : null
}

function ConfirmBody({
  transactionId, target, currentNet, onClose, onApplied,
}: {
  transactionId: string
  target: Target
  currentNet: number | null
  onClose: () => void
  onApplied: (r: PlacementResult) => void
}) {
  const markNot = target.status === 'not_completed'
  const [date, setDate] = useState<string>(target.date ?? jerusalemYearMonth().today)
  const [applying, setApplying] = useState(false)
  const [applyError, setApplyError] = useState<string | null>(null)
  const effectiveDate = markNot ? date || null : null
  const key = `${target.status}|${effectiveDate ?? ''}`
  const [res, setRes] = useState<{ key: string; preview: PlacementResult | null; error: string | null } | null>(null)

  useEffect(() => {
    if (markNot && !effectiveDate) return
    let live = true
    callRpc(transactionId, target.status, effectiveDate, true)
      .then((r) => { if (live) setRes({ key, preview: r, error: null }) })
      .catch((e) => { if (live) setRes({ key, preview: null, error: placementErrorMessage(e) }) })
    return () => { live = false }
  }, [transactionId, target.status, effectiveDate, key, markNot])

  const current = res && res.key === key ? res : null
  const loading = !current && !(markNot && !effectiveDate)
  const preview = current?.preview ?? null
  const error = applyError ?? current?.error ?? null

  const apply = async () => {
    setApplying(true); setApplyError(null)
    try {
      onApplied(await callRpc(transactionId, target.status, effectiveDate, false))
    } catch (e) {
      setApplyError(placementErrorMessage(e))
    } finally {
      setApplying(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !applying) onClose() }}>
      <DialogContent dir="rtl" className="sm:max-w-2xl w-[90vw] max-h-[88vh] overflow-y-auto" data-testid="placement-confirm">
        <DialogHeader>
          <DialogTitle>{markNot ? 'סימון ההשמה כ"לא הושלמה"' : 'החזרת ההשמה לפעילה'}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-1">
          {markNot && (
            <div className="space-y-1.5 max-w-xs">
              <Label>תאריך סטטוס</Label>
              <DateInput value={date} onChange={(e) => setDate(e.target.value)} data-testid="placement-confirm-date" />
              <p className="text-[11px] text-muted-foreground">אירועי חיוב שתאריכם המתוכנן אחרי תאריך זה יבוטלו (אלא אם הופקו להם מסמכים).</p>
            </div>
          )}
          {loading && <p className="text-sm text-purple-500" data-testid="placement-loading">טוען תצוגה מקדימה...</p>}
          {error && <p className="text-sm text-red-600" data-testid="placement-error">{error}</p>}
          {preview && !loading && (
            <div className="space-y-3" data-testid="placement-preview">
              {markNot ? (
                <>
                  <EventList title="אירועי חיוב שיישארו" tone="ok" events={(preview.kept ?? [])} />
                  <EventList title="אירועי חיוב שיבוטלו" tone="bad" events={preview.cancelled ?? []} />
                  {preview.warnings.length > 0 && (
                    <EventList title="אירוע חיוב שהופק לאחר תאריך הסטטוס — יש לבדוק ידנית" tone="warn" events={preview.warnings} />
                  )}
                  {(preview.kept ?? []).length === 0 && (preview.cancelled ?? []).length === 0 && (
                    <p className="text-sm text-muted-foreground">אין אירועי חיוב פעילים בעסקה.</p>
                  )}
                </>
              ) : (
                <>
                  <EventList title="אירועי חיוב שישוחזרו" tone="ok" events={preview.restored ?? []} />
                  {(preview.restored ?? []).length === 0 && (
                    <p className="text-sm text-muted-foreground">אין אירועי חיוב לשחזור — רק הסטטוס ושווי העסקה יוחזרו.</p>
                  )}
                </>
              )}
              <p className="text-sm">
                שווי העסקה:{' '}
                <span className="text-muted-foreground">{currentNet != null ? ILS.format(currentNet) : '—'}</span>
                {' ← '}
                <span className="font-bold text-purple-900" data-testid="placement-new-net">{preview.new_net != null ? ILS.format(Number(preview.new_net)) : '—'}</span>
              </p>
            </div>
          )}
        </div>
        <DialogFooter className="flex gap-2 flex-row-reverse sm:justify-start">
          <Button
            className="bg-purple-600 hover:bg-purple-700 text-white"
            disabled={loading || applying || !preview}
            onClick={apply}
            data-testid="placement-confirm-ok"
          >
            {applying ? 'מעדכן...' : 'אישור'}
          </Button>
          <Button variant="outline" disabled={applying} onClick={onClose} data-testid="placement-confirm-cancel">
            ביטול
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The סטטוס השמה field (+ תאריך סטטוס when לא הושלמה) of the תאריכים section. */
export default function PlacementStatusField({
  transactionId, status, statusDate, canEdit, currentNet, onApplied,
}: {
  transactionId: string
  status: PlacementStatusValue
  statusDate: string | null
  canEdit: boolean
  currentNet: number | null
  onApplied: (r: PlacementResult) => void
}) {
  const [target, setTarget] = useState<Target | null>(null)
  const notCompleted = status === 'not_completed'
  return (
    <>
      <div className="space-y-1.5" data-testid="placement-field">
        <Label>סטטוס השמה</Label>
        {canEdit ? (
          <Select
            value={status}
            onValueChange={(v) => {
              if (v === status || (v !== 'active' && v !== 'not_completed')) return
              setTarget({ status: v, date: v === 'not_completed' ? jerusalemYearMonth().today : null })
            }}
          >
            <SelectTrigger data-testid="placement-select">
              <span className="text-sm truncate">{PLACEMENT_LABEL[status]}</span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">{PLACEMENT_LABEL.active}</SelectItem>
              <SelectItem value="not_completed">{PLACEMENT_LABEL.not_completed}</SelectItem>
            </SelectContent>
          </Select>
        ) : (
          <p className="text-sm h-9 flex items-center" data-testid="placement-readonly">{PLACEMENT_LABEL[status]}</p>
        )}
      </div>
      {notCompleted && (
        <div className="space-y-1.5" data-testid="placement-date-field">
          <Label>תאריך סטטוס</Label>
          {canEdit ? (
            <DateInput
              value={statusDate ?? ''}
              onChange={(e) => { if (e.target.value && e.target.value !== statusDate) setTarget({ status: 'not_completed', date: e.target.value }) }}
              data-testid="placement-date"
            />
          ) : (
            <p className="text-sm h-9 flex items-center">{fmtIsoDate(statusDate)}</p>
          )}
        </div>
      )}
      {canEdit && (
        <PlacementConfirmDialog
          transactionId={transactionId}
          target={target}
          currentNet={currentNet}
          onClose={() => setTarget(null)}
          onApplied={(r) => { setTarget(null); onApplied(r) }}
        />
      )}
    </>
  )
}
