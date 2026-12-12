// Repair 49 — "תמונת מצב": the admin dashboard's top section. Every number is a button that opens the list behind it
// (DrillDownDialog). All figures come from src/lib/statusPicture.ts (finance.ts / collectionMonth underneath);
// nothing here sums money. Admin only (the AdminDashboard is only ever rendered for an admin, and it is re-checked here).
// Repair 50: `variant="mobile"` = the admin's read-only /m/dashboard — SAME load() + buildPicture(), tiles one per row, the drill-down
// opens as a full-height sheet and NOTHING writes or navigates (no הפק, no פתח עסקה, no reminder button, no /clients or /billing-reports link).
import { createContext, useContext, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, Loader2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { jerusalemYearMonth } from '@/lib/finance'
import { buildBonusLedger, currentMonthKey, fetchBonusEvents, normalizeLead, type BonusEvent } from '@/lib/bonus'
import type { Profile } from '@/lib/types'
import type { Transaction } from '@/lib/types'
import {
  buildPicture, HE_MONTH,
  type PicClient, type PicDeal, type PicEvent, type PicHours, type PicItem,
} from '@/lib/statusPicture'
import DrillDownDialog, { money, type DrillColumn, type DrillSpec, type GroupInfo } from '@/components/DrillDownDialog'
import { downloadBillingReport } from '@/lib/billingReportDownload'
import { Download } from 'lucide-react'
import SendReminderDialog from '@/components/SendReminderDialog'
import { useReminderStats } from '@/hooks/useReminderStats'
import { lastReminderText } from '@/lib/emailLog'
import { isReminderEligible, reminderPossibleFrom } from '@/lib/reminderEmail'
import PaperlessEventActions, { type PaperlessLink } from '@/components/PaperlessEventActions'
import TransactionDialog from '@/components/TransactionDialog'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { nameWithStatus } from '@/lib/userStatus'
import MonthTargetCard from '@/pages/dashboards/MonthTargetCard'
import { dueIncVat, grossItems, type DueParts } from '@/lib/dashboardMoney'
import { useCfSettings, usePlanBasis } from '@/lib/cashflowData'
import { monthTargets } from '@/lib/cashflowPlan'
import { monthVsTarget, type MonthVsTarget, inIncVat, monthCardsIncVat } from '@/lib/dashboardMoney'
import { BAR_TRACK, MONEY_STATE, stateAccent, stateFill, type MoneyState } from '@/lib/moneyStateColors'
import type { HoursRow } from '@/lib/hoursForecast'
import { DEFAULT_SETTINGS } from '@/lib/cashflow'
import { cn } from '@/lib/utils'

type ClientLink = PicClient & { company_id: string | null; paperless_client_id: string | null; paperless_client_name: string | null }
type Loaded = {
  events: PicEvent[]
  deals: (PicDeal & Transaction)[]
  serviceTypes: { id: string; name: string }[]
  clients: ClientLink[]
  hours: PicHours[]
  /** Repair 66: every hours row not linked to a deal (all work months) → row 5 "צפוי לחיוב" of the next month */
  pendingHours: HoursRow[]
}

const QUERY_KEY = ['status-picture']
const MobileCtx = createContext(false)

async function load(month: number, year: number): Promise<Loaded> {
  // ONE batch of selects (no per-row queries). Admin RLS reads everything here.
  const [ev, dl, st, cl, hr, ph] = await Promise.all([
    supabase.from('billing_events').select('*'),
    supabase.from('transactions').select('*'),
    supabase.from('service_types').select('id, name'),
    supabase.from('clients').select('id, name, hourly_rate, payment_terms, company_id, paperless_client_id, paperless_client_name'),
    supabase.from('hours_log').select('client_id, client_name, hours').eq('month', month).eq('year', year).is('billed_transaction_id', null),
    supabase.from('hours_log').select('client_id, client_name, hours, month, year').is('billed_transaction_id', null),
  ])
  for (const r of [ev, dl, st, cl, hr, ph]) if (r.error) throw r.error
  return {
    events: (ev.data ?? []) as unknown as PicEvent[],
    deals: (dl.data ?? []) as unknown as (PicDeal & Transaction)[],
    serviceTypes: (st.data ?? []) as { id: string; name: string }[],
    clients: (cl.data ?? []) as unknown as ClientLink[],
    hours: (hr.data ?? []) as unknown as PicHours[],
    pendingHours: (ph.data ?? []) as unknown as HoursRow[],
  }
}

function Metric({
  label, value, sub, onClick, testid, tone = 'default', disabled = false, compact = false, children, state,
}: {
  label: string
  value: string
  sub?: string
  onClick?: () => void
  testid: string
  tone?: 'default' | 'good' | 'warn' | 'bad'
  disabled?: boolean
  compact?: boolean
  /** Repair 66: extra content under the sub line (the month cards' target / bar / gap) */
  children?: React.ReactNode
  /** Repair 67: the money state this card shows → 3px start-side accent in the state's colour (moneyStateColors.ts) */
  state?: MoneyState
}) {
  const mobile = useContext(MobileCtx)
  const color = state && state !== 'pipeline' ? MONEY_STATE[state].text
    : tone === 'good' ? 'text-emerald-700' : tone === 'warn' ? 'text-amber-700' : tone === 'bad' ? 'text-red-600' : 'text-foreground'
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || !onClick}
      data-testid={testid}
      data-state={state}
      style={state ? stateAccent(state) : undefined}
      className={cn(
        'flex flex-col items-start gap-0.5 rounded-lg border border-border bg-background px-3 py-2 text-right transition-colors',
        mobile ? 'w-full min-w-0' : 'min-w-[9.5rem] max-w-[22rem] flex-1',
        onClick && !disabled ? 'cursor-pointer hover:border-purple-300 hover:bg-purple-50/50' : 'cursor-default',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400',
      )}
    >
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={cn(compact ? 'text-base' : 'text-xl', 'font-bold leading-tight', color)} data-testid={testid + '-value'}>{value}</span>
      {sub && <span className="text-[11px] leading-tight text-muted-foreground">{sub}</span>}
      {children}
    </button>
  )
}

