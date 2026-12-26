// Repair 62 — /cashflow "תזרים" (admin only; never on /m). Header (latest bank balance, "עדכן יתרת בנק", toggles,
// settings) · tab "תחזית" (chart + the 12-month table, every cell a drill-down) · tab "הוצאות קבועות".
// Every number comes from buildCashflow() (src/lib/cashflow.ts) over the queries in cashflowData.ts.
// Repair 63: default view = 4 quarters (hero card + chart first; table and "איפה אפשר לחסוך" collapsed), "פירוט חודשי" =
// the Repair 62 view; "הצג יעד" = required-revenue target (hero, green series + rows); "הצג תרחיש חיסכון" = the what-if
// scenario (cashflowPlan.ts). URL: view=month · goal=0 · scn=1 · target=YYYY-MM (defaults omitted).
// Repair 64 (Oren 2026-12-10): ONE decision, one result, details folded. The top of the page = three blocks
// (CashflowPlanBlocks: "איפה אני עומד היום" · "התוכנית שלי" · "החודשים הקרובים") on usePlanBasis() — the very plan the
// dashboard's "יעד החודש" shows. The decision (recover_months) is stored server-side; the URL / quarter-chip target and
// the view / goal switches are gone (Repair 63's hero + quarter table were replaced by Blocks 2 + 3). Everything else of
// Repair 62/63 — the 12-month chart + table with the plan rows, the category breakdown, the toggles, the scenario, the
// insights, settings, "ללא מועד" — lives unchanged in the collapsed "כלים מתקדמים". URL keeps tab= and scn=.
// Repair 86: "בדוק מה חדש בפייפרלס" (PaperlessCheckButton) in the header, on all four tabs — one read-only Paperless call per click.
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ChevronDown, ChevronLeft, RefreshCw, SlidersHorizontal, Wallet } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import DrillDownDialog, { type DrillColumn, type DrillItem, type DrillSpec } from '@/components/DrillDownDialog'
import TransactionDialog from '@/components/TransactionDialog'
import CashflowTable, { type CellRef } from '@/components/cashflow/CashflowTable'
import CashflowChart from '@/components/cashflow/CashflowChart'
import ExpensesTab from '@/components/cashflow/ExpensesTab'
import { BankBalanceDialog, CashflowSettingsPopover } from '@/components/cashflow/CashflowDialogs'
import { MonthsBlock, NowBlock, PlanBlock, type PlanCellKind, type PlanCellRef } from '@/components/cashflow/CashflowPlanBlocks'
import CashflowInsights from '@/components/cashflow/CashflowInsights'
import { ScenarioBar } from '@/components/cashflow/ScenarioControls'
import { jerusalemYearMonth } from '@/lib/finance'
import { supabase } from '@/lib/supabase'
import type { Transaction } from '@/lib/types'
import {
  OUT_CATEGORY_LABEL, DEFAULT_SETTINGS, addMonths, bonusInputs, buildCashflow, cfMonthLabel, fmtAg, type CfInput, type CfLine, type CfMonth,
} from '@/lib/cashflow'
import {
  CF_KEYS, cfErrorText, saveRecoverMonths, saveScenarioItem, updateSettings, useBonusEvents, useBonusProfiles, useCfBalances, useCfExpenses, useCfScenario,
  useCfSettings, useCfSources, useFinanceMovements, usePlanBasis,
} from '@/lib/cashflowData'
import { cardLabel, cardSchedules, upcomingSettlements } from '@/lib/financeMoney'
import WhereMoneyWent from '@/components/cashflow/WhereMoneyWent'
import ExpenseReconTab from '@/components/cashflow/ExpenseReconTab'
import PaperlessCheckButton from '@/components/cashflow/PaperlessCheckButton'
import PnlTab from '@/components/cashflow/PnlTab'
import { usePayrollMonths } from '@/lib/pnlData'
import { salaryPayslips } from '@/lib/payroll'
import {
  applyScenario, breakEvenRevenue, currentMonthTarget, historicalAverages, placementAverage, planColumns, planSummary, recoverByMonth,
  requiredRevenuePlan, savingsInsights, type InsightLine,
} from '@/lib/cashflowPlan'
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
// Repair 65: the 'בתהליך גיוס' drill — client, position, remaining value (incl. VAT), advance status
const PIPE_COLS: DrillColumn[] = [
  { key: 'client', label: 'לקוח' },
  { key: 'desc', label: 'משרה' },
  { key: 'amount', label: 'יתרה (כולל מע״מ)' },
  { key: 'text', label: 'מצב המקדמה' },
]
const toItem = (l: CfLine, sign = 1): DrillItem => ({
  id: l.id, dealId: l.dealId ?? null, clientId: l.clientId ?? null, client: l.label, desc: l.desc ?? null,
  invoice: l.kind === 'expense' || l.kind === 'vat' || l.kind === 'advance' || l.kind === 'bonus' || l.kind === 'target' ? null : l.invoice ?? null,
  date: l.date, text: l.flag ?? null, amount: l.amount * sign, plainClient: !l.dealId,
})
// ── Repair 63 drill helpers ──
/** inflow lines before VAT (the "הכנסה נדרשת" drill) */
const toNetItem = (l: CfLine): DrillItem => ({ ...toItem(l), id: `net:${l.id}`, amount: l.net ?? 0 })
const inLines = (m: CfMonth) => [...m.invoiced, ...m.overdue, ...m.planned, ...(m.target ?? [])]
/** outflow difference base − scenario, per item row (a positive amount = saved) */
function savingItems(base: CfMonth[], scn: CfMonth[], label: (k: string) => string): DrillItem[] {
  const by = new Map<string, number>()
  for (const m of base) for (const l of m.out) by.set(l.itemKey ?? l.id, (by.get(l.itemKey ?? l.id) ?? 0) + l.amount)
  for (const m of scn) for (const l of m.out) by.set(l.itemKey ?? l.id, (by.get(l.itemKey ?? l.id) ?? 0) - l.amount)
  return [...by.entries()].filter(([, v]) => v !== 0).map(([k, v]) => ({ id: `sv:${k}`, dealId: null, clientId: null, client: label(k), amount: v, plainClient: true }))
}
function closingItems(ms: CfMonth[]): DrillItem[] {
  const items: DrillItem[] = [{ id: 'open', dealId: null, clientId: null, client: 'יתרת פתיחה', amount: ms[0].opening, plainClient: true }]
  for (const m of ms) { for (const l of inLines(m)) items.push(toItem(l)); for (const l of m.out) items.push(toItem(l, -1)) }
  return items
}
type DrillRef = CellRef | PlanCellRef | 'unplaced' | 'pipeline'

