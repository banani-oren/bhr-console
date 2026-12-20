import { Fragment, useMemo, useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DateInput } from '@/components/ui/date-input'
import { useQuery } from '@tanstack/react-query'
import { FileText, Receipt, Search, X, Filter, Download } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { loadBillingReport, openBillingReportWindow } from '@/lib/billingReport'
import { downloadBillingReport } from '@/lib/billingReportDownload'
import { HOURS_SERVICE_NAME } from '@/lib/hoursService'
import { BILL_BUCKETS } from '@/lib/billingBuckets'
import { formatDate } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { jerusalemYearMonth, toAgorot, fromAgorot, billableRemainderAgorot, isFallenDeal, isGiyusName } from '@/lib/finance'
import { eventSendPlan, isWithinWarranty, sendPlanTooltip, type SplitSendPlan } from '@/lib/sendDate'
import {
  buildBillingEventPatch,
  isDueToInvoice,
  isOverduePayment,
  isUnsentInvoiceDue,
  type EditableBillingField,
} from '@/lib/billingEvents'
import type {
  BillingEvent,
  BillingEventStatus,
  PaymentSplit,
  Transaction,
} from '@/lib/types'
import type { ServiceType } from '@/lib/serviceTypes'
import ClientPicker from '@/components/ClientPicker'
import CollectionForecastDialog from '@/components/CollectionForecastDialog'
import TransactionDialog from '@/components/TransactionDialog'
import PaperlessEventActions from '@/components/PaperlessEventActions'
import PaperlessReceiptActions from '@/components/PaperlessReceiptActions'
import { MSG_NO_ALLOCATION, allocationMissing } from '@/lib/paperlessBill'
import { useReminderStats } from '@/hooks/useReminderStats'
import { DateCell, DueDateCell } from '@/components/ui/date-cell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  SortableHead,
  toggleSortKey,
  compareBySort,
  type SortState,
} from '@/components/SortableHead'

type EventWithTxn = BillingEvent & {
  transactions: Pick<
    Transaction,
    'client_name' | 'client_id' | 'service_type' | 'service_type_id' | 'needs_approval' | 'approved_at' | 'custom_fields' | 'placement_status' | 'placement_status_date'
  > & Partial<Pick<Transaction, 'work_start_date' | 'warranty_end_date'>> & {
    /** Repair 83: the client's agreement — for the recommended send date of a גיוס event */
    clients?: { payment_split_json: PaymentSplit[] | null; warranty_days: number | null } | null
  }
}

// Repair 29: a deal with a positive net_invoice_amount − Σ non-cancelled events
// has money that was contracted but never got a billing event. It shows as one
// virtual "טרם חויב" row (not an event: not selectable, no documents).
type DealWithEvents = Transaction & { billing_events: { amount: number | string; status: string; advance_applied?: number | string | null }[] }

// Repair 45: what a row needs to offer "הפק חשבון עסקה" (admin only; loaded only for an admin).
type PaperlessClientLink = { id: string; name: string; company_id: string | null; paperless_client_id: string | null; paperless_client_name: string | null }
type PaperlessRowCtx = {
  isAdmin: boolean
  /** Repair 56: the viewer's role (admin → receipt actions; administration → passive "ממתין להפקת חשבונית מס/קבלה"). */
  role: string | null
  /** Repair 50: the client + last-reminder stat of this event, for the "שלח תזכורת" row action */
  reminder: { clientId: string | null; today: string; stat?: { count: number; last: string | null } }
  link: PaperlessClientLink | null
  siblings: { amount: number | string; status: string; advance_applied?: number | string | null }[]
  serviceName: string | null
}
type RemainderRow = { id: string; deal: DealWithEvents; amountAgorot: number; description: string }
type Row = { kind: 'event'; event: EventWithTxn } | { kind: 'remainder'; remainder: RemainderRow }

const STATUS_LABEL: Record<BillingEventStatus, string> = {
  pending: 'ממתין',
  to_bill: 'לחיוב',
  billed: 'חויב',
  paid: 'שולם',
  cancelled: 'מבוטל',
}
// Green/emerald = paid (money received) only. billed = amber (awaiting
// payment); pending/to_bill = gray (not yet actionable).
const STATUS_BADGE: Record<BillingEventStatus, string> = {
  pending: 'bg-gray-50 text-gray-700 border-gray-200',
  to_bill: 'bg-gray-50 text-gray-700 border-gray-200',
  billed: 'bg-amber-50 text-amber-700 border-amber-200',
  paid: 'bg-emerald-50 text-emerald-700 border-emerald-300',
  cancelled: 'bg-red-50 text-red-700 border-red-200',
}

type DateFilterColumn = 'billing_date' | 'invoice_date' | 'due_date' | 'payment_date'
const DATE_FILTER_LABEL: Record<DateFilterColumn, string> = {
  billing_date: 'תאריך חיוב מתוכנן',
  invoice_date: 'תאריך הפקה',
  due_date: 'תאריך תשלום צפוי',
  payment_date: 'תאריך תשלום',
}

const formatCurrency = (n: number | null | undefined) => {
  if (n == null) return '—'
  return new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }).format(n)
}

// Repair 57 layout (replaces the Repair 29/30/36 width rules): a FIXED table layout with an explicit <colgroup>, so widths
// are deliberate and never depend on content. Two width sets: compact below 1700px (all 13 columns fit at 1440 —
// ≈ 1120px beside the w-64 sidebar — with תיאור ≥ ~7rem) and roomy from 1700px (Oren works at ~1900). תיאור has no
// width: it takes whatever is left; free space therefore goes to תיאור (and, in the roomy set, to לקוח).
// The table wrapper is the table's own scroll area (max height ≈ the viewport below the filters): the header row is
// sticky at its top and the totals row at its bottom. Below ~1430px it also scrolls sideways (min width 69rem) with
// checkbox + לקוח sticky on the right (RTL). (Sticking to the PAGE is not possible: Layout's <main> is overflow-y-auto
// but never scrolls itself — the document does.)
const COLS: { key: string; cls?: string }[] = [
  { key: 'chk', cls: 'w-9' },                                           // ☐ 2.25rem (fixed: the sticky offset below)
  { key: 'client', cls: 'w-[6.75rem] min-[1700px]:w-40' },                     // לקוח 7 → 10rem
  { key: 'service', cls: 'w-20 min-[1700px]:w-[5.5rem]' },       // שירות
  { key: 'description' },                                              // תיאור — flexible
  { key: 'amount', cls: 'w-20 min-[1700px]:w-[6.5rem]' },               // סכום
  { key: 'status', cls: 'w-20' },                                       // סטטוס — chip only
  { key: 'billing_date', cls: 'w-[4.5rem] min-[1700px]:w-[5.5rem]' },   // תאריך חיוב מתוכנן
  { key: 'invoice', cls: 'w-32 min-[1700px]:w-[8.5rem]' },              // מספר חשבון עסקה (+ one row of 24px icons)
  { key: 'invoice_date', cls: 'w-[5.25rem] min-[1700px]:w-[6.5rem]' },  // תאריך הפקה
  { key: 'sent', cls: 'w-14 min-[1700px]:w-16' },                        // נשלח ללקוח
  { key: 'due_date', cls: 'w-[4.75rem] min-[1700px]:w-[5.5rem]' },      // תאריך תשלום צפוי
  { key: 'receipt', cls: 'w-28 min-[1700px]:w-[7.5rem]' },              // מספר חשבונית מס קבלה
  { key: 'payment_date', cls: 'w-[5.75rem] min-[1700px]:w-[7.5rem]' },  // תאריך תשלום (incl. the card-edge breathing room)
]
// One padding + one vertical alignment for every cell; the outer edge cells get extra room from the card edge.
const CELL = 'px-1.5 py-2 align-middle whitespace-normal'
const CELL_DOC = 'px-1 py-2 align-middle whitespace-normal' // the two document cells: room for 5 × 24px icons
const CELL_EDGE = 'pl-4' // last column (left edge in RTL)
// Headers wrap to two lines (text unchanged, only wrapped), bottom-aligned, right-aligned; tinted + sticky (see above).
const HEAD = 'px-1.5 whitespace-normal leading-tight h-auto py-2 align-bottom text-right bg-purple-50 sticky top-0 z-20'
const STICKY_CHK = 'sticky right-0 z-10'
const STICKY_CLIENT = 'sticky right-9 z-10'
const STICKY_HEAD = 'sticky z-30' // header cells that are also sticky on the right
const stickyBg = (selected: boolean) => (selected ? 'bg-purple-50' : 'bg-background group-hover:bg-purple-50/60')
const ROW = 'group h-[4.25rem] border-b border-gray-100 hover:bg-purple-50/40'
const EMPTY_DASH = <span className="text-muted-foreground/60">—</span>

