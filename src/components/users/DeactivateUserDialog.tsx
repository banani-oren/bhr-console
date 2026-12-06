// Repair 54 (D5): "השבת משתמש" — shows what the leaving employee still holds and lets the admin move her open
// deals to another ACTIVE employee. Data: user_offboarding_summary; action: set-user-active (one call).
import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { useSaveWatchdog } from '@/hooks/useSaveWatchdog'
import { errorText, fetchOffboardingSummary, setUserActive, TIMEOUT_MSG, type OffboardingSummary, type OpenDeal } from '@/lib/userAdmin'

type Person = { id: string; full_name: string; status?: string | null }

const fmtMoney = (n: number) =>
  new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 2 }).format(Number(n) || 0)
const fmtHours = (n: number) => new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2 }).format(Number(n) || 0)
const dealTitle = (d: OpenDeal) => [d.position_name, d.candidate_name].filter(Boolean).join(' · ') || '—'

type Props = {
  user: Person | null
  /** Every profile — the reassignment target list is built from the ACTIVE ones, excluding the leaving user. */
  people: Person[]
  onClose: () => void
  onDone: () => void
}

export default function DeactivateUserDialog(props: Props) {
  // Keyed by the user: every open starts from fresh state (no reset-in-effect).
  return <DeactivateUserDialogBody key={props.user?.id ?? 'none'} {...props} />
}