function Row({ title, hint, children, testid, titleNote }: { title: string; hint?: string; children: React.ReactNode; testid: string; titleNote?: string }) {
  const mobile = useContext(MobileCtx)
  return (
    <div className="grid grid-cols-1 gap-2 border-t border-border/60 py-3 first:border-t-0 lg:grid-cols-[11rem_1fr]" data-testid={testid}>
      <div>
        <p className="text-sm font-semibold text-foreground">{title}{titleNote && <span className="mr-1 inline-block whitespace-nowrap text-xs font-normal text-muted-foreground" data-testid={testid + '-note'}>{titleNote}</span>}</p>
        {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
      </div>
      <div className={mobile ? 'flex flex-col gap-2' : 'flex flex-wrap gap-2'}>{children}</div>
    </div>
  )
}

/**
 * Repair 66: inside a "צפי לשלושה החודשים הבאים" card — "יעד ₪X", a thin bar (expected / target, capped at 100%) and
 * "Y% מהיעד · חסר ₪Z" (amber) or "מעל היעד ב-₪Z" (green). Target and expected incl. VAT. Beyond the plan → nothing.
 */
function MonthVsTargetLine({ v, loading, error, testid }: { v: MonthVsTarget | null; loading: boolean; error: boolean; testid: string }) {
  if (loading) return <span className="text-[11px] text-muted-foreground" data-testid={testid + '-target-loading'}>טוען יעד…</span>
  if (error) return <span className="text-[11px] text-muted-foreground" data-testid={testid + '-target-error'}>היעד לא זמין</span>
  if (!v) return null
  return (
    <span className="mt-1 flex w-full flex-col gap-1" data-testid={testid + '-target'} data-target={v.target} data-expected={v.expected} data-gap={v.gap}>
      <span className="text-[11px] leading-tight text-muted-foreground">יעד <span dir="ltr" className="tabular-nums font-medium text-foreground">{money(v.target)}</span> <span className="text-[10px]">(כולל מע״מ)</span></span>
      {/* Repair 67: expected = בפירעון (green), the gap to the target = חסר (rose) — the colours of the יעד החודש bar */}
      <span className="flex h-1.5 w-full overflow-hidden rounded-full" style={{ background: BAR_TRACK }} data-testid={testid + '-bar'} role="img" aria-label={`${v.pct ?? 0}% מהיעד`}>
        <span className="block h-full" style={{ width: `${Math.round(v.fill * 1000) / 10}%`, ...stateFill('upcoming') }} data-testid={testid + '-bar-expected'}
          title={`צפוי: ${money(v.expected)} — ${MONEY_STATE.upcoming.meaning}`} />
        {!v.above && <span className="block h-full" style={{ width: `${Math.round((1 - v.fill) * 1000) / 10}%`, ...stateFill('missing') }} data-testid={testid + '-bar-missing'}
          title={`חסר: ${money(v.gap)} — ${MONEY_STATE.missing.meaning}`} />}
      </span>
      <span className={cn('text-[11px] leading-tight', v.above ? cn('font-medium', MONEY_STATE.upcoming.text) : MONEY_STATE.missing.text)} data-testid={testid + '-gap'}>
        {v.above ? <>מעל היעד ב-<span dir="ltr" className="tabular-nums">{money(-v.gap)}</span></> : <>{v.pct ?? 0}% מהיעד · חסר <span dir="ltr" className="tabular-nums">{money(v.gap)}</span></>}
      </span>
    </span>
  )
}

const COLS = {
  inc: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'invoice', label: 'חשבון עסקה' },
    { key: 'paid', label: 'תאריך תשלום' }, { key: 'amount', label: 'סכום' },
  ] as DrillColumn[],
  open: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'invoice', label: 'חשבון עסקה' },
    { key: 'due', label: 'תאריך תשלום צפוי' }, { key: 'amount', label: 'סכום' },
  ] as DrillColumn[],
  late: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'invoice', label: 'חשבון עסקה' },
    { key: 'due', label: 'תאריך תשלום צפוי' }, { key: 'late', label: 'ימי איחור' }, { key: 'amount', label: 'סכום' },
  ] as DrillColumn[],
  // Repair 64: the merged "צריך להיכנס החודש" drill — both lists with a סטטוס column (בפירעון / באיחור)
  due: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'invoice', label: 'חשבון עסקה' },
    { key: 'due', label: 'תאריך תשלום צפוי' }, { key: 'text', label: 'סטטוס' }, { key: 'late', label: 'ימי איחור' }, { key: 'amount', label: 'סכום' },
  ] as DrillColumn[],
  // Repair 65: the "צריך להיכנס החודש" drills — ONE amount column, incl. VAT (the dashboard shows only money incl. VAT)
  openVat: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'invoice', label: 'חשבון עסקה' },
    { key: 'due', label: 'תאריך תשלום צפוי' }, { key: 'amount', label: 'כולל מע״מ' },
  ] as DrillColumn[],
  lateVat: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'invoice', label: 'חשבון עסקה' },
    { key: 'due', label: 'תאריך תשלום צפוי' }, { key: 'late', label: 'ימי איחור' }, { key: 'amount', label: 'כולל מע״מ' },
  ] as DrillColumn[],
  dueVat: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'invoice', label: 'חשבון עסקה' },
    { key: 'due', label: 'תאריך תשלום צפוי' }, { key: 'text', label: 'סטטוס' }, { key: 'late', label: 'ימי איחור' }, { key: 'amount', label: 'כולל מע״מ' },
  ] as DrillColumn[],
  // Repair 67: "מה נכנס" + the month cards — ONE amount column, incl. VAT
  incVat: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'invoice', label: 'חשבון עסקה' },
    { key: 'paid', label: 'תאריך תשלום' }, { key: 'amount', label: 'כולל מע״מ' },
  ] as DrillColumn[],
  tVat: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'invoice', label: 'חשבון עסקה' },
    { key: 'due', label: 'תאריך תשלום צפוי' }, { key: 'paid', label: 'תאריך תשלום' }, { key: 'late', label: 'ימי איחור' }, { key: 'amount', label: 'כולל מע״מ' },
  ] as DrillColumn[],
  fcVat: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'planned', label: 'תאריך חיוב מתוכנן' },
    { key: 'due', label: 'תאריך תשלום צפוי' }, { key: 'amount', label: 'כולל מע״מ' },
  ] as DrillColumn[],
  tBill: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'planned', label: 'תאריך חיוב מתוכנן' },
    { key: 'amount', label: 'סכום' }, { key: 'action', label: 'פעולה' },
  ] as DrillColumn[],
  t: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'invoice', label: 'חשבון עסקה' },
    { key: 'due', label: 'תאריך תשלום צפוי' }, { key: 'paid', label: 'תאריך תשלום' }, { key: 'late', label: 'ימי איחור' }, { key: 'amount', label: 'סכום' },
  ] as DrillColumn[],
  rem: [{ key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'amount', label: 'סכום' }] as DrillColumn[],
  fc: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'תיאור' }, { key: 'planned', label: 'תאריך חיוב מתוכנן' },
    { key: 'due', label: 'תאריך תשלום צפוי' }, { key: 'amount', label: 'סכום' },
  ] as DrillColumn[],
  deals: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'משרה / מועמד' }, { key: 'date', label: 'תאריך' },
    { key: 'amount', label: 'סכום חוזה' },
  ] as DrillColumn[],
  fallen: [
    { key: 'client', label: 'לקוח' }, { key: 'desc', label: 'משרה / מועמד' }, { key: 'date', label: 'תאריך נפילה' },
    { key: 'amount', label: 'חויב / נגבה' }, { key: 'amount2', label: 'בוטל בעקבות נפילה' },
  ] as DrillColumn[],
  hours: [{ key: 'client', label: 'לקוח' }, { key: 'text', label: 'שעות' }, { key: 'amount', label: 'סכום' }] as DrillColumn[],
}

