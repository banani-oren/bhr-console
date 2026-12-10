// Repair 62 — /cashflow "תזרים" (admin only; never on /m). Header (latest bank balance, "עדכן יתרת בנק", toggles,
// settings) · tab "תחזית" (chart + the 12-month table, every cell a drill-down) · tab "הוצאות קבועות".
// Every number comes from buildCashflow() (src/lib/cashflow.ts) over the queries in cashflowData.ts.
// Repair 63: default view = 4 quarters (hero card + chart first; table and "איפה אפשר לחסוך" collapsed), "פירוט חודשי" =
// the Repair 62 view; "הצג יעד" = required-revenue target (hero, green series + rows); "הצג תרחיש חיסכון" = the what-if
// scenario (cashflowPlan.ts). URL: view=month · goal=0 · scn=1 · target=YYYY-MM (defaults omitted).
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ChevronDown, ChevronLeft, Landmark, RefreshCw, Wallet } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import DrillDownDialog, { type DrillColumn, type DrillItem, type DrillSpec } from '@/components/DrillDownDialog'
import TransactionDialog from '@/components/TransactionDialog'
import CashflowTable, { type CellRef } from '@/components/cashflow/CashflowTable'
import CashflowChart from '@/components/cashflow/CashflowChart'
import ExpensesTab from '@/components/cashflow/ExpensesTab'
import { BankBalanceDialog, CashflowSettingsPopover } from '@/components/cashflow/CashflowDialogs'
import CashflowQuarterTable, { type QuarterCellRef } from '@/components/cashflow/CashflowQuarterTable'
import CashflowHero, { type HeroNumbers } from '@/components/cashflow/CashflowHero'
import CashflowInsights from '@/components/cashflow/CashflowInsights'
import { ScenarioBar } from '@/components/cashflow/ScenarioControls'
import { jerusalemYearMonth } from '@/lib/finance'
import { supabase } from '@/lib/supabase'
import type { Transaction } from '@/lib/types'
import {
  CATEGORY_LABEL, DEFAULT_SETTINGS, addMonths, bonusInputs, buildCashflow, cfMonthLabel, fmtAg, type CfInput, type CfLine, type CfMonth,
} from '@/lib/cashflow'
import {
  CF_KEYS, cfErrorText, saveScenarioItem, updateSettings, useBonusEvents, useBonusProfiles, useCfBalances, useCfExpenses, useCfScenario, useCfSettings, useCfSources,
} from '@/lib/cashflowData'
import {
  applyScenario, breakEvenRevenue, historicalAverages, horizonToQuarter, nextQuarters, placementAverage, quarterEnd, quarterLabel, quarterOf,
  requiredRevenuePlan, savingsInsights, toQuarters, type InsightLine,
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
type QPlan = { required: number; gap: number; targetClosing: number }

export default function Cashflow() {
  const qc = useQueryClient()
  const today = jerusalemYearMonth().today
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'expenses' ? 'expenses' : 'forecast'
  const setTab = (t: 'forecast' | 'expenses') => setParams((p) => { const n = new URLSearchParams(p); if (t === 'forecast') n.delete('tab'); else n.set('tab', t); return n }, { replace: true })
  // Repair 63: view / target / scenario state in the URL
  const setParam = (k: string, v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v == null) n.delete(k); else n.set(k, v); return n }, { replace: true })
  const view: 'quarter' | 'month' = params.get('view') === 'month' ? 'month' : 'quarter'
  const showGoal = params.get('goal') !== '0'
  const showScn = params.get('scn') === '1'
  const ym0 = today.slice(0, 7)
  const qOptions = useMemo(() => nextQuarters(today), [today])
  const H = useMemo(() => horizonToQuarter(today), [today])
  const monthOptions = useMemo(() => Array.from({ length: H }, (_, k) => addMonths(ym0, k)), [H, ym0])
  const defaultTarget = quarterEnd(qOptions[1])
  const targetParam = params.get('target')
  const target = targetParam && monthOptions.includes(targetParam) ? targetParam : defaultTarget
  const [quarterTableOpen, setQuarterTableOpen] = useState(false)
  const [insightBusy, setInsightBusy] = useState<string | null>(null)
  const [insightErr, setInsightErr] = useState<string | null>(null)

  const settingsQ = useCfSettings()
  const expensesQ = useCfExpenses()
  const balancesQ = useCfBalances()
  const sourcesQ = useCfSources()
  const profilesQ = useBonusProfiles()
  const bonusEventsQ = useBonusEvents()
  const scenarioQ = useCfScenario()
  const queries = [settingsQ, expensesQ, balancesQ, sourcesQ, profilesQ, bonusEventsQ, scenarioQ]
  const loading = queries.some((q) => q.isLoading)
  const error = queries.find((q) => q.error)?.error

  const [includePrivate, setIncludePrivate] = useState(true)
  const [override, setOverride] = useState<{ overdue?: boolean; planned?: boolean }>({})
  const [toggleErr, setToggleErr] = useState<string | null>(null)
  const settings = settingsQ.data ?? null
  const includeOverdue = override.overdue ?? settings?.include_overdue_in_current_month ?? true
  const includePlanned = override.planned ?? settings?.include_planned_not_invoiced ?? true

  const [balanceOpen, setBalanceOpen] = useState(false)
  const [drill, setDrill] = useState<CellRef | QuarterCellRef | 'unplaced' | null>(null)
  const [returnDrill, setReturnDrill] = useState<CellRef | QuarterCellRef | 'unplaced' | null>(null)
  const [dealOpen, setDealOpen] = useState<Transaction | null>(null)
  const [dealErr, setDealErr] = useState<string | null>(null)

  // the engine input (Repair 63: bonuses computed far enough for the quarter horizon; the 12-month result is unchanged —
  // a bonus paid after the horizon is never placed, proven by the parity checks)
  const engineInput: CfInput | null = useMemo(() => {
    if (!sourcesQ.data || !expensesQ.data || !balancesQ.data) return null
    const profiles = (profilesQ.data ?? []).filter((p) => p.status !== 'inactive')
    const bonuses = bonusInputs(profiles, bonusEventsQ.data ?? [], ym0, addMonths(ym0, -24), addMonths(ym0, Math.max(11, H)))
    return {
      today, settings: settings ?? DEFAULT_SETTINGS, expenses: expensesQ.data, balances: balancesQ.data,
      events: sourcesQ.data.events, deals: sourcesQ.data.deals, clients: sourcesQ.data.clients, bonuses,
      includePrivate, includeOverdue, includePlanned,
    }
  }, [today, ym0, H, settings, expensesQ.data, balancesQ.data, sourcesQ.data, profilesQ.data, bonusEventsQ.data, includePrivate, includeOverdue, includePlanned])
  // Repair 62: the 12-month forecast (the monthly view)
  const result = useMemo(() => (engineInput ? buildCashflow(engineInput) : null), [engineInput])

  // ── Repair 63 ──
  const resultH = useMemo(() => (engineInput ? buildCashflow({ ...engineInput, horizon: H }) : null), [engineInput, H])
  const plan = useMemo(() => (engineInput && showGoal ? requiredRevenuePlan({ ...engineInput, horizon: H }, { recoverByMonth: target }) : null), [engineInput, showGoal, H, target])
  const scnItems = useMemo(() => scenarioQ.data ?? [], [scenarioQ.data])
  const scnInput = useMemo(() => (engineInput && showScn ? { ...engineInput, expenses: applyScenario(engineInput.expenses, scnItems), horizon: H } : null), [engineInput, showScn, scnItems, H])
  const resultScn = useMemo(() => (scnInput ? buildCashflow(scnInput) : null), [scnInput])
  const planScn = useMemo(() => (scnInput && showGoal ? requiredRevenuePlan(scnInput, { recoverByMonth: target }) : null), [scnInput, showGoal, target])
  const hist = useMemo(() => (sourcesQ.data ? historicalAverages(sourcesQ.data.events, today) : null), [sourcesQ.data, today])
  const placement = useMemo(() => {
    if (!sourcesQ.data) return null
    const names = new Map(sourcesQ.data.serviceTypes.map((s) => [s.id, s.name]))
    return placementAverage(sourcesQ.data.deals, (d) => (d.service_type_id ? names.get(d.service_type_id) : null) ?? d.service_type, today)
  }, [sourcesQ.data, today])
  const breakEven = useMemo(() => (expensesQ.data ? breakEvenRevenue(expensesQ.data, settings ?? DEFAULT_SETTINGS, includePrivate) : null), [expensesQ.data, settings, includePrivate])
  const allQuarters = useMemo(() => (resultH ? toQuarters(resultH.months) : []), [resultH])
  // 4 quarters (the current one + 3), plus the target's quarter when it lies beyond them
  const quarters = useMemo(() => allQuarters.filter((q, i) => i < 4 || q.key <= quarterOf(target)), [allQuarters, target])
  const lastOf = (q: string, ms: CfMonth[]) => ms.filter((m) => quarterOf(m.key) === q).at(-1)
  const planByMonth = useMemo(() => (plan ? new Map(plan.months.map((m) => [m.key, m])) : null), [plan])
  const planByQuarter = useMemo(() => {
    if (!plan) return null
    const out = new Map<string, QPlan>()
    for (const m of plan.months) {
      const q = quarterOf(m.key)
      const cur = out.get(q) ?? { required: 0, gap: 0, targetClosing: 0 }
      out.set(q, { required: cur.required + m.requiredNet, gap: cur.gap + m.extraNet, targetClosing: m.closingWithTarget })
    }
    return out
  }, [plan])
  const savingByMonth = useMemo(() => {
    if (!resultH || !resultScn) return null
    return new Map(resultH.months.map((m, i) => [m.key, m.outflow - resultScn.months[i].outflow]))
  }, [resultH, resultScn])
  const savingByQuarter = useMemo(() => {
    if (!savingByMonth) return null
    const out = new Map<string, number>()
    for (const [k, v] of savingByMonth) out.set(quarterOf(k), (out.get(quarterOf(k)) ?? 0) + v)
    return out
  }, [savingByMonth])
  const scnClosingByQuarter = useMemo(() => (resultScn ? new Map(allQuarters.map((q) => [q.key, lastOf(q.key, resultScn.months)?.closing ?? 0])) : null), [resultScn, allQuarters])
  const chartTarget = useMemo(() => {
    if (!plan) return null
    if (view === 'month') return new Map(plan.months.slice(0, 12).map((m) => [m.key, m.closingWithTarget]))
    return new Map([...(planByQuarter ?? new Map<string, QPlan>()).entries()].map(([q, v]) => [q, v.targetClosing]))
  }, [plan, planByQuarter, view])
  const chartScn = useMemo(() => {
    if (!resultScn) return null
    if (view === 'month') return new Map(resultScn.months.slice(0, 12).map((m) => [m.key, m.closing]))
    return scnClosingByQuarter
  }, [resultScn, scnClosingByQuarter, view])
  const hero: HeroNumbers | null = useMemo(() => {
    if (!plan || !hist || !breakEven || !placement) return null
    const perQuarter = plan.avgRequiredToTarget * 3
    const q = qOptions.find((x) => quarterEnd(x) === target)
    const adv = (settings ?? DEFAULT_SETTINGS).advance_tax_rate_bp / 100
    return {
      targetLabel: q ? `סוף ${quarterLabel(q)}` : `סוף ${cfMonthLabel(target)}`,
      perQuarter,
      placements: placement.avg > 0 ? Math.ceil(perQuarter / placement.avg) : null,
      placementBasis: placement.count
        ? `לפי ממוצע עסקת גיוס ${fmtAg(placement.avg)} לפני מע״מ (${placement.count} עסקאות שנסגרו ${placement.from.slice(5)}/${placement.from.slice(0, 4)}–${placement.to.slice(5)}/${placement.to.slice(0, 4)}) · ${fmtAg(perQuarter)} ÷ ${fmtAg(placement.avg)}, מעוגל למעלה`
        : 'אין עסקאות גיוס ב-12 החודשים האחרונים',
      gapPerQuarter: perQuarter - hist.avg6 * 3,
      scenarioPerQuarter: planScn ? planScn.avgRequiredToTarget * 3 : null,
      breakEven: breakEven.revenue,
      breakEvenTip: `(הוצאות קבועות ${fmtAg(breakEven.fixed)} − מע״מ תשומות ${fmtAg(breakEven.inputVat)}) ÷ ${(breakEven.factorBp / 10000).toFixed(2)} = ${fmtAg(breakEven.revenue)} · ${(breakEven.factorBp / 10000).toFixed(2)} = 1 − ${adv}% מקדמות; המע״מ שנגבה מועבר לרשויות ולכן מתקזז · שווה ערך חודשי, ללא בונוסים והוצאות חד-פעמיות${includePrivate ? ' · כולל פרטי' : ''}`,
      avg6: hist.avg6, avg12: hist.avg12, perMonth: plan.avgRequiredToTarget,
    }
  }, [plan, planScn, hist, breakEven, placement, qOptions, target, settings, includePrivate])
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
    if (drill !== 'unplaced' && drill.row === 'quarter') {
      if (!resultH) return null
      const ms = resultH.months.filter((m) => quarterOf(m.key) === drill.quarter)
      if (!ms.length) return null
      const keys = new Set(ms.map((m) => m.key))
      const pm = plan?.result.months.filter((m) => keys.has(m.key)) ?? []
      const sm = resultScn?.months.filter((m) => keys.has(m.key)) ?? []
      const when = `${quarterLabel(drill.quarter)} (${ms.map((m) => m.label.split(' ')[0]).join(', ')})`
      const id = JSON.stringify(drill)
      switch (drill.kind) {
        case 'opening': return { id, title: `יתרת פתיחה — ${when}`, columns: COLS, items: [{ id: 'o', dealId: null, clientId: null, client: `יתרת פתיחה ${ms[0].label}`, amount: ms[0].opening, plainClient: true }] }
        case 'inflow': return { id, title: `כניסות — ${when}`, subtitle: 'כולל מע״מ', columns: COLS, items: ms.flatMap((m) => inLines(m).map((l) => toItem(l))) }
        case 'outflow': return { id, title: `יציאות — ${when}`, columns: COLS, items: ms.flatMap((m) => m.out.map((l) => toItem(l))) }
        case 'closing': return { id, title: `יתרת סגירה — ${when}`, subtitle: 'פתיחה + כניסות − יציאות', columns: COLS, items: closingItems(ms), totalLabel: 'יתרת סגירה' }
        case 'required': return { id, title: `הכנסה נדרשת (לפני מע״מ) — ${when}`, subtitle: 'הצפי הקיים + הכנסה חדשה נדרשת · לא כולל בונוס על הכנסה חדשה', columns: COLS, items: pm.flatMap((m) => inLines(m).map(toNetItem)) }
        case 'gap': return { id, title: `פער מול הצפי — ${when}`, subtitle: 'הכנסה חדשה נדרשת מעבר לצפי, לפני מע״מ', columns: COLS, items: pm.flatMap((m) => (m.target ?? []).map(toNetItem)) }
        case 'targetClosing': return pm.length ? { id, title: `יתרת סגירה עם היעד — ${when}`, columns: COLS, items: closingItems(pm), totalLabel: 'יתרת סגירה עם היעד' } : null
        case 'saving': return { id, title: `חיסכון בתרחיש — ${when}`, subtitle: 'יציאות בלי התרחיש − יציאות בתרחיש', columns: COLS, items: savingItems(ms, sm, itemLabel) }
        case 'scenarioClosing': return sm.length ? { id, title: `יתרה בתרחיש — ${when}`, columns: COLS, items: closingItems(sm), totalLabel: 'יתרה בתרחיש' } : null
      }
    }
    if (drill !== 'unplaced' && (drill.row === 'required' || drill.row === 'gap' || drill.row === 'targetClosing' || drill.row === 'saving')) {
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
    return null
  }, [drill, result, resultH, resultScn, plan, today, includeOverdue])

  const negatives = result?.months.filter((m) => m.negative) ?? []
  const unplacedTotal = result?.unplaced.reduce((s, l) => s + l.amount, 0) ?? 0
  const overdueOff = !includeOverdue && (result?.overdueAll.length ?? 0) > 0

  // the Repair 62 notices (monthly view: above the chart, as before; quarter view: under the chart)
  const noticesEl = result && (
    (result.noBalance || negatives.length > 0 || unplacedTotal > 0 || overdueOff) && (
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
    )
  )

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
              {view === 'month' && noticesEl}
              {showGoal && hero && (
                <CashflowHero n={hero} quarterOptions={qOptions} monthOptions={monthOptions} targetMonth={target}
                  onTarget={(ym) => setParam('target', ym === defaultTarget ? null : ym)} />
              )}
              <Card>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-0">
                  <CardTitle className="text-base font-semibold">
                    {view === 'month' ? 'יתרה, כניסות ויציאות — 12 חודשים' : 'יתרה, כניסות ויציאות — לפי רבעון'}
                  </CardTitle>
                  <div className="flex flex-wrap items-center gap-4 text-sm" data-testid="cf-view-toggles">
                    <label className="inline-flex items-center gap-2"><Switch checked={view === 'month'} onCheckedChange={(v) => setParam('view', v ? 'month' : null)} data-testid="cf-toggle-monthly" /> פירוט חודשי</label>
                    <label className="inline-flex items-center gap-2"><Switch checked={showGoal} onCheckedChange={(v) => setParam('goal', v ? null : '0')} data-testid="cf-toggle-goal" /> הצג יעד</label>
                    <label className="inline-flex items-center gap-2" title={scnItems.length ? undefined : 'הוסיפו פריטים בלשונית "הוצאות קבועות" (עמודת תרחיש) או מ"איפה אפשר לחסוך"'}>
                      <Switch checked={showScn} disabled={!showScn && scnItems.length === 0} onCheckedChange={(v) => setParam('scn', v ? '1' : null)} data-testid="cf-toggle-scenario" /> הצג תרחיש חיסכון
                      {scnItems.length > 0 && <span className="text-xs text-muted-foreground">({scnItems.length})</span>}
                    </label>
                  </div>
                </CardHeader>
                <CardContent>
                  {view === 'month'
                    ? <CashflowChart months={result.months} target={chartTarget} scenario={chartScn} />
                    : <CashflowChart months={result.months} quarters={quarters} target={chartTarget} scenario={chartScn} />}
                  {showGoal && <p className="mt-1 text-xs text-muted-foreground">הקו הירוק: היתרה אם ההכנסות יעמדו ביעד · לא כולל בונוס על הכנסה חדשה</p>}
                </CardContent>
              </Card>
              {view === 'quarter' && (
                <>
                  {noticesEl}
                  <Card className="min-w-0">
                    <CardContent className="py-3">
                      <button type="button" onClick={() => setQuarterTableOpen((o) => !o)} aria-expanded={quarterTableOpen} data-testid="cfq-table-toggle"
                        className="flex w-full items-center gap-2 text-right font-semibold cursor-pointer">
                        {quarterTableOpen ? <ChevronDown className="size-4" /> : <ChevronLeft className="size-4" />} טבלה לפי רבעון
                      </button>
                      {quarterTableOpen && (
                        <div className="mt-3">
                          <CashflowQuarterTable quarters={quarters} plan={planByQuarter} saving={savingByQuarter} scenarioClosing={showScn ? scnClosingByQuarter : null} onCell={setDrill} />
                          <p className="mt-2 text-xs text-muted-foreground">כל הסכומים כוללים מע״מ, חוץ מ"הכנסה נדרשת" ו"פער מול הצפי" (לפני מע״מ). לחיצה על סכום פותחת את הפירוט; כל השורות לפי חודש ב"פירוט חודשי".</p>
                          {dealErr && <p className="mt-1 text-sm text-destructive" role="alert">{dealErr}</p>}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </>
              )}
              {view === 'month' && (
                <>
                <Card className="min-w-0">
                  <CardContent className="pt-4">
                    <CashflowTable result={result} includePrivate={includePrivate} includeOverdue={includeOverdue} onCell={setDrill}
                      plan={planByMonth} saving={savingByMonth} />
                    <p className="mt-2 text-xs text-muted-foreground">
                      כל הסכומים כוללים מע״מ כפי שהם יוצאים ונכנסים מהחשבון. מע״מ ומקדמות (11% מהמחזור לפני מע״מ) של חודש משולמים ב-{settings?.tax_payment_day ?? 15} לחודש שאחריו; בונוס של חודש משולם עם המשכורת של החודש שאחריו. לחיצה על כל סכום פותחת את הפירוט.
                    </p>
                    {dealErr && <p className="mt-1 text-sm text-destructive" role="alert">{dealErr}</p>}
                  </CardContent>
                </Card>
                </>
              )}
              {showScn && <ScenarioBar items={scnItems} expenses={expensesQ.data ?? []} onChanged={() => { void qc.invalidateQueries({ queryKey: CF_KEYS.scenario }); void qc.invalidateQueries({ queryKey: CF_KEYS.expenses }) }} />}
              <CashflowInsights groups={insights} inScenario={inScenario} onAdd={(l) => void addToScenario(l)} busy={insightBusy} error={insightErr}
                onOpen={(w) => setDrill(w === 'unplaced' ? 'unplaced' : { row: 'overdue', month: ym0 })} />
            </>
          )}

          {tab === 'expenses' && expensesQ.data && (
            <ExpensesTab expenses={expensesQ.data} today={today} onChanged={() => void qc.invalidateQueries({ queryKey: CF_KEYS.expenses })}
              scenario={scnItems} onScenarioChanged={() => void qc.invalidateQueries({ queryKey: CF_KEYS.scenario })} />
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