function DeactivateUserDialogBody({ user, people, onClose, onDone }: Props) {
  const [summary, setSummary] = useState<OffboardingSummary | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loading, setLoading] = useState(!!user)
  const [reload, setReload] = useState(0)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [targetId, setTargetId] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  useSaveWatchdog(saving, () => { setSaving(false); setSaveError(TIMEOUT_MSG) })

  useEffect(() => {
    if (!user) return
    let cancelled = false
    fetchOffboardingSummary(user.id)
      .then((s) => {
        if (cancelled) return
        setSummary(s)
        // Default: open placements checked, deals awaiting collection unchecked.
        setChecked(new Set(s.open_deals.filter((d) => d.is_open_placement).map((d) => d.id)))
      })
      .catch((e) => { if (!cancelled) setLoadError(errorText(e, 'טעינת הנתונים נכשלה')) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [user, reload])

  const targets = useMemo(
    () => people.filter((p) => p.id !== user?.id && p.status !== 'inactive').sort((a, b) => a.full_name.localeCompare(b.full_name, 'he')),
    [people, user],
  )
  const placements = summary?.open_deals.filter((d) => d.is_open_placement) ?? []
  const awaiting = summary?.open_deals.filter((d) => !d.is_open_placement) ?? []
  const needsTarget = checked.size > 0 && !targetId

  const toggle = (id: string) => setChecked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })

  async function confirm() {
    if (!user || !summary || needsTarget) return
    setSaving(true); setSaveError(null)
    try {
      const ids = summary.open_deals.map((d) => d.id).filter((id) => checked.has(id))
      await setUserActive(user.id, false, ids.length > 0 ? { to_user_id: targetId, transaction_ids: ids } : undefined)
      onDone()
    } catch (e) {
      setSaveError(errorText(e, 'ההשבתה נכשלה'))
    } finally {
      setSaving(false)
    }
  }

  const dealRow = (d: OpenDeal) => (
    <label key={d.id} className="flex items-start gap-2 rounded px-1 py-1 text-sm hover:bg-purple-50 cursor-pointer" data-testid="offboarding-deal">
      <input type="checkbox" className="mt-1" checked={checked.has(d.id)} onChange={() => toggle(d.id)} data-testid={`reassign-check-${d.id}`} />
      <span className="flex-1 min-w-0">
        <span className="font-medium">{d.client_name ?? '—'}</span>
        <span className="text-muted-foreground"> · {dealTitle(d)}</span>
      </span>
      <span className="whitespace-nowrap tabular-nums text-muted-foreground">
        {Number(d.unpaid_amount) > 0 ? `לא נגבה ${fmtMoney(d.unpaid_amount)}` : '—'}
      </span>
    </label>
  )

  return (
    <Dialog open={!!user} onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent dir="rtl" className="sm:max-w-xl max-h-[90vh] overflow-y-auto" data-testid="deactivate-dialog">
        <DialogHeader>
          <DialogTitle>השבתת משתמש — {user?.full_name}</DialogTitle>
        </DialogHeader>

        {loading && <p className="py-6 text-center text-sm text-muted-foreground" data-testid="offboarding-loading">טוען נתונים...</p>}

        {loadError && (
          <div className="space-y-2 py-2" data-testid="offboarding-error">
            <p className="text-sm text-destructive">{loadError}</p>
            <Button size="sm" variant="outline" onClick={() => { setLoading(true); setLoadError(null); setReload((n) => n + 1) }}>נסה שוב</Button>
          </div>
        )}

        {summary && !loading && (
          <div className="space-y-4 text-sm">
            <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900" data-testid="offboarding-note">
              המשתמש לא יוכל להתחבר. כל הנתונים שלו נשמרים.
            </p>

            <section className="space-y-1">
              <h3 className="font-semibold">השמות פתוחות</h3>
              {placements.length === 0
                ? <p className="text-muted-foreground" data-testid="no-open-placements">אין השמות פתוחות</p>
                : placements.map(dealRow)}
            </section>

            <section className="space-y-1">
              <h3 className="font-semibold">עסקאות שממתינות לגבייה</h3>
              {awaiting.length === 0
                ? <p className="text-muted-foreground" data-testid="no-awaiting">אין עסקאות שממתינות לגבייה</p>
                : (
                  <>
                    {awaiting.map(dealRow)}
                    <p className="text-xs text-amber-700">העברת עסקה שממתינה לגבייה תעביר את הבונוס עליה למוביל החדש.</p>
                  </>
                )}
            </section>

            {summary.open_deals.length > 0 && (
              <section className="space-y-1.5 rounded-md border p-3" data-testid="reassign-block">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">העבר עסקאות פתוחות למוביל:</span>
                  <Select value={targetId} onValueChange={(v) => setTargetId(v ?? '')}>
                    <SelectTrigger className="w-48" data-testid="reassign-target">
                      <span className="truncate">{targets.find((t) => t.id === targetId)?.full_name ?? 'בחר עובד/ת'}</span>
                    </SelectTrigger>
                    <SelectContent>
                      {targets.map((t) => <SelectItem key={t.id} value={t.id}>{t.full_name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <p className="text-xs text-muted-foreground">
                  רק העסקאות המסומנות יועברו. ניתן גם לא להעביר דבר — יש לבטל את הסימון של כל העסקאות.
                </p>
                {needsTarget && <p className="text-xs text-destructive" data-testid="needs-target">יש לבחור מוביל חדש או לבטל את סימון העסקאות.</p>}
              </section>
            )}

            <section className="space-y-1" data-testid="unbilled-hours">
              <h3 className="font-semibold">שעות שטרם חויבו</h3>
              <p>
                {summary.unbilled_hours.count === 0
                  ? 'אין שעות שטרם חויבו.'
                  : `${summary.unbilled_hours.count} רשומות · ${fmtHours(summary.unbilled_hours.hours)} שעות — נשארות על שם העובד/ת וניתן לחייב אותן כרגיל.`}
              </p>
            </section>

            <section className="space-y-1" data-testid="pending-requests">
              <h3 className="font-semibold">בקשות תיקון נוכחות ממתינות</h3>
              <p>
                {summary.pending_edit_requests === 0
                  ? 'אין בקשות ממתינות.'
                  : `${summary.pending_edit_requests} בקשות — נשארות ממתינות לבדיקת מנהל.`}
              </p>
            </section>

            {saveError && <p className="text-sm text-destructive" data-testid="deactivate-error">{saveError}</p>}
          </div>
        )}

        <DialogFooter className="flex gap-2 flex-row-reverse">
          <Button
            variant="destructive"
            onClick={confirm}
            disabled={!summary || loading || saving || needsTarget}
            data-testid="deactivate-confirm"
          >
            {saving ? 'משבית...' : 'השבת'}
          </Button>
          <Button variant="outline" onClick={onClose} disabled={saving}>ביטול</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