// Extra (Oren 2026-12-05): a compact line per employee — this month's bonus, actual + forecast. NO new math: the same
// bonus.ts engine and the SAME query keys as BonusWidget / the Bonuses page, so nothing extra is fetched.
function BonusLine() {
  const navigate = useNavigate()
  const mobile = useContext(MobileCtx)
  const todayKey = currentMonthKey()
  const { data: profiles = [] } = useQuery<Profile[]>({
    queryKey: ['profiles-with-bonus'],
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('*').not('bonus_model', 'is', null)
      if (error) throw error
      return data as Profile[]
    },
  })
  const { data: events = [] } = useQuery<BonusEvent[]>({ queryKey: ['bonus-events'], queryFn: () => fetchBonusEvents(supabase) })
  const rows = useMemo(() => profiles.map((p) => {
    const mine = events.filter((e) => normalizeLead(e.service_lead) === normalizeLead(p.full_name))
    const m = buildBonusLedger(mine, p.bonus_model?.tiers ?? [], todayKey).get(todayKey)
    return { id: p.id, name: nameWithStatus(p.full_name, p.status), actual: m?.actualBonus ?? 0, forecast: m?.forecastBonus ?? 0 }
  }), [profiles, events, todayKey])
  const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
  if (rows.length === 0) return <p className="text-xs text-muted-foreground">לא הוגדרו מודלי בונוס</p>
  return (
    <>
      {rows.map((r) => (
        <Metric key={r.id} label={r.name} value={ILS0.format(r.actual)} sub={`בפועל · תחזית ${ILS0.format(r.forecast)}`} onClick={mobile ? undefined : () => navigate('/bonuses')} testid={`m-bonus-${r.id}`} />
      ))}
    </>
  )
}