// Repair 57: compact inline inputs. Empty + editable = a quiet dashed box with "—"; filled = a subtle border; disabled
// empty = just "—". Behaviour (value / onChange / onBlur save, disabled, title) is exactly what the caller passes.
const inlineInputCls = (empty: boolean, disabled: boolean) => cn(
  'h-8 w-full px-1.5 text-xs tabular-nums shadow-none placeholder:text-muted-foreground/60',
  empty ? 'border-dashed border-gray-200 bg-transparent' : 'border-gray-200 bg-white',
  disabled && empty && 'border-transparent',
  !disabled && 'hover:border-purple-300',
)

/**
 * Repair 57: a date input that SHOWS dd/MM/yy (or a quiet "—") and turns into the same native date input on focus.
 * The real <input type="date"> is always there (transparent while not focused) so a click / Tab focuses it exactly as
 * before; while focused it widens to the full dd/mm/yyyy editor (7.5rem, anchored to the cell's left edge so it never
 * leaves the table). value / onChange / onBlur are untouched — every validation, autosave and rollback stays the caller's.
 */
function InlineDate({ value, onChange, onBlur, disabled, title, label, testId }: {
  label: string
  value: string
  onChange: (v: string) => void
  onBlur: () => void
  disabled: boolean
  title?: string
  testId: string
}) {
  const [editing, setEditing] = useState(false)
  const shown = value ? formatDate(value) : ''
  return (
    <div className="relative h-8 w-full" title={title} data-testid={testId}>
      <div
        aria-hidden
        dir="ltr"
        className={cn(
          'flex h-8 w-full items-center justify-end rounded-md border px-1.5 text-xs tabular-nums',
          shown ? 'border-gray-200 bg-white text-foreground' : 'border-dashed border-gray-200 text-muted-foreground/60',
          disabled && (shown ? 'border-transparent bg-transparent text-muted-foreground' : 'border-transparent'),
          editing && 'invisible',
        )}
        data-testid={testId + '-display'}
      >
        {shown || '—'}
      </div>
      <DateInput
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setEditing(true)}
        onBlur={() => { setEditing(false); onBlur() }}
        disabled={disabled}
        title={title}
        aria-label={label}
        data-testid={testId + '-input'}
        className={cn(
          'absolute left-0 top-0 h-8 min-w-0 px-1 text-xs',
          editing ? 'z-20 w-[7.5rem] bg-white opacity-100 shadow-sm' : 'w-full cursor-pointer opacity-0 disabled:opacity-0',
          disabled && 'cursor-default',
        )}
      />
    </div>
  )
}

