// Repair 62 — /cashflow "תזרים" (admin only; never on /m). Header (latest bank balance, "עדכן יתרת בנק", toggles,
// settings) · tab "תחזית" (chart + the 12-month table, every cell a drill-down) · tab "הוצאות קבועות".
// Every number comes from buildCashflow() (src/lib/cashflow.ts) over the queries in cashflowData.ts.
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Landmark, RefreshCw, Wallet } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import DrillDownDialog, { type DrillColumn, type DrillItem, type DrillSpec } from '@/components/DrillDownDialog'
import TransactionDialog from '@/components/TransactionDialog'
import CashflowTable, { type CellRef } from '@/components/cashflow/CashflowTable'
import CashflowChart from '@/components/cashflow/CashflowChart'
import ExpensesTab from '@/components/cashflow/ExpensesTab'
import { BankBalanceDialog, CashflowSettingsPopover } from '@/components/cashflow/CashflowDialogs'
import { jerusalemYearMonth } from '@/lib/finance'
import { supabase } from '@/lib/supabase'
import type { Transaction } from '@/lib/types'
import {
  CATEGORY_LABEL, DEFAULT_SETTINGS, addMonths, bonusInputs, buildCashflow, cfMonthLabel, fmtAg, type CfLine,
} from '@/lib/cashflow'
import {
  CF_KEYS, cfErrorText, updateSettings, useBonusEvents, useBonusProfiles, useCfBalances, useCfExpenses, useCfSettings, useCfSources,
} from '@/lib/cashflowData'
import { cn } from '@/lib/utils'

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const COLS: DrillColumn[] = [
  { key: 'client', label: 'לקוח / פריט' },
  { key: 'desc', label: 'פירוט' },
  { key: 'invoice', label: 'חשבון עסקה' },
  { key: 'date', label: 'תאריך' },
  { key: 'text', label: 'הערה' },
  { key: 'amount', label: 'סכום' },
]
const toItem = (l: CfLine, sign = 1): DrillItem => ({
  id: l.id, dealId: l.dealId ?? null, clientId: l.clientId ?? null, client: l.label, desc: l.desc ?? null,
  invoice: l.kind === 'expense' || l.kind === 'vat' || l.kind === 'advance' || l.kind === 'bonus' ? null : l.invoice ?? null,
  date: l.date, text: l.flag ?? null, amount: l.amount * sign, plainClient: !l.dealId,
})

