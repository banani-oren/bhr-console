// Repair 63 — the "what-if" savings scenario: the per-expense "תרחיש" dialog (כרגיל / השהיה מחודש X / שינוי סכום
// ל-₪Y מחודש X) and the bar with the scenario's monthly saving + "החל את התרחיש על ההוצאות" (with confirmation) and
// "נקה תרחיש". Scenario rows (cashflow_scenario_items) are a DRAFT: nothing touches a real expense until "החל".
import { useState } from 'react'
import { FlaskConical } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { addMonths, agorotToInput, fmtAg, parseShekelsToAgorot, type CfExpense } from '@/lib/cashflow'
import { scenarioAmountAllowed, scenarioMonthlySaving, scenarioText, type CfScenarioItem } from '@/lib/cashflowPlan'
import { applyScenarioToExpenses, cfErrorText, clearScenario, deleteScenarioItem, saveScenarioItem } from '@/lib/cashflowData'
import { cn } from '@/lib/utils'


export function ScenarioDialog({ expense, item, todayYm, onClose, onSaved }: {
  expense: CfExpense | null
  item: CfScenarioItem | undefined
  todayYm: string
  onClose: () => void
  onSaved: () => void
}) {
  const [mode, setMode] = useState<'none' | 'pause' | 'amount'>('none')
  const [from, setFrom] = useState('')
  const [amount, setAmount] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState<CfExpense | null>(null)
  if (expense !== last) {
    setLast(expense)
    if (expense) {
      setMode(item?.action ?? 'none')
      setFrom(item ? item.from_month.slice(0, 7) : addMonths(todayYm, 1))
      setAmount(item?.action === 'amount' ? agorotToInput(Number(item.new_amount_agorot)) : agorotToInput(Number(expense.amount_agorot)))
      setErr(null)
    }
  }
  const amountOk = expense ? scenarioAmountAllowed(expense) : false

  const save = async () => {
    if (!expense) return
    setErr(null)
    if (mode !== 'none' && !/^\d{4}-\d{2}$/.test(from)) return setErr('יש לבחור חודש')
    if (mode !== 'none' && from < todayYm) return setErr('התרחיש מתחיל מהחודש הנוכחי או אחריו')
    const ag = mode === 'amount' ? parseShekelsToAgorot(amount) : null
    if (mode === 'amount' && ag == null) return setErr('סכום לא תקין — מספר בשקלים, עד שתי ספרות אחרי הנקודה')
    setBusy(true)
    try {
      if (mode === 'none') { if (item) await deleteScenarioItem(expense.id) } else await saveScenarioItem(expense.id, mode, `${from}-01`, ag)
      onSaved(); onClose()
    } catch (e) { setErr(cfErrorText(e)) } finally { setBusy(false) }
  }

  const opt = (v: typeof mode, label: string, disabled = false) => (
    <label className={cn('flex items-center gap-2 text-sm', disabled && 'opacity-50')}>
      <input type="radio" name="scn-mode" checked={mode === v} disabled={disabled} onChange={() => setMode(v)} data-testid={`scn-mode-${v}`} /> {label}
    </label>
  )
  return (
    <Dialog open={!!expense} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent dir="rtl" className="sm:max-w-md" data-testid="scenario-dialog">
        <DialogHeader>
          <DialogTitle>תרחיש — {expense?.name}</DialogTitle>
          <DialogDescription>טיוטה בלבד: ההוצאה עצמה לא משתנה עד "החל את התרחיש על ההוצאות".</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {opt('none', 'כרגיל')}
          {opt('pause', 'השהיה מחודש')}
          {opt('amount', 'שינוי סכום מחודש', !amountOk)}
          {!amountOk && <p className="text-xs text-muted-foreground">שינוי סכום אפשרי רק להוצאה חוזרת (חודשית, דו-חודשית, רבעונית או שנתית)</p>}
          {mode !== 'none' && (
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1">
                <Label htmlFor="scn-from">מחודש</Label>
                <Input id="scn-from" type="month" dir="ltr" className="text-left" min={todayYm} value={from} onChange={(e) => setFrom(e.target.value)} data-testid="scn-from" />
              </div>
              {mode === 'amount' && (
                <div className="grid gap-1">
                  <Label htmlFor="scn-amount">סכום חדש (₪)</Label>
                  <Input id="scn-amount" inputMode="decimal" dir="ltr" className="text-left" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="scn-amount" />
                </div>
              )}
            </div>
          )}
        </div>
        {err && <p className="text-sm text-destructive" role="alert" data-testid="scn-error">{err}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>ביטול</Button>
          <Button onClick={() => void save()} disabled={busy} data-testid="scn-save">{busy ? 'שומר…' : 'שמור'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ScenarioBar({ items, expenses, onChanged }: { items: CfScenarioItem[]; expenses: CfExpense[]; onChanged: () => void }) {
  const [confirmApply, setConfirmApply] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const byId = new Map(expenses.map((e) => [e.id, e]))
  const rows = items.map((i) => ({ i, e: byId.get(i.expense_id) })).filter((x): x is { i: CfScenarioItem; e: CfExpense } => !!x.e)
  const saving = rows.reduce((s, x) => s + scenarioMonthlySaving(x.e, x.i), 0)

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setErr(null)
    try { setDone(await fn()); onChanged() } catch (e) { setErr(cfErrorText(e)) } finally { setBusy(false); setConfirmApply(false); setConfirmClear(false) }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-sm" data-testid="scenario-bar">
      <FlaskConical className="size-4 text-muted-foreground" />
      {rows.length === 0 ? (
        <span className="text-muted-foreground" data-testid="scenario-empty">אין תרחיש חיסכון — בחרו "תרחיש" בשורת הוצאה או "הוסף לתרחיש" ב"איפה אפשר לחסוך"</span>
      ) : (
        <>
          <span data-testid="scenario-summary">תרחיש חיסכון: {rows.length} פריטים · חיסכון חודשי <span dir="ltr" className="font-semibold tabular-nums">{fmtAg(saving)}</span></span>
          <span className="mr-auto inline-flex items-center gap-2">
            {confirmClear ? (
              <span className="inline-flex items-center gap-1 text-xs">
                לנקות את התרחיש?
                <Button size="sm" variant="destructive" className="h-6 px-2 text-xs" disabled={busy} onClick={() => void run(async () => { await clearScenario(); return 'התרחיש נוקה' })} data-testid="scenario-clear-yes">כן</Button>
                <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => setConfirmClear(false)}>ביטול</Button>
              </span>
            ) : (
              <Button size="sm" variant="outline" className="h-7" onClick={() => setConfirmClear(true)} data-testid="scenario-clear">נקה תרחיש</Button>
            )}
            <Button size="sm" className="h-7" onClick={() => setConfirmApply(true)} data-testid="scenario-apply">החל את התרחיש על ההוצאות</Button>
          </span>
        </>
      )}
      {err && <p className="w-full text-xs text-destructive" role="alert" data-testid="scenario-error">{err}</p>}
      {done && !err && <p className="w-full text-xs text-green-700" data-testid="scenario-done">{done}</p>}

      <Dialog open={confirmApply} onOpenChange={setConfirmApply}>
        <DialogContent dir="rtl" className="sm:max-w-lg" data-testid="scenario-apply-dialog">
          <DialogHeader>
            <DialogTitle>להחיל את התרחיש על ההוצאות?</DialogTitle>
            <DialogDescription>ההוצאות הקבועות יתעדכנו (השהיה = חודש סיום; שינוי סכום = שורה חדשה מהחודש) והתרחיש יימחק. הפעולה נרשמת ביומן השינויים.</DialogDescription>
          </DialogHeader>
          <ul className="max-h-60 space-y-1 overflow-y-auto text-sm">
            {rows.map(({ i, e }) => (
              <li key={i.id} className="flex justify-between gap-3"><span className="truncate">{e.name}</span><span className="shrink-0 text-muted-foreground">{scenarioText(i)}</span></li>
            ))}
          </ul>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setConfirmApply(false)} disabled={busy}>ביטול</Button>
            <Button disabled={busy} data-testid="scenario-apply-yes"
              onClick={() => void run(async () => { const r = await applyScenarioToExpenses(); return `התרחיש הוחל: ${r.paused} הושהו, ${r.changed} שונו (${r.new_rows} שורות חדשות)` })}>
              {busy ? 'מחיל…' : 'החל'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