export default function Cashflow() {
  const qc = useQueryClient()
  const today = jerusalemYearMonth().today
  const [params, setParams] = useSearchParams()
  // Repair 69: + 'recon' = "התאמת הוצאות"
  // Repair 78: + 'pnl' = "רווח והפסד"
  const tab = params.get('tab') === 'expenses' ? 'expenses' : params.get('tab') === 'recon' ? 'recon' : params.get('tab') === 'pnl' ? 'pnl' : 'forecast'
  const setTab = (t: 'forecast' | 'expenses' | 'recon' | 'pnl') => setParams((p) => { const n = new URLSearchParams(p); if (t === 'forecast') n.delete('tab'); else n.set('tab', t); n.delete('show'); return n }, { replace: true })
  const [reconVisit, setReconVisit] = useState(0) // Repair 86: a click in the result dialog = a fresh visit of the recon tab (no leftover filters)
  // Repair 63: the scenario switch in the URL (Repair 64: view / goal / target params removed — the target is recover_months)
  const setParam = (k: string, v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v == null) n.delete(k); else n.set(k, v); return n }, { replace: true })
  const showScn = params.get('scn') === '1'
  const ym0 = today.slice(0, 7)
  // ── Repair 64: the plan basis (shared with the dashboard) + the persisted decision ──
  const basis = usePlanBasis()
  const N = basis.recoverMonths
  const H = basis.horizon
  const target = recoverByMonth(today, N)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [insightBusy, setInsightBusy] = useState<string | null>(null)
  const [insightErr, setInsightErr] = useState<string | null>(null)

  const settingsQ = useCfSettings()
  const expensesQ = useCfExpenses()
  const balancesQ = useCfBalances()
  const sourcesQ = useCfSources()
  const profilesQ = useBonusProfiles()
  const bonusEventsQ = useBonusEvents()
  const scenarioQ = useCfScenario()
  const movementsQ = useFinanceMovements() // Repair 68 (same query as the plan basis)
  const payrollQ = usePayrollMonths() // Repair 80 (same query as the plan basis)
  const queries = [settingsQ, expensesQ, balancesQ, sourcesQ, profilesQ, bonusEventsQ, scenarioQ, movementsQ]
  const loading = queries.some((q) => q.isLoading) || payrollQ.isLoading
  const error = queries.find((q) => q.error)?.error

  const [includePrivate, setIncludePrivate] = useState(true)
  const [override, setOverride] = useState<{ overdue?: boolean; planned?: boolean }>({})
  const [toggleErr, setToggleErr] = useState<string | null>(null)
  const settings = settingsQ.data ?? null
  const includeOverdue = override.overdue ?? settings?.include_overdue_in_current_month ?? true
  const includePlanned = override.planned ?? settings?.include_planned_not_invoiced ?? true

  const [balanceOpen, setBalanceOpen] = useState(false)
  const [drill, setDrill] = useState<DrillRef | null>(null)
  const [returnDrill, setReturnDrill] = useState<DrillRef | null>(null)
  const [dealOpen, setDealOpen] = useState<Transaction | null>(null)
  const [dealErr, setDealErr] = useState<string | null>(null)

  // Repair 68: the card rules + imported settlements (one computation, shared with the engine input below)
  const cardsIn = useMemo(() => (movementsQ.data ? { schedules: cardSchedules(movementsQ.data, today), settlements: upcomingSettlements(movementsQ.data, today) } : null), [movementsQ.data, today])
  // the engine input of the advanced tools (follows the toggles). Bonuses as far as the plan basis computes them; the
  // 12-month result is unchanged — a bonus paid after the horizon is never placed (parity checks, Repair 63 + 64)
  const engineInput: CfInput | null = useMemo(() => {
    if (!sourcesQ.data || !expensesQ.data || !balancesQ.data || !movementsQ.data) return null
    const profiles = (profilesQ.data ?? []).filter((p) => p.status !== 'inactive')
    const bonuses = bonusInputs(profiles, bonusEventsQ.data ?? [], ym0, addMonths(ym0, -24), addMonths(ym0, 30))
    return {
      today, settings: settings ?? DEFAULT_SETTINGS, expenses: expensesQ.data, balances: balancesQ.data,
      events: sourcesQ.data.events, deals: sourcesQ.data.deals, clients: sourcesQ.data.clients, bonuses,
      includePrivate, includeOverdue, includePlanned,
      serviceNames: Object.fromEntries(sourcesQ.data.serviceTypes.map((t) => [t.id, t.name])), // Repair 65
      hours: sourcesQ.data.hours, // Repair 66: unbilled hours → inflow of the next month (same input as usePlanBasis)
      cards: cardsIn ?? undefined, // Repair 68: card-paid expenses leave the bank on the card's settlement date (same as usePlanBasis)
      payslips: salaryPayslips(expensesQ.data, payrollQ.data ?? []), // Repair 80 (same as usePlanBasis)
    }
  }, [today, ym0, settings, expensesQ.data, balancesQ.data, sourcesQ.data, profilesQ.data, bonusEventsQ.data, includePrivate, includeOverdue, includePlanned, movementsQ.data, cardsIn, payrollQ.data])
  // Repair 62: the 12-month forecast (the monthly view)
  const result = useMemo(() => (engineInput ? buildCashflow(engineInput) : null), [engineInput])

  // ── Repair 63 tools (advanced), on the toggled input; target month = the persisted decision ──
  const resultH = useMemo(() => (engineInput ? buildCashflow({ ...engineInput, horizon: H }) : null), [engineInput, H])
  const plan = useMemo(() => (engineInput ? requiredRevenuePlan({ ...engineInput, horizon: H }, { recoverByMonth: target }) : null), [engineInput, H, target])
  const scnItems = useMemo(() => scenarioQ.data ?? [], [scenarioQ.data])
  const scnInput = useMemo(() => (engineInput && showScn ? { ...engineInput, expenses: applyScenario(engineInput.expenses, scnItems), horizon: H } : null), [engineInput, showScn, scnItems, H])
  const resultScn = useMemo(() => (scnInput ? buildCashflow(scnInput) : null), [scnInput])
  const planScn = useMemo(() => (scnInput ? requiredRevenuePlan(scnInput, { recoverByMonth: target }) : null), [scnInput, target])
  const hist = useMemo(() => (sourcesQ.data ? historicalAverages(sourcesQ.data.events, today) : null), [sourcesQ.data, today])
  const placement = useMemo(() => {
    if (!sourcesQ.data) return null
    const names = new Map(sourcesQ.data.serviceTypes.map((s) => [s.id, s.name]))
    return placementAverage(sourcesQ.data.deals, (d) => (d.service_type_id ? names.get(d.service_type_id) : null) ?? d.service_type, today)
  }, [sourcesQ.data, today])
  const breakEven = useMemo(() => (expensesQ.data ? breakEvenRevenue(expensesQ.data, settings ?? DEFAULT_SETTINGS, includePrivate) : null), [expensesQ.data, settings, includePrivate])
  const planByMonth = useMemo(() => (plan ? new Map(plan.months.map((m) => [m.key, m])) : null), [plan])
  const savingByMonth = useMemo(() => {
    if (!resultH || !resultScn) return null
    return new Map(resultH.months.map((m, i) => [m.key, m.outflow - resultScn.months[i].outflow]))
  }, [resultH, resultScn])
  const chartTarget = useMemo(() => (plan ? new Map(plan.months.slice(0, 12).map((m) => [m.key, m.closingWithTarget])) : null), [plan])
  const chartScn = useMemo(() => (resultScn ? new Map(resultScn.months.slice(0, 12).map((m) => [m.key, m.closing])) : null), [resultScn])

  // ── Repair 64: Blocks 1–3 on the plan basis ──
  const vatBp = (settings ?? DEFAULT_SETTINGS).vat_rate_bp
  const columns = useMemo(() => (basis.base && basis.plan && basis.target ? planColumns(basis.base, basis.plan, basis.target) : []), [basis.base, basis.plan, basis.target])
  const summary = useMemo(() => (basis.plan && basis.target && hist && placement ? planSummary(basis.plan, basis.target, hist, placement, vatBp) : null), [basis.plan, basis.target, hist, placement, vatBp])
  const summaryScn = useMemo(() => {
    if (!planScn || !scnInput || !hist || !placement) return null
    return planSummary(planScn, currentMonthTarget(scnInput, planScn, N), hist, placement, vatBp)
  }, [planScn, scnInput, hist, placement, vatBp, N])
  const placementBasis = placement?.count
    ? `לפי ממוצע עסקת גיוס ${fmtAg(placement.avg)} לפני מע״מ (${placement.count} עסקאות שנסגרו ${placement.from.slice(5)}/${placement.from.slice(0, 4)}–${placement.to.slice(5)}/${placement.to.slice(0, 4)}), מעוגל למעלה`
    : 'אין עסקאות גיוס ב-12 החודשים האחרונים'
  const onSaveRecover = async (n: number) => {
    if (!settings) throw new Error('הגדרות התזרים לא נטענו')
    try { await saveRecoverMonths(settings.id, n) } catch (e) { throw new Error(cfErrorText(e)) }
    await qc.invalidateQueries({ queryKey: CF_KEYS.settings })
  }
  const insights = useMemo(() => {
    if (!result || !expensesQ.data || !sourcesQ.data || !hist) return []
    return savingsInsights({ expenses: expensesQ.data, result, events: sourcesQ.data.events, settings: settings ?? DEFAULT_SETTINGS, includePrivate, today, hist })
  }, [result, expensesQ.data, sourcesQ.data, hist, settings, includePrivate, today])
  const inScenario = useMemo(() => new Set(scnItems.map((i) => i.expense_id)), [scnItems])
  const addToScenario = async (l: InsightLine) => {
    if (!l.expenseId) return
    setInsightBusy(l.id); setInsightErr(null)
    try {
      await saveScenarioItem(l.expenseId, l.scenarioAmount != null ? 'amount' : 'pause', `${addMonths(ym0, 1)}-01`, l.scenarioAmount ?? null)
      await qc.invalidateQueries({ queryKey: CF_KEYS.scenario })
      setParam('scn', '1')
    } catch (e) { setInsightErr(cfErrorText(e)) } finally { setInsightBusy(null) }
  }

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
    // ── Repair 63: target / scenario cells and the quarter table ──
    const itemLabel = (k: string) => [...(resultH?.items ?? []), ...(resultScn?.items ?? [])].find((i) => i.itemKey === k)?.label ?? k
    // ── Repair 64: Blocks 1 + 3 (the plan basis) ──
    if (typeof drill !== 'string' && drill.row === 'plan') {
      const B = basis.base, P = basis.plan, T0 = basis.target
      const c = columns[drill.col]
      if (!B || !P || !T0 || !c) return null
      const keys = new Set(c.months)
      const bm = B.months.filter((m) => keys.has(m.key)), pm = P.result.months.filter((m) => keys.has(m.key))
      const id = JSON.stringify(drill)
      const when = c.label
      const already = c.current ? T0.collected.map((l) => toItem(l)) : []
      switch (drill.kind) {
        case 'opening': {
          if (!c.current) return { id, title: `יתרת פתיחה — ${when}`, columns: COLS, items: [{ id: 'o', dealId: null, clientId: null, client: `יתרת סגירה ${cfMonthLabel(addMonths(c.months[0], -1))}`, amount: bm[0].opening, plainClient: true }] }
          const b = B.balance
          const items: DrillItem[] = b ? [{ id: 'bal', dealId: null, clientId: null, client: 'יתרת בנק', desc: b.note, date: b.as_of, amount: Number(b.amount_agorot), plainClient: true }] : []
          for (const l of B.carried) items.push(toItem(l))
          return { id, title: `יתרה בבנק היום (${dmy(today)})`, subtitle: b ? `יתרת הבנק מ-${dmy(b.as_of)} ועוד/פחות התנועות מאז ועד היום (כולל)` : 'לא הוזנה יתרת בנק — התחזית מתחילה מ-₪0', columns: COLS, items }
        }
        case 'inflow': return { id, title: `נכנס/צפוי להיכנס — ${when}`, subtitle: c.current ? 'כולל מע״מ · כולל מה שכבר נכנס החודש' : 'כולל מע״מ', columns: COLS, items: [...already, ...bm.flatMap((m) => inLines(m).map((l) => toItem(l)))] }
        case 'inflowRest': return { id, title: `ייכנס עוד החודש — ${when}`, subtitle: 'חשבונות שהופקו, באיחור וצפוי · כולל מע״מ', columns: COLS, items: bm.flatMap((m) => inLines(m).map((l) => toItem(l))) }
        case 'outflow': {
          // Repair 68: both parts listed — straight from the bank, then the card charges (card lines say which card)
          const outs = bm.flatMap((m) => m.out)
          const bankPart = outs.filter((l) => !l.card), cardPart = outs.filter((l) => l.card)
          const sub = cardPart.length ? `מהבנק ישירות ${fmtAg(bankPart.reduce((t, l) => t + l.amount, 0))} · חיובי אשראי ${fmtAg(cardPart.reduce((t, l) => t + l.amount, 0))}` : null
          return { id, title: `יוצא — ${when}`, subtitle: [c.current ? 'מהיום ועד סוף החודש' : null, sub].filter(Boolean).join(' · ') || undefined, columns: COLS, items: [...bankPart, ...cardPart].map((l) => toItem(l)) }
        }
        case 'outflowBank': return { id, title: `ייצא מהבנק ישירות — ${when}`, subtitle: 'הוראות קבע, העברות, מסים ושכר · מהיום ועד סוף החודש', columns: COLS, items: bm.flatMap((m) => m.out.filter((l) => !l.card)).map((l) => toItem(l)) }
        case 'outflowCard': return { id, title: `חיובי אשראי — ${when}`, subtitle: 'חיובי כרטיס שנקלטו (סכום בפועל) והוצאות בכרטיס שיירדו במועד החיוב של הכרטיס', columns: COLS, items: bm.flatMap((m) => m.out.filter((l) => l.card)).map((l) => toItem(l)) }
        case 'target': return { id, title: `יעד הכנסה לפי התוכנית — ${when}`, subtitle: `הצפי הקיים + הכנסה חדשה נדרשת · כולל מע״מ${c.current ? ' · כולל מה שכבר נכנס החודש' : ''} · לא כולל בונוס על הכנסה חדשה`, columns: COLS, items: [...already, ...pm.flatMap((m) => inLines(m).map((l) => toItem(l)))] }
        case 'closing': return { id, title: `יתרת סגירה לפי הצפי — ${when}`, subtitle: 'יתרה היום/פתיחה + כניסות − יציאות', columns: COLS, items: closingItems(bm), totalLabel: 'יתרת סגירה' }
        case 'closingPlan': return { id, title: `יתרת סגירה אם עומדים ביעד — ${when}`, subtitle: 'כולל ההכנסה החדשה, המע״מ והמקדמות שלה', columns: COLS, items: closingItems(pm), totalLabel: 'יתרת סגירה אם עומדים ביעד' }
      }
    }
    if (typeof drill !== 'string' && (drill.row === 'required' || drill.row === 'gap' || drill.row === 'targetClosing' || drill.row === 'saving')) {
      const when = cfMonthLabel(drill.month)
      const id = JSON.stringify(drill)
      const pm = plan?.result.months.find((m) => m.key === drill.month)
      if (drill.row === 'saving') {
        const b = resultH?.months.find((m) => m.key === drill.month), sc = resultScn?.months.find((m) => m.key === drill.month)
        return b && sc ? { id, title: `חיסכון חודשי בתרחיש — ${when}`, subtitle: 'יציאות בלי התרחיש − יציאות בתרחיש', columns: COLS, items: savingItems([b], [sc], itemLabel) } : null
      }
      if (!pm) return null
      if (drill.row === 'required') return { id, title: `הכנסה נדרשת (לפני מע״מ) — ${when}`, subtitle: 'הצפי הקיים + הכנסה חדשה נדרשת · לא כולל בונוס על הכנסה חדשה', columns: COLS, items: inLines(pm).map(toNetItem) }
      if (drill.row === 'gap') return { id, title: `פער מול הצפי — ${when}`, subtitle: 'הכנסה חדשה נדרשת מעבר לצפי, לפני מע״מ', columns: COLS, items: (pm.target ?? []).map(toNetItem) }
      return { id, title: `יתרת סגירה עם היעד — ${when}`, subtitle: 'פתיחה + כניסות (כולל ההכנסה הנדרשת ומע״מ) − יציאות (כולל המע״מ והמקדמות שלה)', columns: COLS, items: closingItems([pm]), totalLabel: 'יתרת סגירה עם היעד' }
    }
    // Repair 65: 'בתהליך גיוס' — open-recruitment remainders (plan basis), never summed into anything else
    if (drill === 'pipeline') {
      return {
        id: 'pipeline', title: 'בתהליך גיוס — ייכנס רק באיוש', subtitle: 'יתרת עסקאות גיוס שהמשרה בהן טרם אוישה · כולל מע״מ · לא נכלל בצפי, ביעד ובסכומים',
        columns: PIPE_COLS, totalLabel: 'סה״כ על העץ',
        items: (basis.base?.pipeline ?? []).map((l) => ({ ...toItem(l), date: null, invoice: null })),
      }
    }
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
      case 'category': return { id, title: `${OUT_CATEGORY_LABEL[drill.category]} — ${when}`, columns: COLS, items: m.out.filter((l) => l.category === drill.category).map((l) => toItem(l)) }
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
    return null
  }, [drill, result, resultH, resultScn, plan, today, includeOverdue, basis.base, basis.plan, basis.target, columns])

  const negatives = result?.months.filter((m) => m.negative) ?? []
  const unplacedTotal = result?.unplaced.reduce((s, l) => s + l.amount, 0) ?? 0
  const overdueOff = !includeOverdue && (result?.overdueAll.length ?? 0) > 0
  const B0 = basis.base?.months[0] ?? null
  const basisUnplaced = basis.base?.unplaced ?? []
  const basisPipeline = basis.base?.pipeline ?? [] // Repair 65
  const openCell = (k: PlanCellKind) => setDrill({ row: 'plan', kind: k, col: 0 })
  // Repair 68: "ייצא עוד החודש" = straight from the bank + card charges (per card + charge date)
  const outSplit = useMemo(() => {
    if (!B0) return null
    const cardLines = B0.out.filter((l) => l.card)
    if (!cardLines.length) return null
    const byCard = new Map<string, { label: string; date: string; amount: number }>()
    for (const l of cardLines) {
      const label = cardsIn?.schedules.find((x) => x.card === l.card)?.label ?? cardLabel(l.card ?? '')
      const k = `${l.card}|${l.date}`
      const g = byCard.get(k) ?? { label, date: l.date, amount: 0 }
      g.amount += l.amount
      byCard.set(k, g)
    }
    return { bank: B0.out.filter((l) => !l.card).reduce((t, l) => t + l.amount, 0), card: cardLines.reduce((t, l) => t + l.amount, 0), cards: [...byCard.values()].sort((a, b) => a.date.localeCompare(b.date)) }
  }, [B0, cardsIn])

  // the Repair 62 notices that are not the "ללא מועד" line (that one moved into Block 1) — inside "כלים מתקדמים"
  const noticesEl = result && (negatives.length > 0 || overdueOff) && (
    <div className="space-y-1.5" data-testid="cf-notices">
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
    </div>
  )

  const pageLoading = loading || basis.loading
  const pageError = error ?? basis.error
  return (
    <div className="min-w-0 space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold"><Wallet className="size-6 text-purple-600" /> תזרים</h1>
        <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1 rounded-lg border p-0.5" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'forecast'} onClick={() => setTab('forecast')} data-testid="cf-tab-forecast"
            className={cn('rounded-md px-3 py-1 text-sm cursor-pointer', tab === 'forecast' ? 'bg-purple-600 text-white' : 'hover:bg-muted')}>תחזית 12 חודשים</button>
          <button type="button" role="tab" aria-selected={tab === 'expenses'} onClick={() => setTab('expenses')} data-testid="cf-tab-expenses"
            className={cn('rounded-md px-3 py-1 text-sm cursor-pointer', tab === 'expenses' ? 'bg-purple-600 text-white' : 'hover:bg-muted')}>הוצאות קבועות</button>
          <button type="button" role="tab" aria-selected={tab === 'recon'} onClick={() => setTab('recon')} data-testid="cf-tab-recon"
            className={cn('rounded-md px-3 py-1 text-sm cursor-pointer', tab === 'recon' ? 'bg-purple-600 text-white' : 'hover:bg-muted')}>התאמת הוצאות</button>
          <button type="button" role="tab" aria-selected={tab === 'pnl'} onClick={() => setTab('pnl')} data-testid="cf-tab-pnl"
            className={cn('rounded-md px-3 py-1 text-sm cursor-pointer', tab === 'pnl' ? 'bg-purple-600 text-white' : 'hover:bg-muted')}>רווח והפסד</button>
        </div>
        <PaperlessCheckButton onOpenRecon={(t) => { setReconVisit((v) => v + 1); setParams((p) => { const n = new URLSearchParams(p); for (const k of ['row', 'doc', 'show']) n.delete(k); for (const [k, v] of Object.entries({ tab: 'recon', ...t })) n.set(k, v); return n }) }} />
        </div>
      </div>

      {/* Repair 69: the recon tab has its own data, loading and error states — it never waits for the forecast */}
      {tab === 'recon' && <ExpenseReconTab key={reconVisit} today={today} vatBp={vatBp} />}
      {/* Repair 78: the P&L tab — own data, loading and error states */}
      {tab === 'pnl' && <PnlTab today={today} vatBp={vatBp} />}

      {tab !== 'recon' && tab !== 'pnl' && pageLoading && <Card><CardContent className="py-12 text-center text-muted-foreground" data-testid="cf-loading">טוען תזרים…</CardContent></Card>}
      {tab !== 'recon' && tab !== 'pnl' && !pageLoading && pageError && (
        <Card><CardContent className="space-y-3 py-10 text-center" data-testid="cf-error">
          <p className="text-destructive">לא ניתן לטעון את נתוני התזרים: {cfErrorText(pageError)}</p>
          <Button variant="outline" onClick={refreshAll}><RefreshCw className="size-4" /> נסה שוב</Button>
        </CardContent></Card>
      )}

      {!pageLoading && !pageError && result && (
        <>
          {tab === 'forecast' && (
            <>
              {/* ── Block 1: איפה אני עומד היום ── */}
              {basis.base && B0 && (
                <NowBlock
                  balanceToday={basis.base.noBalance ? null : B0.opening}
                  balanceAsOf={basis.base.balance?.as_of ?? null}
                  carried={basis.base.carried.length > 0}
                  inRest={B0.inflow} outRest={B0.outflow} endOfMonth={B0.closing}
                  unplaced={{ count: basisUnplaced.length, total: basisUnplaced.reduce((s, l) => s + l.amount, 0) }}
                  onBalance={() => setBalanceOpen(true)} onCell={openCell} onUnplaced={() => setDrill('unplaced')}
                  inRestIncludesOverdue={settings?.include_overdue_in_current_month ?? true}
                  pipeline={{ count: basisPipeline.length, total: basisPipeline.reduce((s, l) => s + l.amount, 0) }} onPipeline={() => setDrill('pipeline')}
                  creditLimit={settings?.credit_limit_agorot ?? null}
                  outSplit={outSplit}
                />
              )}
              {/* ── Repair 68: לאן הלך הכסף החודש (imported bank + card movements; a view, no budgets) ── */}
              <WhereMoneyWent today={today} schedules={cardsIn?.schedules ?? []} vatBp={vatBp} advanceBp={(settings ?? DEFAULT_SETTINGS).advance_tax_rate_bp} />
              {/* ── Block 2: התוכנית שלי ── */}
              {basis.plan && summary && B0 && (
                <PlanBlock months={N} recoverBy={basis.plan.recoverBy} setAt={settings?.recover_months_set_at ?? null} canSave={!!settings}
                  onSave={onSaveRecover} summary={summary} positiveNow={B0.opening >= 0} placementBasis={placementBasis} />
              )}
              {/* ── Block 3: החודשים הקרובים ── */}
              {columns.length > 0 && <MonthsBlock columns={columns} onCell={setDrill} />}
              {dealErr && <p className="text-sm text-destructive" role="alert">{dealErr}</p>}

              {/* ── כלים מתקדמים (collapsed): every Repair 62/63 capability, unchanged in function ── */}
              <Card className="min-w-0" data-testid="cf-advanced">
                <CardContent className="py-3">
                  <button type="button" onClick={() => setAdvancedOpen((o) => !o)} aria-expanded={advancedOpen} data-testid="cf-advanced-toggle"
                    className="flex w-full items-center gap-2 text-right font-semibold cursor-pointer">
                    {advancedOpen ? <ChevronDown className="size-4" /> : <ChevronLeft className="size-4" />}
                    <SlidersHorizontal className="size-4 text-muted-foreground" /> כלים מתקדמים
                    <span className="text-xs font-normal text-muted-foreground">טבלת 12 חודשים, פירוט לפי קטגוריה, מתגים, תרחיש חיסכון, תובנות, הגדרות</span>
                  </button>
                  {advancedOpen && (
                    <div className="mt-4 space-y-4" data-testid="cf-advanced-body">
                      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-md border p-3" data-testid="cf-toggles">
                        <div className="flex flex-wrap items-center gap-4 text-sm">
                          <label className="inline-flex items-center gap-2"><Switch checked={includePrivate} onCheckedChange={setIncludePrivate} data-testid="cf-toggle-private" /> כולל פרטי</label>
                          <label className="inline-flex items-center gap-2"><Switch checked={includeOverdue} onCheckedChange={(v) => void setToggle('overdue', v)} data-testid="cf-toggle-overdue" /> כולל באיחור</label>
                          <label className="inline-flex items-center gap-2"><Switch checked={includePlanned} onCheckedChange={(v) => void setToggle('planned', v)} data-testid="cf-toggle-planned" /> כולל צפי (טרם הופק)</label>
                          <label className="inline-flex items-center gap-2" title={scnItems.length ? undefined : 'הוסיפו פריטים בלשונית "הוצאות קבועות" (עמודת תרחיש) או מ"איפה אפשר לחסוך"'}>
                            <Switch checked={showScn} disabled={!showScn && scnItems.length === 0} onCheckedChange={(v) => setParam('scn', v ? '1' : null)} data-testid="cf-toggle-scenario" /> הצג תרחיש חיסכון
                            {scnItems.length > 0 && <span className="text-xs text-muted-foreground">({scnItems.length})</span>}
                          </label>
                        </div>
                        {settings && <div className="mr-auto"><CashflowSettingsPopover settings={settings} onSaved={() => void qc.invalidateQueries({ queryKey: CF_KEYS.settings })} /></div>}
                        <p className="w-full text-xs text-muted-foreground">"כולל באיחור" ו"כולל צפי" נשמרים ומשפיעים גם על התוכנית למעלה ועל יעד החודש בדשבורד. "כולל פרטי" משפיע רק על הכלים כאן — התוכנית כוללת תמיד הוצאות פרטיות.</p>
                        {toggleErr && <p className="w-full text-xs text-destructive" role="alert">{toggleErr}</p>}
                      </div>
                      {noticesEl}
                      {hist && breakEven && (
                        <div className="grid gap-2 rounded-md border bg-muted/30 p-3 text-sm md:grid-cols-2" data-testid="cf-background">
                          <p data-testid="cf-break-even" data-agorot={breakEven.revenue}>
                            נקודת איזון: <span dir="ltr" className="font-semibold tabular-nums">{fmtAg(breakEven.revenue)}</span> לפני מע״מ בחודש
                            <span className="mr-1 cursor-help text-muted-foreground" title={`(הוצאות קבועות ${fmtAg(breakEven.fixed)} − מע״מ תשומות ${fmtAg(breakEven.inputVat)}) ÷ ${(breakEven.factorBp / 10000).toFixed(2)} · שווה ערך חודשי, ללא בונוסים והוצאות חד-פעמיות${includePrivate ? ' · כולל פרטי' : ''}`} data-testid="cf-break-even-tip">ⓘ</span>
                          </p>
                          <p data-testid="cf-averages">ממוצע 6 חודשים אחרונים: <span dir="ltr" className="font-semibold tabular-nums">{fmtAg(hist.avg6)}</span> · 12 חודשים: <span dir="ltr" className="font-semibold tabular-nums">{fmtAg(hist.avg12)}</span> (לפני מע״מ)</p>
                          {placement && <p data-testid="cf-placement-avg">ממוצע עסקת גיוס: <span dir="ltr" className="font-semibold tabular-nums">{fmtAg(placement.avg)}</span> לפני מע״מ ({placement.count} עסקאות)</p>}
                          {plan && <p data-testid="cf-per-month" data-agorot={plan.avgRequiredToTarget}>הכנסה נדרשת בממוצע עד סוף {cfMonthLabel(target)}: <span dir="ltr" className="font-semibold tabular-nums text-green-700">{fmtAg(plan.avgRequiredToTarget)}</span> לפני מע״מ בחודש</p>}
                          {summaryScn && <p className="md:col-span-2" data-testid="cf-scenario-target">חיסכון בתרחיש מקטין את היעד הממוצע ל-<span dir="ltr" className="font-semibold tabular-nums">{fmtAg(summaryScn.perMonthGross)}</span> בחודש (כולל מע״מ)</p>}
                        </div>
                      )}
                      <div>
                        <p className="mb-1 text-sm font-semibold">יתרה, כניסות ויציאות — 12 חודשים</p>
                        <CashflowChart months={result.months} target={chartTarget} scenario={chartScn} />
                        <p className="mt-1 text-xs text-muted-foreground">הקו הירוק: היתרה אם ההכנסות יעמדו בתוכנית ({N} חודשים) · לא כולל בונוס על הכנסה חדשה</p>
                      </div>
                      <div className="min-w-0">
                        <CashflowTable result={result} includePrivate={includePrivate} includeOverdue={includeOverdue} onCell={setDrill}
                          plan={planByMonth} saving={savingByMonth} />
                        <p className="mt-2 text-xs text-muted-foreground">
                          כל הסכומים כוללים מע״מ כפי שהם יוצאים ונכנסים מהחשבון, חוץ מ"הכנסה נדרשת" ו"פער מול הצפי" (לפני מע״מ). מע״מ ומקדמות (11% מהמחזור לפני מע״מ) של חודש משולמים ב-{settings?.tax_payment_day ?? 15} לחודש שאחריו; בונוס של חודש משולם עם המשכורת של החודש שאחריו. לחיצה על כל סכום פותחת את הפירוט.
                        </p>
                      </div>
                      {unplacedTotal > 0 && (
                        <button type="button" onClick={() => setDrill('unplaced')} data-testid="cf-advanced-unplaced"
                          className="block w-full rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-right text-sm text-amber-800 hover:bg-amber-100 cursor-pointer">
                          ללא מועד: {fmtAg(unplacedTotal)} (כולל מע״מ) — לא נכלל בתזרים · {result.unplaced.length} פריטים · לפירוט
                        </button>
                      )}
                      {basisPipeline.length > 0 && (
                        <button type="button" onClick={() => setDrill('pipeline')} data-testid="cf-advanced-pipeline"
                          className="block w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-right text-sm text-slate-700 hover:bg-slate-100 cursor-pointer">
                          בתהליך גיוס — ייכנס רק באיוש: {fmtAg(basisPipeline.reduce((s, l) => s + l.amount, 0))} (כולל מע״מ) · {basisPipeline.length} משרות — לא נכלל בתזרים · לפירוט
                        </button>
                      )}
                      {showScn && <ScenarioBar items={scnItems} expenses={expensesQ.data ?? []} onChanged={() => { void qc.invalidateQueries({ queryKey: CF_KEYS.scenario }); void qc.invalidateQueries({ queryKey: CF_KEYS.expenses }) }} />}
                      <CashflowInsights groups={insights} inScenario={inScenario} onAdd={(l) => void addToScenario(l)} busy={insightBusy} error={insightErr}
                        onOpen={(w) => setDrill(w === 'unplaced' ? 'unplaced' : { row: 'overdue', month: ym0 })} />
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          )}

          {tab === 'expenses' && expensesQ.data && (
            <ExpensesTab expenses={expensesQ.data} today={today} payslips={payrollQ.data ?? []} onChanged={() => void qc.invalidateQueries({ queryKey: CF_KEYS.expenses })}
              scenario={scnItems} onScenarioChanged={() => void qc.invalidateQueries({ queryKey: CF_KEYS.scenario })}
              taxResult={basis.base ?? result} taxLoading={basis.loading || loading} settings={settings}
              onSettingsSaved={() => void qc.invalidateQueries({ queryKey: CF_KEYS.settings })} />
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