/** Repair 67: a 10×10 swatch identical to the יעד החודש bar segment of the state. */
function Swatch({ state, testid }: { state: MoneyState; testid?: string }) {
  return <span className="inline-block size-2.5 shrink-0 rounded-[3px]" style={stateFill(state)} data-testid={testid} data-state={state} title={MONEY_STATE[state].meaning} />
}

// Repair 64 (Oren 2026-12-10): rows 2 + 3 merged — ONE card "צריך להיכנס החודש": the total (R_upcoming + R_late) as the
// big number (→ the combined drill), and the two parts as separate clickable lines (→ their own, unchanged drills).
function DueCard({ due, onTotal, onUpcoming, onLate }: {
  /** Repair 65: incl. VAT — the SAME object the "יעד החודש" bar reads */
  due: DueParts
  onTotal: () => void
  onUpcoming: () => void
  onLate: () => void
}) {
  const mobile = useContext(MobileCtx)
  const total = due.total
  const upcoming = { total: due.upcoming, count: due.upcomingCount }, late = { total: due.late, count: due.lateCount }
  const line = 'flex w-full items-baseline justify-between gap-3 rounded-md px-2 py-1 text-right text-sm transition-colors cursor-pointer hover:bg-purple-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400'
  return (
    <div className={cn('rounded-lg border border-border bg-background p-1.5', mobile ? 'w-full min-w-0' : 'min-w-[18rem] max-w-[26rem] flex-1')} data-testid="due-card"
      data-upcoming={due.upcoming} data-late={due.late} data-total={due.total}>
      <button type="button" onClick={onTotal} data-testid="m-due"
        className="flex w-full flex-col items-start gap-0.5 rounded-md px-2 py-1 text-right transition-colors cursor-pointer hover:bg-purple-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400">
        <span className="text-xs text-muted-foreground">סה״כ החודש (כולל מע״מ)</span>
        <span className="text-xl font-bold leading-tight text-foreground" data-testid="m-due-value">{money(total)}</span>
        <span className="text-[11px] leading-tight text-muted-foreground">{upcoming.count + late.count} חיובים</span>
      </button>
      <div className="mt-1 space-y-0.5 border-t border-border/60 pt-1">
        <button type="button" onClick={onUpcoming} data-testid="m-r2" className={line}>
          <span className="inline-flex items-center gap-1.5"><Swatch state="upcoming" testid="m-r2-swatch" /><span className={MONEY_STATE.upcoming.text}>בפירעון עד סוף החודש</span></span>
          <span className="whitespace-nowrap"><span className={cn('font-semibold', MONEY_STATE.upcoming.text)} data-testid="m-r2-value">{money(upcoming.total)}</span>
            <span className="text-xs text-muted-foreground"> · {upcoming.count} חיובים</span></span>
        </button>
        <button type="button" onClick={onLate} data-testid="m-r3" className={line}>
          <span className="inline-flex items-center gap-1.5"><Swatch state="late" testid="m-r3-swatch" /><span className={late.total > 0 ? MONEY_STATE.late.text : 'text-foreground'}>באיחור</span></span>
          <span className="whitespace-nowrap"><span className={cn('font-semibold', late.total > 0 ? MONEY_STATE.late.text : 'text-foreground')} data-testid="m-r3-value">{money(late.total)}</span>
            <span className="text-xs text-muted-foreground"> · {late.count} חיובים</span></span>
        </button>
      </div>
    </div>
  )
}