export default function Cashflow() {
  const qc = useQueryClient()
  const today = jerusalemYearMonth().today
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'expenses' ? 'expenses' : 'forecast'
  const setTab = (t: 'forecast' | 'expenses') => setParams((p) => { const n = new URLSearchParams(p); if (t === 'forecast') n.delete('tab'); else n.set('tab', t); return n }, { replace: true })

  const settingsQ = useCfSettings()
  const expensesQ = useCfExpenses()
  const balancesQ = useCfBalances()
  const sourcesQ = useCfSources()
  const profilesQ = useBonusProfiles()
  const bonusEventsQ = useBonusEvents()
  const queries = [settingsQ, expensesQ, balancesQ, sourcesQ, profilesQ, bonusEventsQ]
  const loading = queries.some((q) => q.isLoading)
  const error = queries.find((q) => q.error)?.error

  const [includePrivate, setIncludePrivate] = useState(true)
  const [override, setOverride] = useState<{ overdue?: boolean; planned?: boolean }>({})
  const [toggleErr, setToggleErr] = useState<string | null>(null)
  const settings = settingsQ.data ?? null
  const includeOverdue = override.overdue ?? settings?.include_overdue_in_current_month ?? true
  const includePlanned = override.planned ?? settings?.include_planned_not_invoiced ?? true

  const [balanceOpen, setBalanceOpen] = useState(false)
  const [drill, setDrill] = useState<CellRef | 'unplaced' | null>(null)
  const [returnDrill, setReturnDrill] = useState<CellRef | 'unplaced' | null>(null)
  const [dealOpen, setDealOpen] = useState<Transaction | null>(null)
  const [dealErr, setDealErr] = useState<string | null>(null)

  const result = useMemo(() => {
    if (!sourcesQ.data || !expensesQ.data || !balancesQ.data) return null
    const ym0 = today.slice(0, 7)
    const profiles = (profilesQ.data ?? []).filter((p) => p.status !== 'inactive')
    const bonuses = bonusInputs(profiles, bonusEventsQ.data ?? [], ym0, addMonths(ym0, -24), addMonths(ym0, 11))
    return buildCashflow({
      today, settings: settings ?? DEFAULT_SETTINGS, expenses: expensesQ.data, balances: balancesQ.data,
      events: sourcesQ.data.events, deals: sourcesQ.data.deals, clients: sourcesQ.data.clients, bonuses,
      includePrivate, includeOverdue, includePlanned,
    })
  }, [today, settings, expensesQ.data, balancesQ.data, sourcesQ.data, profilesQ.data, bonusEventsQ.data, includePrivate, includeOverdue, includePlanned])

  const refreshAll = () => { for (const k of Object.values(CF_KEYS)) void qc.invalidateQueries({ queryKey: k }); void qc.invalidateQueries({ queryKey: ['bonus-events'] }); void qc.invalidateQueries({ queryKey: ['profiles-with-bonus'] }) }

  const setToggle = async (k: 'overdue' | 'planned', v: boolean) => {
    setOverride((o) => ({ ...o, [k]: v }))
    setToggleErr(null)
    if (!settings) return
    try {
      await updateSettings(settings.id, k === 'overdue' ? { include_overdue_in_current_month: v } : { include_planned_not_invoiced: v })
      await qc.invalidateQueries({ queryKey: CF_KEYS.settings })
      setOverride((o) => { const n = { ...o }; delete n[k]; return n })
    } catch (e) { setToggleErr(cfErrorText(e)) }
  }

  const openDeal = async (dealId: string) => {
    setDealErr(null)
    const r = await supabase.from('transactions').select('*').eq('id', dealId).maybeSingle()
    if (r.error || !r.data) { setDealErr('לא ניתן לפתוח את העסקה'); return }
    setReturnDrill(drill); setDrill(null); setDealOpen(r.data as Transaction)
  }

  const spec: DrillSpec | null = useMemo(() => {
    if (!drill || !result) return null
    if (drill === 'unplaced') {
      return { id: 'unplaced', title: 'כסף ללא מועד — לא נכלל בתזרים', subtitle: 'חשבונות ללא תאריך תשלום צפוי, חיובים ללא תאריך חיוב מתוכנן ויתרות עסקה שטרם נוצר להן חיוב', columns: COLS, items: result.unplaced.map((l) => toItem(l)) }
    }
    const m = result.months.find((x) => x.key === drill.month)
    if (!m) return null
    const k = result.months.indexOf(m)
    const when = cfMonthLabel(m.key)
    const id = JSON.stringify(drill)
    switch (drill.row) {
      case 'opening': {
        if (k > 0) {
          const prev = result.months[k - 1]
          return { id, title: `יתרת פתיחה — ${when}`, columns: COLS, items: [{ id: 'prev', dealId: null, clientId: null, client: `יתרת סגירה ${prev.label}`, amount: m.opening, plainClient: true }] }
        }
        const b = result.balance
        const items: DrillItem[] = b ? [{ id: 'bal', dealId: null, clientId: null, client: 'יתרת בנק', desc: b.note, date: b.as_of, amount: Number(b.amount_agorot), plainClient: true }] : []
        for (const l of result.carried) items.push(toItem(l))
        return {
          id, title: `יתרת פתיחה — ${when} (נכון להיום ${dmy(today)})`, columns: COLS, items,
          subtitle: b ? `יתרת הבנק מ-${dmy(b.as_of)} ועוד/פחות התנועות מאז ועד היום (כולל)` : 'לא הוזנה יתרת בנק — התחזית מתחילה מ-₪0',
        }
      }
      case 'invoiced': return { id, title: `חשבונות שהופקו — ${when}`, subtitle: 'חשבונות עסקה פתוחים לפי תאריך תשלום צפוי, כולל מע״מ', columns: COLS, items: m.invoiced.map((l) => toItem(l)) }
      case 'overdue':
        if (k === 0 && !includeOverdue) return { id, title: 'באיחור — לא נכלל בתזרים', subtitle: 'הפעל "כולל באיחור" כדי לצפות אותם החודש', columns: COLS, items: result.overdueAll.map((l) => toItem(l)) }
        return { id, title: `באיחור — ${when}`, subtitle: k === 0 ? 'חשבונות שעבר תאריך התשלום הצפוי שלהם — צפויים להיכנס החודש' : 'חשבונות באיחור נכנסים רק לחודש הנוכחי', columns: COLS, items: m.overdue.map((l) => toItem(l)) }
      case 'planned': return { id, title: `צפי שטרם הופק — ${when}`, subtitle: 'חיובים מתוכננים (עסקאות מאושרות שלא נפלו) לפי תאריך החיוב + תנאי התשלום של הלקוח, כולל מע״מ', columns: COLS, items: m.planned.map((l) => toItem(l)) }
      case 'inflow': return { id, title: `סה״כ כניסות — ${when}`, columns: COLS, items: [...m.invoiced, ...m.overdue, ...m.planned].map((l) => toItem(l)) }
      case 'outflow': return { id, title: `סה״כ יציאות — ${when}`, subtitle: k === 0 ? 'מהיום והלאה' : undefined, columns: COLS, items: m.out.map((l) => toItem(l)) }
      case 'category': return { id, title: `${CATEGORY_LABEL[drill.category]} — ${when}`, columns: COLS, items: m.out.filter((l) => l.category === drill.category).map((l) => toItem(l)) }
      case 'item': {
        const lines = m.out.filter((l) => l.itemKey === drill.itemKey)
        const label = result.items.find((i) => i.itemKey === drill.itemKey)?.label ?? ''
        return { id, title: `${label} — ${when}`, columns: COLS, items: lines.map((l) => toItem(l)) }
      }
      case 'closing': {
        const items: DrillItem[] = [{ id: 'open', dealId: null, clientId: null, client: 'יתרת פתיחה', amount: m.opening, plainClient: true }]
        for (const l of [...m.invoiced, ...m.overdue, ...m.planned]) items.push(toItem(l))
        for (const l of m.out) items.push(toItem(l, -1))
        return {
          id, title: `יתרת סגירה — ${when}`, columns: COLS, items, totalLabel: 'יתרת סגירה',
          subtitle: m.lowBalance ? 'יתרה נמוכה: נמוכה מהיציאות של החודש הבא' : 'פתיחה + כניסות − יציאות',
        }
      }
    }
  }, [drill, result, today, includeOverdue])

  const negatives = result?.months.filter((m) => m.negative) ?? []
  const unplacedTotal = result?.unplaced.reduce((s, l) => s + l.amount, 0) ?? 0
  const overdueOff = !includeOverdue && (result?.overdueAll.length ?? 0) > 0

  return (
    <div className="min-w-0 space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold"><Wallet className="size-6 text-purple-600" /> תזרים</h1>
        <div className="flex gap-1 rounded-lg border p-0.5" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'forecast'} onClick={() => setTab('forecast')} data-testid="cf-tab-forecast"
            className={cn('rounded-md px-3 py-1 text-sm cursor-pointer', tab === 'forecast' ? 'bg-purple-600 text-white' : 'hover:bg-muted')}>תחזית 12 חודשים</button>
          <button type="button" role="tab" aria-selected={tab === 'expenses'} onClick={() => setTab('expenses')} data-testid="cf-tab-expenses"
            className={cn('rounded-md px-3 py-1 text-sm cursor-pointer', tab === 'expenses' ? 'bg-purple-600 text-white' : 'hover:bg-muted')}>הוצאות קבועות</button>
        </div>
      </div>

      {loading && <Card><CardContent className="py-12 text-center text-muted-foreground" data-testid="cf-loading">טוען תזרים…</CardContent></Card>}
      {!loading && error && (
        <Card><CardContent className="space-y-3 py-10 text-center" data-testid="cf-error">
          <p className="text-destructive">לא ניתן לטעון את נתוני התזרים: {cfErrorText(error)}</p>
          <Button variant="outline" onClick={refreshAll}><RefreshCw className="size-4" /> נסה שוב</Button>
        </CardContent></Card>
      )}

      {!loading && !error && result && (
        <>
          <Card>
            <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-3 py-3">
              <div className="flex items-center gap-2" data-testid="cf-balance">
                <Landmark className="size-5 text-muted-foreground" />
                {result.balance ? (
                  <div>
                    <p className="text-sm">יתרת בנק: <span dir="ltr" className={cn('font-bold tabular-nums', Number(result.balance.amount_agorot) < 0 && 'text-red-600')}>{fmtAg(Number(result.balance.amount_agorot))}</span>
                      <span className="text-muted-foreground"> · נכון ל-{dmy(result.balance.as_of)}</span></p>
                    {result.carried.length > 0 && (
                      <p className="text-xs text-muted-foreground" data-testid="cf-balance-today">משוער להיום: <span dir="ltr" className="tabular-nums">{fmtAg(result.months[0].opening)}</span></p>
                    )}
                  </div>
                ) : <p className="text-sm font-semibold text-red-600" data-testid="cf-no-balance">לא הוזנה יתרת בנק</p>}
              </div>
              <Button size="sm" variant={result.balance ? 'outline' : 'default'} onClick={() => setBalanceOpen(true)} data-testid="cf-balance-btn">עדכן יתרת בנק</Button>
              <div className="flex flex-wrap items-center gap-4 text-sm">
                <label className="inline-flex items-center gap-2"><Switch checked={includePrivate} onCheckedChange={setIncludePrivate} data-testid="cf-toggle-private" /> כולל פרטי</label>
                <label className="inline-flex items-center gap-2"><Switch checked={includeOverdue} onCheckedChange={(v) => void setToggle('overdue', v)} data-testid="cf-toggle-overdue" /> כולל באיחור</label>
                <label className="inline-flex items-center gap-2"><Switch checked={includePlanned} onCheckedChange={(v) => void setToggle('planned', v)} data-testid="cf-toggle-planned" /> כולל צפי (טרם הופק)</label>
              </div>
              {settings && <div className="mr-auto"><CashflowSettingsPopover settings={settings} onSaved={() => void qc.invalidateQueries({ queryKey: CF_KEYS.settings })} /></div>}
              {toggleErr && <p className="w-full text-xs text-destructive" role="alert">{toggleErr}</p>}
            </CardContent>
          </Card>

          {tab === 'forecast' && (
            <>
              {(result.noBalance || negatives.length > 0 || unplacedTotal > 0 || overdueOff) && (
                <div className="space-y-1.5" data-testid="cf-notices">
                  {result.noBalance && (
                    <p className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700" data-testid="cf-notice-no-balance">
                      <AlertTriangle className="size-4" /> לא הוזנה יתרת בנק — התחזית מתחילה מ-₪0. לחץ "עדכן יתרת בנק".
                    </p>
                  )}
                  {negatives.length > 0 && (
                    <p className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700" data-testid="cf-notice-negative">
                      <AlertTriangle className="size-4" /> יתרה שלילית צפויה ב: {negatives.map((m) => m.label).join(', ')}
                    </p>
                  )}
                  {overdueOff && (
                    <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-sm text-amber-800">
                      {result.overdueAll.length} חשבונות באיחור ({fmtAg(result.overdueAll.reduce((s, l) => s + l.amount, 0))} כולל מע״מ) אינם נכללים בתזרים.
                    </p>
                  )}
                  {unplacedTotal > 0 && (
                    <button type="button" onClick={() => setDrill('unplaced')} data-testid="cf-notice-unplaced"
                      className="block w-full rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-right text-sm text-amber-800 hover:bg-amber-100 cursor-pointer">
                      {fmtAg(unplacedTotal)} (כולל מע״מ) ללא מועד — לא נכלל בתזרים · {result.unplaced.length} פריטים · לפירוט
                    </button>
                  )}
                </div>
              )}
              <Card>
                <CardHeader className="pb-0"><CardTitle className="text-base font-semibold">יתרה, כניסות ויציאות — 12 חודשים</CardTitle></CardHeader>
                <CardContent><CashflowChart months={result.months} /></CardContent>
              </Card>
              <Card className="min-w-0">
                <CardContent className="pt-4">
                  <CashflowTable result={result} includePrivate={includePrivate} includeOverdue={includeOverdue} onCell={setDrill} />
                  <p className="mt-2 text-xs text-muted-foreground">
                    כל הסכומים כוללים מע״מ כפי שהם יוצאים ונכנסים מהחשבון. מע״מ ומקדמות (11% מהמחזור לפני מע״מ) של חודש משולמים ב-{settings?.tax_payment_day ?? 15} לחודש שאחריו; בונוס של חודש משולם עם המשכורת של החודש שאחריו. לחיצה על כל סכום פותחת את הפירוט.
                  </p>
                  {dealErr && <p className="mt-1 text-sm text-destructive" role="alert">{dealErr}</p>}
                </CardContent>
              </Card>
            </>
          )}

          {tab === 'expenses' && expensesQ.data && (
            <ExpensesTab expenses={expensesQ.data} today={today} onChanged={() => void qc.invalidateQueries({ queryKey: CF_KEYS.expenses })} />
          )}

          <BankBalanceDialog open={balanceOpen} onOpenChange={setBalanceOpen} today={today} history={balancesQ.data ?? []}
            onSaved={() => void qc.invalidateQueries({ queryKey: CF_KEYS.balances })} />
        </>
      )}

      <DrillDownDialog spec={spec} onClose={() => setDrill(null)} onOpenDeal={(id) => void openDeal(id)} />
      <TransactionDialog
        open={!!dealOpen}
        onOpenChange={(o) => {
          if (!o) {
            setDealOpen(null)
            void qc.invalidateQueries({ queryKey: CF_KEYS.sources })
            if (returnDrill) { setDrill(returnDrill); setReturnDrill(null) }
          }
        }}
        editing={dealOpen}
      />
    </div>
  )
}