export default function BillingReports() {
  const [searchParams, setSearchParams] = useSearchParams()
  const param = (k: string) => searchParams.get(k) ?? ''
  const setParam = (k: string, v: string | null) =>
    setSearchParams((prev) => {
      const n = new URLSearchParams(prev)
      if (v == null || v === '') n.delete(k); else n.set(k, v)
      return n
    }, { replace: true })
  const clientId = param('client') || null
  // Repair 36: "טרם נשלחו ללקוח" — invoices that should already have gone out (isUnsentInvoiceDue).
  const unsentOnly = param('unsent') === '1'
  // Repair 47: "עסקאות שנפלו" — only events of deals with placement_status = 'not_completed', cancelled ones included.
  const fallenOnly = param('fallen') === '1'
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const billBuckets = useMemo(() => new Set(param('bill').split(',').filter(Boolean)), [searchParams])
  const toggleBucket = (b: string) => {
    const n = new Set(billBuckets)
    if (n.has(b)) n.delete(b); else n.add(b)
    setParam('bill', Array.from(n).join(','))
  }
  const [dateFilterColumn, setDateFilterColumn] = useState<DateFilterColumn>('due_date')
  const [dateFrom, setDateFrom] = useState<string>('')
  const [dateTo, setDateTo] = useState<string>('')
  const [serviceTypeFilter, setServiceTypeFilter] = useState<string>('all')
  const [searchInput, setSearchInput] = useState('')
  const [searchDebounced, setSearchDebounced] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [sort, setSort] = useState<SortState>({ key: 'due_date', dir: 'desc' })
  const [forecastOpen, setForecastOpen] = useState(false)
  const [openDeal, setOpenDeal] = useState<DealWithEvents | null>(null)
  const toggleSort = (key: string) => setSort((prev) => toggleSortKey(prev, key))
  const { profile } = useAuth()
  const isAdmin = profile?.role === 'admin'

  useEffect(() => {
    const t = setTimeout(() => setSearchDebounced(searchInput.trim().toLowerCase()), 200)
    return () => clearTimeout(t)
  }, [searchInput])

  const { data: serviceTypes = [] } = useQuery<ServiceType[]>({
    queryKey: ['service_types'],
    queryFn: async () => {
      const { data, error } = await supabase.from('service_types').select('*').order('display_order', { ascending: true })
      if (error) throw error
      return data as ServiceType[]
    },
  })

  // The status condition lives client-side (BILL_BUCKETS, shared with
  // Transactions); the server only skips cancelled events unless מבוטל is selected.
  const includeCancelled = billBuckets.has('cancelled') || fallenOnly
  const { data: rawEvents = [], refetch, isLoading: eventsLoading, isError: eventsError } = useQuery<EventWithTxn[]>({
    queryKey: ['billing_events_dashboard', clientId, includeCancelled, fallenOnly, dateFilterColumn, dateFrom, dateTo, serviceTypeFilter],
    queryFn: async () => {
      let q = supabase
        .from('billing_events')
        .select('*, transactions!inner(client_name, client_id, service_type, service_type_id, needs_approval, approved_at, custom_fields, placement_status, placement_status_date, work_start_date, warranty_end_date, clients(payment_split_json, warranty_days))')
        .order('billing_date', { ascending: true })
      if (clientId) q = q.eq('transactions.client_id', clientId)
      if (!includeCancelled) q = q.neq('status', 'cancelled')
      if (dateFrom) q = q.gte(dateFilterColumn, dateFrom)
      if (dateTo) q = q.lte(dateFilterColumn, dateTo)
      if (serviceTypeFilter !== 'all') q = q.eq('transactions.service_type', serviceTypeFilter)
      if (fallenOnly) q = q.eq('transactions.placement_status', 'not_completed')
      const { data, error } = await q
      if (error) throw error
      return (data ?? []) as EventWithTxn[]
    },
  })

  // Deals + their events, for the ungenerated-remainder virtual rows.
  const { data: deals = [], refetch: refetchDeals, isLoading: dealsLoading, isError: dealsError } = useQuery<DealWithEvents[]>({
    queryKey: ['billing_reports_deals', clientId, serviceTypeFilter],
    queryFn: async () => {
      let q = supabase.from('transactions').select('*, billing_events(amount, status, advance_applied, description, invoice_number, paperless_issue_status)')
      if (clientId) q = q.eq('client_id', clientId)
      if (serviceTypeFilter !== 'all') q = q.eq('service_type', serviceTypeFilter)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []) as DealWithEvents[]
    },
  })

  // Repair 45: Paperless card per console client (admin only) — for the "הפק חשבון עסקה" eligibility.
  const { data: clientLinks = [] } = useQuery<PaperlessClientLink[]>({
    queryKey: ['clients_paperless_links'],
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase.from('clients').select('id, name, company_id, paperless_client_id, paperless_client_name')
      if (error) throw error
      return (data ?? []) as PaperlessClientLink[]
    },
  })
  const linkByClient = useMemo(() => new Map(clientLinks.map((c) => [c.id, c])), [clientLinks])
  const dealById = useMemo(() => new Map(deals.map((d) => [d.id, d])), [deals])
  const serviceNameById = useMemo(() => new Map(serviceTypes.map((t) => [t.id, t.name])), [serviceTypes])
  const { data: reminderStats } = useReminderStats(isAdmin)
  const paperlessCtx = (e: EventWithTxn): PaperlessRowCtx => ({
    isAdmin,
    role: profile?.role ?? null,
    reminder: { clientId: e.transactions.client_id ?? null, today, stat: reminderStats?.get(e.id) },
    link: e.transactions.client_id ? linkByClient.get(e.transactions.client_id) ?? null : null,
    siblings: dealById.get(e.transaction_id)?.billing_events ?? [],
    serviceName: e.transactions.service_type_id ? serviceNameById.get(e.transactions.service_type_id) ?? null : null,
  })

  // Repair 83: the recommended send date (= the planned billing_date) of an UN-INVOICED גיוס placement event — its
  // tooltip explains the date (agreement / 10 days before the guarantee ends). The deal's own events tell whether an
  // advance occupies index 1; without them (deal not loaded yet) no tooltip rather than a wrong one.
  const sendPlanFor = (e: EventWithTxn): SplitSendPlan | null => {
    if (e.invoice_number || e.receipt_number || e.status === 'cancelled') return null
    const deal = dealById.get(e.transaction_id)
    if (!deal) return null
    const svc = (e.transactions.service_type_id && serviceNameById.get(e.transactions.service_type_id)) || e.transactions.service_type || ''
    const hasAdvance = deal.billing_events.some((x) => Number(x.advance_applied ?? 0) > 0 || /מקדמה/.test(String((x as { description?: string | null }).description ?? '')))
    const siblings = hasAdvance ? [{ event_index: 1, advance_applied: 1, description: 'מקדמה', status: 'pending' as const }] : []
    return eventSendPlan(e, siblings, { work_start_date: e.transactions.work_start_date ?? null, warranty_end_date: e.transactions.warranty_end_date ?? null },
      e.transactions.clients?.payment_split_json, e.transactions.clients?.warranty_days, isGiyusName(svc))
  }

  // Repair 41: open the full deal from a billing-event row. The deal is normally
  // already in `deals` (same client/service filters, no date filter); if not
  // (still loading), fetch it by id. Throws a Hebrew message on failure — the
  // row shows it inline.
  const openDealForEvent = async (event: EventWithTxn) => {
    const known = deals.find((d) => d.id === event.transaction_id)
    if (known) {
      setOpenDeal(known)
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'AbortError')), 10000)
    try {
      const { data, error } = await supabase
        .from('transactions')
        .select('*, billing_events(amount, status, advance_applied, description, invoice_number, paperless_issue_status)')
        .eq('id', event.transaction_id)
        .abortSignal(controller.signal)
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('not found')
      setOpenDeal(data as DealWithEvents)
    } catch (err) {
      console.error('openDealForEvent error:', err)
      throw new Error('לא ניתן לפתוח את העסקה — נסה שוב')
    } finally {
      clearTimeout(timer)
    }
  }

  const today = jerusalemYearMonth().today
  const dateRangeActive = !!(dateFrom || dateTo)

  const eventRows = useMemo(() => {
    const byBucket = (e: EventWithTxn) =>
      billBuckets.size === 0
        ? fallenOnly || e.status !== 'cancelled'
        : BILL_BUCKETS.some((b) => billBuckets.has(b.key) && b.match(e, today))
    const rows = rawEvents.filter((e) => !fallenOnly || isFallenDeal(e.transactions)).filter(byBucket).filter((e) => !unsentOnly || isUnsentInvoiceDue(e, today))
    if (!searchDebounced) return rows
    return rows.filter((e) => {
      const haystack = [
        e.transactions.client_name,
        e.description,
        e.invoice_number,
        e.receipt_number,
        e.transactions.service_type,
      ]
        .filter(Boolean)
        .map((s) => String(s).toLowerCase())
      return haystack.some((s) => s.includes(searchDebounced))
    })
  }, [rawEvents, billBuckets, today, searchDebounced, unsentOnly, fallenOnly])

  const remainderRows = useMemo<RemainderRow[]>(() => {
    // A virtual row has no dates, so it can never satisfy a date-range filter,
    // and it only belongs to the טרם חויב bucket.
    if (dateRangeActive) return []
    if (fallenOnly) return [] // Repair 47: a fallen deal never has a remainder
    if (unsentOnly) return [] // a remainder has no invoice, so it can never be an unsent one
    if (billBuckets.size > 0 && !billBuckets.has('not_billed')) return []
    const rows: RemainderRow[] = []
    const stName = new Map(serviceTypes.map((t) => [t.id, t.name]))
    for (const d of deals) {
      // Repair 66: an unfilled position's remainder is "בתהליך גיוס" (cash flow), never a "טרם חויב" row
      const amountAgorot = billableRemainderAgorot(d, d.billing_events ?? [], d.service_type_id ? stName.get(d.service_type_id) ?? null : null)
      if (amountAgorot <= 0) continue
      const what = [d.position_name, d.candidate_name].filter(Boolean).join(' · ')
      const period = d.period_start ? formatDate(d.period_start) + (d.period_end ? '–' + formatDate(d.period_end) : '') : ''
      const description = ['יתרה שטרם נוצר לה חיוב', what || period].filter(Boolean).join(' · ')
      rows.push({ id: 'rem:' + d.id, deal: d, amountAgorot, description })
    }
    if (!searchDebounced) return rows
    return rows.filter((r) =>
      [r.deal.client_name, r.description, r.deal.service_type]
        .filter(Boolean)
        .some((s) => String(s).toLowerCase().includes(searchDebounced)),
    )
  }, [deals, serviceTypes, dateRangeActive, billBuckets, searchDebounced, unsentOnly, fallenOnly])

  const getRowSortValue = (r: Row, key: string): unknown => {
    if (r.kind === 'remainder') {
      switch (key) {
        case 'client_name': return r.remainder.deal.client_name
        case 'amount': return fromAgorot(r.remainder.amountAgorot)
        case 'description': return r.remainder.description
        case 'status': return 'pending'
        default: return null // every date sorts last
      }
    }
    const e = r.event
    switch (key) {
      case 'client_name': return e.transactions.client_name
      case 'amount': return Number(e.amount)
      default: return (e as Record<string, unknown>)[key] // description, billing_date, invoice_date, due_date, payment_date, status
    }
  }

  const sortedRows = useMemo(() => {
    const arr: Row[] = [
      ...eventRows.map((event): Row => ({ kind: 'event', event })),
      ...remainderRows.map((remainder): Row => ({ kind: 'remainder', remainder })),
    ]
    arr.sort((a, b) => compareBySort(a, b, sort, getRowSortValue))
    return arr
  }, [eventRows, remainderRows, sort])

  // Selection (client export) covers approved events only — never virtual rows,
  // never events of a deal still awaiting approval.
  const selectableEvents = useMemo(
    () => eventRows.filter((e) => !e.transactions.needs_approval || !!e.transactions.approved_at),
    [eventRows],
  )
  const selectedEvents = useMemo(
    () => selectableEvents.filter((e) => selectedIds.has(e.id)),
    [selectableEvents, selectedIds],
  )
  const uniqueClients = useMemo(
    () => new Set(selectedEvents.map((e) => e.transactions.client_name ?? '')).size,
    [selectedEvents],
  )

  const allVisibleSelected =
    selectableEvents.length > 0 && selectableEvents.every((e) => selectedIds.has(e.id))

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(selectableEvents.map((e) => e.id)))
    }
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // Repair 44: "דוח חיוב ללקוח" — fresh from the DB on every click, printed via the browser (Save as PDF).
  const [reportBusy, setReportBusy] = useState(false)
  const [reportError, setReportError] = useState<string | null>(null)
  // Repair 51: "הורד PDF" — the same selection as a real PDF file (jsPDF), no print window.
  const handleBillingReportPdf = async () => {
    if (selectedEvents.length === 0 || uniqueClients !== 1 || reportBusy) return
    setReportBusy(true)
    setReportError(null)
    const err = await downloadBillingReport(selectedEvents)
    if (err) setReportError(err)
    setReportBusy(false)
  }
  const handleBillingReport = async () => {
    if (selectedEvents.length === 0 || uniqueClients !== 1 || reportBusy) return
    setReportBusy(true)
    setReportError(null)
    try {
      const data = await loadBillingReport(selectedEvents)
      if (!openBillingReportWindow(data)) setReportError('הדפדפן חסם את חלון ההדפסה — אפשר חלונות קופצים ונסה שוב')
    } catch {
      setReportError('לא ניתן להפיק את דוח החיוב כרגע — נסה שוב')
    } finally {
      setReportBusy(false)
    }
  }

  // Totals — three buckets that sum to the screen (§3.4), from the currently
  // visible rows, in integer agorot. Virtual remainder rows are טרם חויב, so
  // טרם חויב + ממתין לתשלום + שולם = סה"כ holds for whatever is visible.
  const totals = useMemo(() => {
    let notBilled = 0, awaitingNotYetDue = 0, awaitingOverdue = 0, paid = 0
    for (const e of eventRows) {
      const amount = toAgorot(e.amount)
      if (e.status === 'pending' || e.status === 'to_bill') notBilled += amount
      else if (e.status === 'billed') {
        if (isOverduePayment(e, today)) awaitingOverdue += amount
        else awaitingNotYetDue += amount
      } else if (e.status === 'paid') paid += amount
    }
    for (const r of remainderRows) notBilled += r.amountAgorot
    const awaitingPayment = awaitingNotYetDue + awaitingOverdue
    return {
      notBilled: fromAgorot(notBilled),
      awaitingPayment: fromAgorot(awaitingPayment),
      awaitingNotYetDue: fromAgorot(awaitingNotYetDue),
      awaitingOverdue: fromAgorot(awaitingOverdue),
      paid: fromAgorot(paid),
      total: fromAgorot(notBilled + awaitingPayment + paid),
    }
  }, [eventRows, remainderRows, today])

  // Repair 47 (fallen mode only): what was billed / collected vs. what the fall cancelled.
  const fallenTotals = useMemo(() => {
    let billed = 0, lost = 0
    for (const e of eventRows) {
      const a = toAgorot(e.amount)
      if (e.status !== 'cancelled') billed += a
      else if (e.cancelled_reason === 'placement_not_completed') lost += a
    }
    return { billed: fromAgorot(billed), lost: fromAgorot(lost) }
  }, [eventRows])

  const rowCount = sortedRows.length
  const loading = eventsLoading || dealsLoading
  const failed = eventsError || dealsError

  return (
    <div dir="rtl" className="p-6 space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <FileText className="w-6 h-6 text-purple-600" />
          <h1 className="text-2xl font-bold text-purple-900">דוחות חיוב</h1>
        </div>
        <Button
          variant="outline"
          onClick={() => setForecastOpen(true)}
          className="border-purple-300 text-purple-700 hover:bg-purple-50"
        >
          <Receipt className="w-4 h-4 ml-1" />
          דוח צפי גבייה
        </Button>
      </div>

      {/* overflow-visible: Card clips its children (overflow-hidden), which cut the
          client picker's dropdown down to an empty sliver (Repair 29). */}
      <Card className="p-4 overflow-visible">
        <div className="flex items-center gap-2 flex-wrap">
          {/* Search — takes all remaining space */}
          <div className="relative flex-1 min-w-52">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="חפש בתיאור / חשבונית / קבלה / לקוח..."
              className="border-purple-200 focus-visible:ring-purple-400 pr-9 pl-9"
              dir="rtl"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 rounded-full bg-muted/60 text-muted-foreground hover:text-foreground hover:bg-muted flex items-center justify-center"
                aria-label="נקה"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {/* Client picker */}
          <div className="w-56 shrink-0" data-testid="client-filter">
            <ClientPicker
              value={clientId}
              onChange={(id) => setParam('client', id)}
              allSentinelLabel="כל הלקוחות"
              placeholder="כל הלקוחות"
              popoverClassName="min-w-[16rem] max-h-72"
              compact
            />
          </div>

          {/* Date filter column selector */}
          <Select value={dateFilterColumn} onValueChange={(v) => setDateFilterColumn((v as DateFilterColumn) ?? 'due_date')}>
            <SelectTrigger className="w-36 shrink-0">
              <span className="text-sm truncate">סנן לפי: {DATE_FILTER_LABEL[dateFilterColumn]}</span>
            </SelectTrigger>
            <SelectContent>
              {(['billing_date', 'invoice_date', 'due_date', 'payment_date'] as DateFilterColumn[]).map((col) => (
                <SelectItem key={col} value={col}>{DATE_FILTER_LABEL[col]}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* From date */}
          <DateInput
            className="w-36 shrink-0"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            placeholder="מתאריך"
          />

          {/* To date */}
          <DateInput
            className="w-36 shrink-0"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            placeholder="עד תאריך"
          />

          {/* Service type */}
          <Select value={serviceTypeFilter} onValueChange={(v) => setServiceTypeFilter(v ?? 'all')}>
            <SelectTrigger className="w-32 shrink-0">
              <span className="text-sm truncate">
                {serviceTypeFilter === 'all' ? 'סוג שירות' : serviceTypeFilter}
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">הכל</SelectItem>
              {serviceTypes.map((st) => (<SelectItem key={st.id} value={st.name}>{st.name}</SelectItem>))}
              {/* The hours service is a real service_types row since Repair 25; this
                  fallback only shows if it has not been seeded yet. The filter matches
                  transactions.service_type by NAME, so the constant is the value. */}
              {!serviceTypes.some((st) => st.name === HOURS_SERVICE_NAME) && (
                <SelectItem value={HOURS_SERVICE_NAME}>{HOURS_SERVICE_NAME}</SelectItem>
              )}
            </SelectContent>
          </Select>

          {/* Repair 36: invoices that should already have been sent to the client */}
          <Button
            type="button"
            variant={unsentOnly ? 'default' : 'outline'}
            size="sm"
            aria-pressed={unsentOnly}
            data-testid="unsent-filter"
            onClick={() => setParam('unsent', unsentOnly ? null : '1')}
            className={cn('shrink-0 h-8', unsentOnly ? 'bg-purple-600 hover:bg-purple-700 text-white' : 'border-purple-300 text-purple-700 hover:bg-purple-50')}
          >
            טרם נשלחו ללקוח
          </Button>

          {/* Repair 47: deals whose placement did not complete (with their cancelled events) */}
          <Button
            type="button"
            variant={fallenOnly ? 'default' : 'outline'}
            size="sm"
            aria-pressed={fallenOnly}
            data-testid="fallen-filter"
            onClick={() => setParam('fallen', fallenOnly ? null : '1')}
            className={cn('shrink-0 h-8', fallenOnly ? 'bg-purple-600 hover:bg-purple-700 text-white' : 'border-purple-300 text-purple-700 hover:bg-purple-50')}
          >
            עסקאות שנפלו
          </Button>
        </div>
      </Card>

      {selectedIds.size > 0 && (
        <div className="flex items-center gap-3 p-3 bg-purple-50 border border-purple-200 rounded-lg">
          <span className="text-sm text-purple-800 font-medium">
            {selectedIds.size} פריטים נבחרו
          </span>
          <Button
            size="sm"
            disabled={uniqueClients > 1 || uniqueClients === 0 || reportBusy}
            data-testid="billing-report-btn"
            onClick={handleBillingReport}
            className="bg-purple-600 hover:bg-purple-700 text-white"
            title={uniqueClients > 1 ? 'ניתן לייצא ללקוח אחד בלבד' : ''}
          >
            <FileText className="w-4 h-4 ml-1" />
            דוח חיוב ללקוח
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={uniqueClients > 1 || uniqueClients === 0 || reportBusy}
            data-testid="billing-report-pdf-btn"
            onClick={handleBillingReportPdf}
            className="border-purple-300 text-purple-700 hover:bg-purple-50"
            title={uniqueClients > 1 ? 'ניתן לייצא ללקוח אחד בלבד' : 'הורד את הדוח כקובץ PDF'}
          >
            <Download className="w-4 h-4 ml-1" />
            {reportBusy ? 'מכין…' : 'הורד PDF'}
          </Button>
          {uniqueClients > 1 && (
            <span className="text-xs text-amber-700">ניתן לייצא ללקוח אחד בלבד</span>
          )}
          {reportError && <span className="text-xs text-red-700" data-testid="billing-report-error">{reportError}</span>}
          <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
            נקה בחירה
          </Button>
        </div>
      )}

      <Card>
        {failed ? (
          <div className="p-8 text-center text-destructive" data-testid="billing-error">שגיאה בטעינת החיובים</div>
        ) : loading ? (
          <div className="p-8 text-center text-muted-foreground">טוען...</div>
        ) : rowCount === 0 ? (
          <div className="p-8 text-center text-muted-foreground">אין חיובים להצגה</div>
        ) : (
          <div data-slot="table-container" className="relative w-full overflow-auto max-h-[max(24rem,calc(100dvh-15rem))]" data-testid="billing-table-wrap">
          <table data-slot="table" className="w-full min-w-[69rem] table-fixed caption-bottom text-sm" data-testid="billing-table">
            <colgroup>
              {COLS.map((c) => <col key={c.key} className={c.cls} />)}
            </colgroup>
            <TableHeader>
              <TableRow className="hover:bg-transparent border-purple-100">
                <TableHead className={cn(HEAD, 'text-center', STICKY_CHK, STICKY_HEAD, 'right-0')}>
                  <input
                    type="checkbox"
                    aria-label="בחר הכל"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                  />
                </TableHead>
                <SortableHead col="client_name" label="לקוח" sort={sort} onToggle={toggleSort} className={cn(HEAD, STICKY_CLIENT, STICKY_HEAD, 'right-9')} />
                <TableHead className={cn(HEAD, 'text-purple-800')}>שירות</TableHead>
                <SortableHead col="description" label="תיאור" sort={sort} onToggle={toggleSort} className={HEAD} />
                <SortableHead col="amount" label="סכום" sort={sort} onToggle={toggleSort} className={HEAD} />
                <TableHead className={cn(HEAD, 'text-center text-purple-800 font-semibold')}>
                  <span className="inline-flex items-center justify-center gap-1">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 cursor-pointer select-none hover:text-purple-600"
                      onClick={() => toggleSort('status')}
                      data-testid="status-sort"
                    >
                      סטטוס
                      <span className="text-[10px] text-muted-foreground">
                        {sort.key === 'status' ? (sort.dir === 'asc' ? '↑' : '↓') : '↕'}
                      </span>
                    </button>
                    <Popover>
                      <PopoverTrigger
                        className="inline-flex items-center gap-1 hover:text-purple-600"
                        data-testid="status-filter-trigger"
                        aria-label="סינון לפי סטטוס"
                      >
                        <Filter className={cn('h-3.5 w-3.5', billBuckets.size > 0 && 'fill-purple-600 text-purple-600')} />
                        {billBuckets.size > 0 && (
                          <span className="rounded-full bg-purple-600 px-1.5 text-[10px] leading-4 text-white">{billBuckets.size}</span>
                        )}
                      </PopoverTrigger>
                      <PopoverContent align="start" className="w-56" dir="rtl">
                        {BILL_BUCKETS.map((b) => (
                          <label key={b.key} className="flex items-center gap-2 text-sm cursor-pointer font-normal">
                            <Checkbox checked={billBuckets.has(b.key)} onCheckedChange={() => toggleBucket(b.key)} data-testid={`status-${b.key}`} />
                            {b.label}
                          </label>
                        ))}
                        <Button size="sm" variant="outline" disabled={billBuckets.size === 0} onClick={() => setParam('bill', null)}>נקה</Button>
                      </PopoverContent>
                    </Popover>
                  </span>
                </TableHead>
                <SortableHead col="billing_date" label="תאריך חיוב מתוכנן" sort={sort} onToggle={toggleSort} className={HEAD} />
                <TableHead className={cn(HEAD, 'text-purple-800')}>מספר חשבון עסקה</TableHead>
                <SortableHead col="invoice_date" label="תאריך הפקה" sort={sort} onToggle={toggleSort} className={HEAD} />
                <TableHead className={cn(HEAD, 'text-center text-purple-800')} data-testid="sent-head">נשלח ללקוח</TableHead>
                <SortableHead col="due_date" label="תאריך תשלום צפוי" sort={sort} onToggle={toggleSort} className={HEAD} />
                <TableHead className={cn(HEAD, 'text-purple-800')}>מספר חשבונית מס קבלה</TableHead>
                <SortableHead col="payment_date" label="תאריך תשלום" sort={sort} onToggle={toggleSort} className={cn(HEAD, CELL_EDGE)} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {sortedRows.map((r) =>
                r.kind === 'event' ? (
                  <BillingEventDashRow
                    key={r.event.id}
                    event={r.event}
                    today={today}
                    onChanged={() => refetch()}
                    selected={selectedIds.has(r.event.id)}
                    onToggleSelect={() => toggleSelect(r.event.id)}
                    onOpenDeal={() => openDealForEvent(r.event)}
                    paperless={paperlessCtx(r.event)}
                    sendPlan={sendPlanFor(r.event)}
                  />
                ) : (
                  <RemainderDashRow
                    key={r.remainder.id}
                    row={r.remainder}
                    onOpen={() => setOpenDeal(r.remainder.deal)}
                  />
                ),
              )}
            </TableBody>
            {/* Repair 57: the totals footer sits on the table's own columns — סה"כ under סכום, the buckets under the rest. */}
            <tfoot className="sticky bottom-0 z-20 bg-purple-50 text-sm shadow-[0_-1px_0_0_var(--color-purple-100)]" data-testid="billing-totals">
              <tr>
                <td colSpan={4} className={cn(CELL, 'text-left font-medium text-muted-foreground')}>סה&quot;כ:</td>
                <td className={cn(CELL, 'text-left tabular-nums whitespace-nowrap')} dir="rtl">
                  <span className="font-bold" data-testid="total-all">{formatCurrency(totals.total)}</span>
                </td>
                <td colSpan={8} className={cn(CELL, CELL_EDGE)}>
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
                    <span className="inline-flex items-center gap-2">
                      <span className="text-gray-600">טרם חויב:</span>
                      <span className="font-semibold text-gray-700 tabular-nums" data-testid="total-not-billed">{formatCurrency(totals.notBilled)}</span>
                    </span>
                    <span className="inline-flex items-center gap-2">
                      <span className="text-amber-700">ממתין לתשלום:</span>
                      <span className="font-semibold text-amber-700 tabular-nums">
                        {formatCurrency(totals.awaitingPayment)}
                        <span className="font-normal text-xs text-muted-foreground mr-1">
                          (בפירעון {formatCurrency(totals.awaitingNotYetDue)} · <span className="text-red-600">באיחור {formatCurrency(totals.awaitingOverdue)}</span>)
                        </span>
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-2">
                      <span className="text-emerald-700">שולם:</span>
                      <span className="font-semibold text-emerald-700 tabular-nums">{formatCurrency(totals.paid)}</span>
                    </span>
                  </div>
                </td>
              </tr>
            </tfoot>
          </table>
          </div>
        )}

        {!failed && !loading && rowCount > 0 && fallenOnly && (
          <div className="flex items-center gap-8 flex-wrap px-4 py-3 border-t bg-red-50/40 text-sm" data-testid="fallen-totals">
            <div className="flex items-center gap-4">
              <span className="text-gray-600">חויב / נגבה:</span>
              <span className="font-semibold" data-testid="fallen-billed">{formatCurrency(fallenTotals.billed)}</span>
            </div>
            <div className="flex items-center gap-4">
              <span className="text-red-700">בוטל בעקבות נפילה:</span>
              <span className="font-semibold text-red-700" data-testid="fallen-lost">{formatCurrency(fallenTotals.lost)}</span>
            </div>
          </div>
        )}
      </Card>

      <CollectionForecastDialog open={forecastOpen} onOpenChange={setForecastOpen} />

      {/* Opens a deal from a virtual remainder row — events are generated there. */}
      <TransactionDialog
        open={!!openDeal}
        onOpenChange={(o) => {
          if (!o) {
            setOpenDeal(null)
            // Refetch, then drop selected ids whose event no longer exists
            // (e.g. deleted inside the deal) so bulk actions never see a stale id.
            void refetch().then((res) => {
              const live = res.data
              if (!live) return
              const ids = new Set(live.map((e) => e.id))
              setSelectedIds((prev) => {
                let changed = false
                const next = new Set<string>()
                prev.forEach((id) => (ids.has(id) ? next.add(id) : (changed = true)))
                return changed ? next : prev
              })
            })
            void refetchDeals()
          }
        }}
        editing={openDeal}
      />
    </div>
  )
}

function RemainderDashRow({ row, onOpen }: { row: RemainderRow; onOpen: () => void }) {
  const { deal } = row
  const unapproved = deal.needs_approval && !deal.approved_at
  return (
    <TableRow
      className={cn(ROW, 'cursor-pointer')}
      onClick={onOpen}
      data-testid="remainder-row"
      title="פתח את העסקה — שם ניתן להפיק את החיובים"
    >
      <TableCell className={cn(CELL, STICKY_CHK, stickyBg(false))} />
      <TableCell className={cn(CELL, 'font-medium', STICKY_CLIENT, stickyBg(false))}>
        <div className="line-clamp-2 break-words whitespace-normal leading-tight text-purple-700 group-hover:underline" title={deal.client_name}>{deal.client_name}</div>
      </TableCell>
      <TableCell className={cn(CELL, 'text-xs leading-tight')}><div className="line-clamp-2 break-words" title={deal.service_type || undefined}>{deal.service_type || '—'}</div></TableCell>
      <TableCell className={cn(CELL, 'text-xs leading-tight')}>
        <div className="line-clamp-2" title={row.description}>{row.description}</div>
      </TableCell>
      <TableCell className={cn(CELL, 'text-left tabular-nums whitespace-nowrap')}>{formatCurrency(fromAgorot(row.amountAgorot))}</TableCell>
      <TableCell className={cn(CELL, 'text-center')}>
        <div className="flex flex-col items-center gap-1">
          <Badge variant="outline" className={`${STATUS_BADGE.pending} text-xs whitespace-nowrap`}>טרם חויב</Badge>
          {unapproved && (
            <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 text-[10px] whitespace-nowrap">ממתין לאישור</Badge>
          )}
        </div>
      </TableCell>
      {Array.from({ length: 7 }).map((_, i) => (
        <TableCell key={i} className={cn(CELL, i === 3 && 'text-center', i === 6 && CELL_EDGE)}>{EMPTY_DASH}</TableCell>
      ))}
    </TableRow>
  )
}

// Repair 56 — the payment date of an invoiced row can be entered before the receipt (the money arrived → issue the
// חשבונית מס/קבלה). Rows without a חשבון עסקה keep the old rule (only with a receipt number).
const RECEIPT_LOCKED_TITLE = 'חשבונית המס/קבלה מקושרת מפייפרלס — לשינוי השתמש ב"בטל קישור"'
const isReceiptLocked = (e: { paperless_receipt_status?: string | null }) =>
  e.paperless_receipt_status === 'issued' || e.paperless_receipt_status === 'issuing' || e.paperless_receipt_status === 'unknown'
const paymentDateEditable = (e: { invoice_number: string | null; receipt_number: string | null; paperless_receipt_status?: string | null }) =>
  (!!e.receipt_number || !!e.invoice_number) && !isReceiptLocked(e)
const paymentDateTitle = (e: { invoice_number: string | null; receipt_number: string | null; paperless_receipt_status?: string | null }) =>
  isReceiptLocked(e) ? RECEIPT_LOCKED_TITLE : !e.receipt_number && !e.invoice_number ? 'יש להפיק חשבון עסקה תחילה' : undefined
/** Saving a payment date opens the receipt dialog ("מסמך המשך", Repair 61) for admin on an invoiced row with no receipt. */
const opensReceiptDialog = (role: string | null, e: { status: string; invoice_number: string | null; receipt_number: string | null }) =>
  role === 'admin' && e.status !== 'cancelled' && !!e.invoice_number && !e.receipt_number

function BillingEventDashRow({
  event,
  today,
  onChanged,
  selected,
  onToggleSelect,
  onOpenDeal,
  paperless,
  sendPlan = null,
}: {
  event: EventWithTxn
  today: string
  onChanged: () => void | Promise<unknown>
  selected: boolean
  onToggleSelect: () => void
  onOpenDeal: () => Promise<void>
  paperless: PaperlessRowCtx
  /** Repair 83: un-invoiced גיוס placement event → the recommended-send tooltip (+ the guarantee badge) */
  sendPlan?: SplitSendPlan | null
}) {
  const [opening, setOpening] = useState(false)
  const [invoice, setInvoice] = useState(event.invoice_number ?? '')
  const [invoiceDate, setInvoiceDate] = useState(event.invoice_date ?? '')
  const [paymentDate, setPaymentDate] = useState(event.payment_date ?? '')
  const [receipt, setReceipt] = useState(event.receipt_number ?? '')
  const [busy, setBusy] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  // Repair 56: bumped after a payment date is saved on an invoiced row → opens the receipt dialog ("מסמך המשך", Repair 61) (admin only).
  const [receiptSignal, setReceiptSignal] = useState(0)
  // Repair 36: optimistic "נשלח ללקוח" — an override shown until the refetch lands,
  // dropped (rolled back) if the save fails.
  const [sentOverride, setSentOverride] = useState<boolean | null>(null)
  const sent = sentOverride ?? event.invoice_sent

  useEffect(() => {
    setInvoice(event.invoice_number ?? '')
    setInvoiceDate(event.invoice_date ?? '')
    setPaymentDate(event.payment_date ?? '')
    setReceipt(event.receipt_number ?? '')
  }, [event.id, event.invoice_number, event.invoice_date, event.payment_date, event.receipt_number])

  // Repair 51: one-click PDF of THIS event's דוח חיוב ללקוח (admin + administration). Inline Hebrew error, nothing downloaded on failure.
  const downloadRowReport = async () => {
    if (busy === 'report') return
    setBusy('report'); setRowError(null)
    const err = await downloadBillingReport([event])
    if (err) setRowError(err)
    setBusy(null)
  }

  const openDealClick = async (e: React.MouseEvent) => {
    e.stopPropagation()
    if (opening) return
    setOpening(true)
    setRowError(null)
    try {
      await onOpenDeal()
    } catch (err) {
      setRowError(err instanceof Error ? err.message : 'לא ניתן לפתוח את העסקה — נסה שוב')
    } finally {
      setOpening(false)
    }
  }

  const transactionApproved = !event.transactions.needs_approval || !!event.transactions.approved_at
  const awaitingApprovalTitle = transactionApproved ? undefined : 'העסקה ממתינה לאישור — לא ניתן להפיק מסמכים'
  // Repair 51 "הורד דוח" — Repair 57: an icon in the row's one line of actions (tooltip + aria-label carry the text).
  const reportBtn = (
    <Button
      type="button" size="sm" variant="ghost"
      disabled={!transactionApproved || busy === 'report'}
      title={transactionApproved ? 'הורד דוח חיוב ללקוח (PDF)' : awaitingApprovalTitle}
      aria-label="הורד דוח" data-testid="row-report-download-btn"
      onClick={() => void downloadRowReport()}
      className="h-6 w-6 px-0 text-purple-700 hover:bg-purple-50"
    >
      <Download className={cn('h-3.5 w-3.5', busy === 'report' && 'animate-pulse')} />
    </Button>
  )

  // Repair 17: the ONLY status-computation + document-pairing logic lives in
  // buildBillingEventPatch — never set status or a paired date/number here.
  const saveField = async (field: EditableBillingField, value: string): Promise<boolean> => {
    setBusy(field)
    setRowError(null)
    const patch = buildBillingEventPatch(event, field, value, transactionApproved)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'AbortError')), 10000)
    try {
      const { error } = await supabase.from('billing_events').update(patch).eq('id', event.id).abortSignal(controller.signal)
      if (error) throw error
      onChanged()
      return true
    } catch (err) {
      console.error('BillingEventDashRow save error:', err)
      const isTimeout = err instanceof DOMException && err.name === 'AbortError'
      setRowError(isTimeout ? 'פג זמן — נסה שנית' : 'שגיאה בשמירה')
      return false
    } finally {
      clearTimeout(timer)
      setBusy(null)
    }
  }

  const toggleSent = async (next: boolean) => {
    setSentOverride(next)
    setBusy('invoice_sent')
    setRowError(null)
    const patch = buildBillingEventPatch(event, 'invoice_sent', next, transactionApproved)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'AbortError')), 10000)
    try {
      const { error } = await supabase.from('billing_events').update(patch).eq('id', event.id).abortSignal(controller.signal)
      if (error) throw error
      await onChanged()
    } catch (err) {
      console.error('BillingEventDashRow sent error:', err)
      const isTimeout = err instanceof DOMException && err.name === 'AbortError'
      setRowError(isTimeout ? 'פג זמן — סימון "נשלח ללקוח" בוטל, נסה שנית' : 'שגיאה בשמירת "נשלח ללקוח" — השינוי בוטל')
    } finally {
      clearTimeout(timer)
      setSentOverride(null)
      setBusy(null)
    }
  }
  const hasInvoiceNumber = !!event.invoice_number
  const receiptLocked = isReceiptLocked(event)
  // The dot: an issued invoice, not marked sent, whose send date is already in the past.
  const lateSend = !sent && isUnsentInvoiceDue({ ...event, invoice_sent: false }, today) && !!event.invoice_send_date && event.invoice_send_date < today
  const lateSendTitle = lateSend && event.invoice_send_date
    ? 'היה צריך להישלח ב-' + event.invoice_send_date.split('-').reverse().join('/')
    : undefined

  const dueRed = isOverduePayment(event, today)
  const billingRed = isDueToInvoice(event, today)

  // Repair 45/46: the Paperless actions (הפק / בדוק / PDF / שלח ללקוח / בטל הפקה) are ONE shared component — PaperlessEventActions.

  return (
    <Fragment>
    <TableRow className={cn(ROW, selected && 'bg-purple-50/40')}>
      <TableCell className={cn(CELL, 'text-center', STICKY_CHK, stickyBg(selected))}>
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggleSelect}
          disabled={!transactionApproved}
          title={awaitingApprovalTitle}
          aria-label="בחר חיוב"
        />
      </TableCell>
      <TableCell className={cn(CELL, 'font-medium', STICKY_CLIENT, stickyBg(selected))}>
        <button
          type="button"
          onClick={openDealClick}
          disabled={opening}
          title={event.transactions.client_name}
          aria-label={`פתח את העסקה של ${event.transactions.client_name}`}
          data-testid="open-deal-link"
          className={cn(
            'block w-full text-right font-medium text-purple-700 hover:underline cursor-pointer rounded-sm',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400',
            opening && 'cursor-wait opacity-60',
          )}
        >
          <span className="line-clamp-2 break-words whitespace-normal leading-tight">{event.transactions.client_name}</span>
        </button>
      </TableCell>
      <TableCell className={cn(CELL, 'text-xs leading-tight')}><div className="line-clamp-2 break-words" title={event.transactions.service_type ?? undefined}>{event.transactions.service_type ?? '—'}</div></TableCell>
      <TableCell className={cn(CELL, 'text-xs leading-tight')}>
        <div className="line-clamp-2" title={event.description ?? undefined}>{event.description ?? '—'}</div>
        {isFallenDeal(event.transactions) && (
          <span className="mt-0.5 inline-block rounded bg-red-50 px-1 text-[10px] leading-4 text-red-700 whitespace-nowrap" data-testid="fallen-chip">
            לא הושלמה{event.transactions.placement_status_date ? ' · ' + event.transactions.placement_status_date.split('-').reverse().map((x, i) => (i === 2 ? x.slice(2) : x)).join('/') : ''}
          </span>
        )}
      </TableCell>
      <TableCell className={cn(CELL, 'text-left tabular-nums whitespace-nowrap')}>{formatCurrency(event.amount)}</TableCell>
      <TableCell className={cn(CELL, 'text-center')}>
        <div className="flex flex-col items-center gap-1">
          <Badge variant="outline" className={`${STATUS_BADGE[event.status]} text-xs whitespace-nowrap`}>
            {STATUS_LABEL[event.status]}
          </Badge>
          {!transactionApproved && (
            <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 text-[10px] whitespace-nowrap">ממתין לאישור</Badge>
          )}
        </div>
      </TableCell>
      <TableCell className={cn(CELL, 'tabular-nums', billingRed ? 'text-red-600 font-medium' : '')}>
        {sendPlan ? (
          <div title={sendPlanTooltip(sendPlan)} className="cursor-help" data-testid="planned-send-tip">
            <DateCell value={event.billing_date} empty="—" className={event.billing_date ? undefined : 'text-muted-foreground/60'} />
            {isWithinWarranty(event.transactions.warranty_end_date, today) && (
              <span className="mt-0.5 block w-fit rounded bg-purple-50 px-0.5 text-[10px] leading-[11px] text-purple-700 border border-purple-200" data-testid="within-warranty-badge">
                בתוך תקופת האחריות
              </span>
            )}
          </div>
        ) : (
          <DateCell value={event.billing_date} empty="—" className={event.billing_date ? undefined : 'text-muted-foreground/60'} />
        )}
      </TableCell>
      <TableCell className={CELL_DOC}>
        <Input
          value={invoice}
          onChange={(e) => setInvoice(e.target.value)}
          onBlur={() => invoice !== (event.invoice_number ?? '') && void saveField('invoice_number', invoice)}
          className={inlineInputCls(!invoice, !transactionApproved)}
          aria-label="מספר חשבון עסקה"
          disabled={!transactionApproved}
          title={awaitingApprovalTitle ?? (paperless.isAdmin && event.invoice_number && event.paperless_tax_confirm ? `מספר הקצאה: ${event.paperless_tax_confirm}`
            : paperless.isAdmin && event.invoice_number && event.paperless_issue_status === 'issued' && allocationMissing(toAgorot(event.amount), event.paperless_tax_confirm) ? MSG_NO_ALLOCATION : undefined)}
          data-allocation={paperless.isAdmin && event.invoice_number ? event.paperless_tax_confirm ?? '' : undefined}
          data-testid="row-invoice-number"
          placeholder={busy === 'invoice_number' ? 'שומר...' : '—'}
        />
        {paperless.isAdmin ? (
        <PaperlessEventActions
          isAdmin={paperless.isAdmin}
          event={event}
          deal={event.transactions}
          link={paperless.link}
          siblings={paperless.siblings}
          serviceName={paperless.serviceName}
          onChanged={onChanged}
          onError={setRowError}
          reminder={paperless.reminder}
          allocationRow
          extra={reportBtn}
          sendPlan={sendPlan}
        />
        ) : (
          <div className="mt-1 flex h-6 items-center" data-testid="row-actions-plain">{reportBtn}</div>
        )}
      </TableCell>
      <TableCell className={CELL}>
        <InlineDate
          value={invoiceDate}
          onChange={setInvoiceDate}
          onBlur={() => { if (invoiceDate !== (event.invoice_date ?? '')) void saveField('invoice_date', invoiceDate) }}
          disabled={!transactionApproved}
          title={awaitingApprovalTitle}
          label="תאריך הפקה"
          testId="row-invoice-date"
        />
      </TableCell>
      <TableCell className={cn(CELL, 'text-center')} data-testid="sent-cell">
        {hasInvoiceNumber ? (
          <span className="inline-flex items-center justify-center gap-1" title={lateSendTitle}>
            <Checkbox
              checked={sent}
              disabled={!transactionApproved || busy === 'invoice_sent'}
              onCheckedChange={(v) => void toggleSent(!!v)}
              aria-label="נשלח ללקוח"
              data-testid="sent-checkbox"
            />
            {lateSend && <span className="inline-block h-2 w-2 rounded-full bg-red-500" data-testid="sent-late-dot" aria-label={lateSendTitle} />}
          </span>
        ) : (
          <span className="text-muted-foreground/60" title="יוזן לאחר הפקת חשבון עסקה">—</span>
        )}
      </TableCell>
      <TableCell className={cn(CELL, 'tabular-nums leading-tight', dueRed ? 'text-red-600 font-medium' : '')}>
        <DueDateCell
          dueDate={event.due_date}
          isManual={event.due_date_is_manual}
          hasBasis={!!event.invoice_date}
        />
      </TableCell>
      <TableCell className={CELL_DOC}>
        <Input
          value={receipt}
          onChange={(e) => setReceipt(e.target.value)}
          onBlur={() => receipt !== (event.receipt_number ?? '') && void saveField('receipt_number', receipt)}
          className={inlineInputCls(!receipt, !transactionApproved || receiptLocked)}
          aria-label="מספר חשבונית מס קבלה"
          disabled={!transactionApproved || receiptLocked}
          title={awaitingApprovalTitle ?? ([receiptLocked ? RECEIPT_LOCKED_TITLE : null, paperless.isAdmin && event.receipt_number && event.paperless_receipt_tax_confirm ? `מספר הקצאה: ${event.paperless_receipt_tax_confirm}`
            : paperless.isAdmin && event.receipt_number && event.paperless_receipt_status === 'issued' && allocationMissing(toAgorot(event.amount), event.paperless_receipt_tax_confirm) ? MSG_NO_ALLOCATION : null].filter(Boolean).join(' · ') || undefined)}
          data-allocation={paperless.isAdmin && event.receipt_number ? event.paperless_receipt_tax_confirm ?? '' : undefined}
          data-testid="row-receipt-number"
          placeholder={busy === 'receipt_number' ? 'שומר...' : '—'}
        />
        <PaperlessReceiptActions
          role={paperless.role}
          event={event}
          deal={event.transactions}
          link={paperless.link}
          siblings={paperless.siblings}
          serviceName={paperless.serviceName}
          onChanged={onChanged}
          onError={setRowError}
          openIssueSignal={receiptSignal}
          allocationRow
        />
      </TableCell>
      <TableCell className={cn(CELL, CELL_EDGE)}>
        <InlineDate
          value={paymentDate}
          onChange={setPaymentDate}
          onBlur={() => {
            if (paymentDate === (event.payment_date ?? '')) return
            const opensReceipt = !!paymentDate && opensReceiptDialog(paperless.role, event)
            void saveField('payment_date', paymentDate).then((ok) => { if (ok && opensReceipt) setReceiptSignal((n) => n + 1) })
          }}
          disabled={!transactionApproved || !paymentDateEditable(event)}
          title={awaitingApprovalTitle ?? paymentDateTitle(event)}
          label="תאריך תשלום"
          testId="row-payment-date"
        />
      </TableCell>
    </TableRow>
    {rowError && (
      <TableRow className="hover:bg-transparent">
        <TableCell colSpan={13} className="py-1 text-[11px] text-destructive text-left" dir="rtl">
          {rowError}
        </TableCell>
      </TableRow>
    )}
    </Fragment>
  )
}