export default function StatusPicture({ variant = 'desktop' }: { variant?: 'desktop' | 'mobile' }) {
  const mobile = variant === 'mobile'
  const { profile } = useAuth()
  const qc = useQueryClient()
  const isAdmin = profile?.role === 'admin'
  const { today, year, month } = jerusalemYearMonth()
  const [drillKey, setDrillKey] = useState<string | null>(null)
  const [returnKey, setReturnKey] = useState<string | null>(null)
  const [dealOpen, setDealOpen] = useState<(PicDeal & Transaction) | null>(null)
  const [reminderClient, setReminderClient] = useState<string | null>(null)
  const [dlBusy, setDlBusy] = useState<string | null>(null)
  const [dlError, setDlError] = useState<string | null>(null)
  const { data: reminderStats } = useReminderStats(isAdmin && !mobile)

  const { data, isLoading, isError, refetch, isFetching } = useQuery<Loaded>({
    queryKey: [...QUERY_KEY, today],
    enabled: isAdmin,
    queryFn: () => load(month, year),
  })

  const pic = useMemo(() => {
    if (!data) return null
    return buildPicture({
      events: data.events, deals: data.deals,
      serviceNameById: new Map(data.serviceTypes.map((s) => [s.id, s.name])),
      clients: data.clients, hours: data.hours, today, pendingHoursRows: data.pendingHours,
    })
  }, [data, today])
  // Repair 66: THE plan (usePlanBasis — the same one /cashflow shows), computed once here for the target card AND the month cards
  const basis = usePlanBasis()
  const targets = useMemo(() => (basis.plan ? monthTargets(basis.plan) : null), [basis.plan])

  // Repair 65: the VAT rate of the cash-flow settings (same query as the plan basis); both dashboard cards use it
  const cfSettings = useCfSettings()
  const vatBp = cfSettings.data?.vat_rate_bp ?? DEFAULT_SETTINGS.vat_rate_bp
  const due: DueParts | null = useMemo(() => (pic ? dueIncVat(pic, vatBp) : null), [pic, vatBp])
  // Repair 67: "מה נכנס" incl. VAT (נגבה החודש = נכנס עד כה of יעד החודש, to the agora) and the month cards incl. VAT
  const inV = useMemo(() => (pic ? inIncVat(pic, vatBp) : null), [pic, vatBp])
  const cards = useMemo(() => (pic ? monthCardsIncVat(pic, vatBp) : []), [pic, vatBp])
  // Repair 66: each forecast month against its target (incl. VAT, per line); null = beyond the plan / plan not loaded
  const monthVs = useMemo(() => cards.map((m) => {
    const t = targets?.get(m.key)
    return t == null ? null : monthVsTarget(m.total, t)
  }), [cards, targets])

  const clientById = useMemo(() => new Map((data?.clients ?? []).map((c) => [c.id, c])), [data])
  const serviceNameById = useMemo(() => new Map((data?.serviceTypes ?? []).map((s) => [s.id, s.name])), [data])
  const eventsByDeal = useMemo(() => {
    const m = new Map<string, PicEvent[]>()
    for (const e of data?.events ?? []) { const l = m.get(e.transaction_id) ?? []; l.push(e); m.set(e.transaction_id, l) }
    return m
  }, [data])

  if (!isAdmin) return null

  const refresh = async () => { await qc.invalidateQueries({ queryKey: QUERY_KEY }) }

  // Row-4 action: the SAME shared "הפק" component דוחות חיוב and the deal dialog use (eligibility + Hebrew reasons included).
  const actionFor = (i: PicItem) => {
    if (!i.event || !i.deal) return null
    const d = i.deal
    const c = d.client_id ? clientById.get(d.client_id) : undefined
    const link: PaperlessLink = c ? { paperless_client_id: c.paperless_client_id, paperless_client_name: c.paperless_client_name, company_id: c.company_id } : null
    const siblings = (eventsByDeal.get(d.id) ?? []).filter((e) => e.status !== 'cancelled')
    const serviceName = d.service_type_id ? serviceNameById.get(d.service_type_id) ?? null : null
    // eligibility (billEligibility) + Hebrew reasons are evaluated inside PaperlessEventActions — one rule
    return (
      <PaperlessEventActions
        isAdmin
        event={i.event}
        deal={{ client_name: d.client_name, service_type: d.service_type, needs_approval: d.needs_approval, approved_at: d.approved_at, custom_fields: d.custom_fields }}
        link={link}
        siblings={siblings}
        serviceName={serviceName}
        onChanged={refresh}
        showLabels
      />
    )
  }

  const specFor = (key: string): DrillSpec | null => {
    if (!pic) return null
    const r = pic
    const mDash = (n: number) => HE_MONTH[n - 1]
    switch (key) {
      // Repair 67: incl. VAT (the same per-line rule as יעד החודש)
      case 'p': return { id: key, title: `נגבה ב${mDash(month)} ${year}`, subtitle: 'כולל מע״מ', columns: COLS.incVat, items: inV!.paidMonth, groupByClient: false }
      case 'ytd': return { id: key, title: `נגבה מתחילת ${year}`, subtitle: 'כולל מע״מ', columns: COLS.incVat, items: inV!.ytdItems }
      case 't': return {
        id: key, title: `היעד לגבייה ב${mDash(month)}`, subtitle: 'כולל פיגורים מחודשים קודמים · כולל מע״מ',
        columns: COLS.tVat, items: inV!.tItems,
      }
      case 'r2': return { id: key, title: 'בפירעון עד סוף החודש', subtitle: 'חויב, טרם שולם, תאריך הפירעון עוד לא עבר · כולל מע״מ', columns: COLS.openVat, items: grossItems(r.row2.items, vatBp), groupByClient: true }
      case 'r3': return {
        id: key, title: 'באיחור', subtitle: 'חויב, תאריך הפירעון עבר, טרם שולם · כולל מע״מ', columns: COLS.lateVat, groupByClient: true,
        // Repair 50: "תזכורת אחרונה: dd/MM/yyyy (n)" under the description once a reminder was sent (desktop only)
        items: mobile ? grossItems(r.row3.items, vatBp) : grossItems(r.row3.items, vatBp).map((i) => {
          const st = reminderStats?.get(i.id)
          return st && st.count > 0 ? { ...i, desc: [i.desc, lastReminderText(st)].filter(Boolean).join(' · ') } : i
        }),
        link: { label: 'פתח בדוחות חיוב', to: '/billing-reports?bill=overdue' },
      }
      case 'r23': return {
        id: key, title: 'צריך להיכנס החודש', subtitle: 'חיובים שהופקו — בפירעון החודש ובאיחור · כולל מע״מ', columns: COLS.dueVat, groupByClient: true,
        items: [
          ...grossItems(r.row2.items, vatBp).map((i) => ({ ...i, id: 'u:' + i.id, text: 'בפירעון' })),
          ...grossItems(r.row3.items, vatBp).map((i) => ({ ...i, id: 'l:' + i.id, text: 'באיחור' })),
        ],
        link: { label: 'פתח בדוחות חיוב', to: '/billing-reports?bill=overdue' },
      }
      case 'r4': return { id: key, title: 'לחייב עכשיו', subtitle: 'מאושר, תאריך החיוב המתוכנן הגיע, טרם הופק חשבון עסקה', columns: COLS.tBill, items: r.row4.items.map((i) => ({ ...i, action: mobile ? null : actionFor(i) })) }
      case 'r4rem': return { id: key, title: 'יתרות שטרם נוצר להן חיוב', subtitle: 'סכום העסקה פחות חיובים קיימים — אין עדיין אירוע חיוב', columns: COLS.rem, items: r.row4.remainder }
      case 'm1': case 'm2': case 'm3': {
        // Repair 67: incl. VAT, bucketed by the expected PAYMENT month (the cash-flow engine's month)
        const m = cards[Number(key[1]) - 1]
        const v = monthVs[Number(key[1]) - 1]
        return {
          id: key, title: `צפי גבייה — ${m.label}`, subtitle: `לפי חודש התשלום הצפוי · חויב ${money(m.billed)} · צפוי לחיוב ${money(m.planned)} · כולל מע״מ`, columns: COLS.fcVat, items: m.items,
          // Repair 66: the month's target and gap at the top (incl. VAT)
          topNote: v ? `יעד החודש לפי התוכנית ${money(v.target)} · צפוי ${money(v.expected)} (כולל מע״מ) · ${v.above ? `מעל היעד ב-${money(-v.gap)}` : `${v.pct ?? 0}% מהיעד · חסר ${money(v.gap)}`}` : undefined,
        }
      }
      case 'nodue': return { id: key, title: 'ללא תאריך פירעון', subtitle: 'חויב, אך תנאי התשלום של הלקוח לא מוגדרים', columns: COLS.open, items: r.row5.noDueItems }
      case 'open': return { id: key, title: 'השמות גיוס פתוחות', subtitle: 'גיוס שטרם אויש: ללא תאריך סגירה, או ללא מועמד וללא תאריך תחילת עבודה', columns: COLS.deals, items: r.row6.open }
      case 'closed': return { id: key, title: `השמות שנסגרו ב${mDash(month)}`, columns: COLS.deals, items: r.row6.closedMonth }
      case 'fallen': return { id: key, title: `השמות שלא הושלמו בשנת ${year}`, columns: COLS.fallen, items: r.row6.fallen }
      case 'hours': return { id: key, title: `שעות שלא חויבו — ${mDash(month)} ${year}`, subtitle: 'שירות משאבי אנוש', columns: COLS.hours, items: r.row7.items }
      default: return null
    }
  }

  const spec = drillKey ? specFor(drillKey) : null
  const openDeal = (dealId: string) => {
    const d = data?.deals.find((x) => x.id === dealId)
    if (!d) return
    setReturnKey(drillKey)
    setDrillKey(null)
    setDealOpen(d)
  }
  const drill = (k: string) => () => setDrillKey(k)

  // Repair 50 entry point 1: per-client reminder action in the באיחור drill (desktop, group-by-client view).
  const reminderGroupAction = (g: GroupInfo) => {
    const evs = g.items.map((i) => (i as PicItem).event).filter((e): e is PicEvent => !!e)
    const eligible = evs.filter((e) => isReminderEligible(e, today))
    if (eligible.length > 0 && g.clientId) {
      return (
        <Button type="button" size="sm" variant="outline" className="h-6 border-purple-300 px-2 text-[11px] text-purple-700 hover:bg-purple-50" data-testid="drill-remind-btn"
          onClick={() => { setReturnKey(drillKey); setDrillKey(null); setReminderClient(g.clientId) }}>
          שלח תזכורת
        </Button>
      )
    }
    const froms = evs.map((e) => reminderPossibleFrom(e, today)).filter((x): x is string => !!x).sort()
    return froms.length > 0
      ? <span className="text-[11px] font-normal text-muted-foreground" data-testid="drill-remind-later">תזכורת אפשרית מ-{froms[0].slice(8, 10)}/{froms[0].slice(5, 7)}</span>
      : null
  }

  // Repair 51: the ONLY action on /m/dashboard — a file download (writes nothing): one PDF of this client's overdue invoices.
  const downloadGroupReport = async (g: GroupInfo) => {
    const evs = g.items.map((i) => (i as PicItem).event).filter((e): e is PicEvent => !!e)
    if (evs.length === 0 || dlBusy) return
    setDlBusy(g.client); setDlError(null)
    const err = await downloadBillingReport(evs)
    if (err) setDlError(err)
    setDlBusy(null)
  }
  const mobileGroupAction = (g: GroupInfo) => (
    <Button type="button" size="sm" variant="outline" disabled={dlBusy !== null} onClick={() => void downloadGroupReport(g)}
      className="h-9 gap-1.5 border-purple-300 px-3 text-sm text-purple-700" data-testid="drill-report-download-btn">
      <Download className="h-4 w-4" />{dlBusy === g.client ? 'מכין…' : 'הורד דוח'}
    </Button>
  )

  return (
    <MobileCtx.Provider value={mobile}>
      <Card data-testid="status-picture" data-variant={variant}>
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Camera className="h-4 w-4 text-purple-600" />
            תמונת מצב
            <span className="text-xs font-normal text-muted-foreground">{HE_MONTH[month - 1]} {year}</span>
          </CardTitle>
          {isFetching && !isLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        </CardHeader>
        <CardContent>
          <MonthTargetCard mobile={mobile} due={due} dueLoading={isLoading} dueError={isError} basis={basis} />
          {isLoading ? (
            <p className="py-6 text-center text-sm text-muted-foreground" data-testid="picture-loading">טוען תמונת מצב…</p>
          ) : isError || !pic ? (
            <div className="py-6 text-center" data-testid="picture-error">
              <p className="text-sm text-destructive">לא ניתן לטעון את תמונת המצב כרגע.</p>
              <Button size="sm" variant="outline" className="mt-2" onClick={() => void refetch()}>נסה שוב</Button>
            </div>
          ) : (
            <div>
              <Row title="מה נכנס" titleNote="(כולל מע״מ)" hint="נגבה בפועל" testid="row-in">
                <Metric label="נגבה החודש" value={money(inV!.P)} sub={`${pic.row1.paidMonth.length} תקבולים`} tone="good" state="collected" onClick={drill('p')} testid="m-p" />
                <Metric label="נגבה מתחילת השנה" value={money(inV!.ytd)} sub={`${pic.row1.ytdItems.length} תקבולים`} state="collected" onClick={drill('ytd')} testid="m-ytd" />
                <Metric
                  label="מתוך מה שהיה אמור להיכנס החודש"
                  value={inV!.T > 0 ? `${money(inV!.C)} מתוך ${money(inV!.T)}` : '—'}
                  sub={inV!.pct != null ? `${inV!.pct}% נגבו · כולל פיגורים מחודשים קודמים` : 'אין יעד גבייה החודש'}
                  state="collected" onClick={drill('t')} testid="m-t" compact
                />
              </Row>

              <Row title="צריך להיכנס החודש" titleNote="(כולל מע״מ)" hint="חיובים שהופקו — בפירעון החודש ובאיחור" testid="row-due">
                <DueCard
                  due={due ?? dueIncVat(pic, vatBp)}
                  onTotal={drill('r23')} onUpcoming={drill('r2')} onLate={drill('r3')}
                />
                {!mobile && (
                  <div className="flex items-end pb-1">
                    <Link to="/billing-reports?bill=overdue" className="text-xs text-purple-700 hover:underline" data-testid="late-open-reports">פתח בדוחות חיוב</Link>
                  </div>
                )}
              </Row>

              <Row title="לחייב עכשיו" hint="מאושר, הגיע מועד החיוב, ללא חשבון עסקה" testid="row-tobill">
                <Metric label="ממתינים להפקת חשבון עסקה" value={money(pic.row4.total)} sub={`${pic.row4.items.length} חיובים`} tone={pic.row4.total > 0 ? 'warn' : 'default'} onClick={drill('r4')} testid="m-r4" />
                <Metric label="יתרות שטרם נוצר להן חיוב" value={money(pic.row4.remainderTotal)} sub={`${pic.row4.remainder.length} עסקאות · אין עדיין אירוע חיוב`} onClick={drill('r4rem')} testid="m-r4rem" />
              </Row>

              <Row title="צפי לשלושה החודשים הבאים" titleNote="(כולל מע״מ)" hint="חויב לפי מועד פירעון + צפוי לחיוב לפי מועד התשלום הצפוי" testid="row-forecast">
                {cards.map((m, idx) => (
                  <Metric key={m.key} label={m.label} value={money(m.total)} sub={`חויב ${money(m.billed)} · צפוי לחיוב ${money(m.planned)}`} onClick={drill('m' + (idx + 1))} testid={`m-m${idx + 1}`}>
                    <MonthVsTargetLine v={monthVs[idx]} loading={basis.loading} error={!!basis.error} testid={`m-m${idx + 1}`} />
                  </Metric>
                ))}
                {pic.row5.noDue > 0 && (
                  <Metric label="ללא תאריך פירעון" value={money(pic.row5.noDue)} sub={`${pic.row5.noDueItems.length} חיובים · תנאי תשלום לא מוגדרים`} tone="warn" onClick={drill('nodue')} testid="m-nodue" />
                )}
              </Row>

              <Row title="מצב העסקאות" hint="השמות גיוס" testid="row-deals">
                <Metric label="פתוחות" value={String(pic.row6.open.length)} sub="טרם אוישו" onClick={drill('open')} testid="m-open" />
                <Metric label={`נסגרו ב${HE_MONTH[month - 1]}`} value={String(pic.row6.closedMonth.length)} sub="תאריך סגירה החודש" tone="good" onClick={drill('closed')} testid="m-closed" />
                <Metric label="לא הושלמו השנה" value={String(pic.row6.fallen.length)} sub="חויב מול בוטל — לחיצה לפירוט" tone={pic.row6.fallen.length > 0 ? 'bad' : 'default'} onClick={drill('fallen')} testid="m-fallen" />
              </Row>

              <Row title="בונוסים" hint="החודש · לפרטים — עמוד בונוסים" testid="row-bonus">
                <BonusLine />
              </Row>

              <Row title="שעות שלא חויבו" hint={`שירות משאבי אנוש · ${HE_MONTH[month - 1]}`} testid="row-hours">
                <Metric
                  label="לפי תעריף הלקוח" value={money(pic.row7.total)}
                  sub={`${pic.row7.items.length} לקוחות${pic.row7.missingRate > 0 ? ` · ${pic.row7.missingRate} ללא תעריף` : ''}`}
                  onClick={drill('hours')} testid="m-hours"
                />
              </Row>
            </div>
          )}
        </CardContent>
      </Card>

      <DrillDownDialog
        spec={spec} onClose={() => setDrillKey(null)} onOpenDeal={openDeal}
        readOnly={mobile} groupAction={mobile ? (drillKey === 'r3' ? mobileGroupAction : undefined) : drillKey !== 'r3' ? undefined : reminderGroupAction}
      />
      {mobile && dlError && drillKey === 'r3' && (
        <p className="fixed inset-x-3 bottom-20 z-[60] rounded-md bg-destructive px-3 py-2 text-center text-sm text-white" data-testid="drill-report-error">{dlError}</p>
      )}

      {!mobile && reminderClient && (
        <SendReminderDialog
          open
          clientId={reminderClient}
          onOpenChange={(o) => {
            if (!o) {
              setReminderClient(null)
              if (returnKey) { setDrillKey(returnKey); setReturnKey(null) }
            }
          }}
          onSent={refresh}
        />
      )}

      {!mobile && (
      <TransactionDialog
        open={!!dealOpen}
        onOpenChange={(o) => {
          if (!o) {
            setDealOpen(null)
            void refresh()
            qc.invalidateQueries({ queryKey: ['admin-dashboard-billing-events'] })
            if (returnKey) { setDrillKey(returnKey); setReturnKey(null) }
          }
        }}
        editing={dealOpen}
      />
      )}
    </MobileCtx.Provider>
  )
}
