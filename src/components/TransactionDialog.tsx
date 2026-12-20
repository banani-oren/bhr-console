import { useEffect, useMemo, useRef, useState } from 'react'
import { DateInput } from '@/components/ui/date-input'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import PaperlessEventActions, { type PaperlessLink } from '@/components/PaperlessEventActions'
import PaperlessReceiptActions from '@/components/PaperlessReceiptActions'
import { AllocationLine } from '@/components/AllocationNumber'
import { useReminderStats } from '@/hooks/useReminderStats'
import { useSaveWatchdog } from '@/hooks/useSaveWatchdog'
import type {
  BillingEvent,
  Client,
  Profile,
  Supplier,
  Transaction,
  TransactionKind,
} from '@/lib/types'
import {
  type ServiceField,
  type ServiceType,
  evalDerived,
} from '@/lib/serviceTypes'
import {
  addDays,
  buildBillingEventPatch,
  calculateTaxInvoiceDate,
  computeEventStatus,
  generateServiceBillingEvents,
  parsePaymentTermSpec,
  resolveAdvanceAmount,
  upsertBillingEvents,
  type EditableBillingField,
  type PaymentTermSpec,
} from '@/lib/billingEvents'
import { DateCell } from '@/components/ui/date-cell'
import ClientPicker from '@/components/ClientPicker'
import AdvanceEditor, { type AdvanceType } from '@/components/AdvanceEditor'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import { Card } from '@/components/ui/card'
import { computeHoursInvoiceAmount, dealHasCandidate, isGiyusName, sumEventInvoice, toAgorot } from '@/lib/finance'
import { advanceCustomFields, buildDealEvents, dealAdvanceOverride, effectiveDealAdvance, feePreview, previewSaveOutcome, type PreviewRow } from '@/lib/dealEvents'
import { HOURS_SERVICE_NAME, hoursCloseFields, isHoursServiceName } from '@/lib/hoursService'
import { Badge } from '@/components/ui/badge'
import PlacementStatusField from '@/components/PlacementStatus'
import { fmtIsoDate, type PlacementResult, type PlacementStatusValue } from '@/lib/placement'
import { Separator } from '@/components/ui/separator'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { INACTIVE_SUFFIX, isInactive } from '@/lib/userStatus'
import { eventSendPlan, isWithinWarranty, recommendedLabel, sendPlanTooltip, warrantyCountdown, type SplitSendPlan } from '@/lib/sendDate'
import { todayIsrael } from '@/lib/attendance'

const MIRRORED_KEYS = new Set([
  'position_name',
  'candidate_name',
  'commission_percent',
  'salary',
  'net_invoice_amount',
  'commission_amount',
  'service_lead',
])

// Repair 76 (Oren 2026-12-13): no candidate → no placement events.
const NO_CANDIDATE_HINT = 'יוזנו כשיש מועמד — תחילת העבודה על המשרה = תאריך פתיחה'
const NO_CANDIDATE_EVENTS = 'אין מועמד בעסקה — לעסקת גיוס ללא מועמד יש רק אירוע מקדמה; היתרה על העץ עד האיוש'

// Fields managed by Section 2 ("תאריכים") — skip in renderField to avoid duplicates.
// sign_date is a legacy custom field on placement service types that mapped to close_date.
const SECTION2_MANAGED_KEYS = new Set([
  'close_date',
  'sign_date',
  'work_start_date',
  'work_end_date',
  'warranty_end_date',
])

type ExecutionDate = { date: string; hours: number }

export type DialogInitial = {
  kind?: TransactionKind
  service_type?: string
  service_type_id?: string | null
  client_id?: string | null
  client_name?: string
  period_start?: string
  period_end?: string
  hours_total?: number
  hourly_rate_used?: number
  custom?: Record<string, unknown>
}

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: Transaction | null
  initial?: DialogInitial
  onSaved?: (id: string) => void
}

type DialogState = {
  kind: TransactionKind
  service_type_id: string | null
  service_type_name: string
  client_id: string | null
  client_name: string
  service_lead: string
  entry_date: string
  close_date: string | null
  notes: string | null
  custom: Record<string, unknown>

  work_start_date: string | null
  work_end_date: string | null
  warranty_end_date: string | null

  advance_type_override: AdvanceType
  advance_amount_override: string
  /** Repair 74: the advance was chosen for THIS deal (saved in custom_fields.advance_type / advance_amount). */
  advance_overridden: boolean

  supplier_id: string | null
  supplier_percent: number | null

  // time_period read-only state for editing existing time_period transactions
  period_start: string | null
  period_end: string | null
  hours_total: number | null
  hourly_rate_used: number | null
  net_invoice_amount: number | null
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

function monthOf(iso: string | null): number | null {
  if (!iso) return null
  return new Date(iso).getMonth() + 1
}

function yearOf(iso: string | null): number | null {
  if (!iso) return null
  return new Date(iso).getFullYear()
}

// `exact` keeps agorot (hours block: rate ₪250.50, amount ₪1,440.38); default stays whole shekels.
function fmt(n: number | null | undefined, exact = false): string {
  if (n == null) return '—'
  return new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: exact ? 2 : 0 }).format(n)
}

function emptyState(profileName: string): DialogState {
  return {
    kind: 'service',
    service_type_id: null,
    service_type_name: '',
    client_id: null,
    client_name: '',
    service_lead: profileName || '',
    entry_date: today(),
    close_date: null,
    notes: null,
    custom: {},
    work_start_date: null,
    work_end_date: null,
    warranty_end_date: null,
    advance_type_override: '',
    advance_amount_override: '',
    advance_overridden: false,
    supplier_id: null,
    supplier_percent: null,
    period_start: null,
    period_end: null,
    hours_total: null,
    hourly_rate_used: null,
    net_invoice_amount: null,
  }
}

export default function TransactionDialog({
  open,
  onOpenChange,
  editing,
  initial,
  onSaved,
}: Props) {
  const queryClient = useQueryClient()
  const { profile } = useAuth()
  // Repair 31: a recruiter works the deal, not its accounting — no clients/suppliers/billing
  // reads, no billing sections; saving goes through the recruiter-save-deal Edge Function.
  const isRecruiterView = profile?.role === 'recruiter'

  const { data: adminClients = [] } = useQuery<Client[]>({
    queryKey: ['clients'],
    enabled: !isRecruiterView,
    queryFn: async () => {
      const { data, error } = await supabase.from('clients').select('*').order('name', { ascending: true })
      if (error) throw error
      return data as Client[]
    },
  })

  const { data: serviceTypes = [] } = useQuery<ServiceType[]>({
    queryKey: ['service_types'],
    queryFn: async () => {
      const { data, error } = await supabase.from('service_types').select('*').order('display_order', { ascending: true })
      if (error) throw error
      return data as ServiceType[]
    },
  })

  const { data: employees = [] } = useQuery<Profile[]>({
    queryKey: ['employees-picker'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .in('role', ['admin', 'recruiter', 'administration'])
        .order('full_name', { ascending: true })
      if (error) throw error
      return data as Profile[]
    },
  })

  const { data: suppliers = [] } = useQuery<Supplier[]>({
    queryKey: ['suppliers'],
    enabled: !isRecruiterView,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('suppliers')
        .select('*')
        .order('last_name', { ascending: true })
      if (error) throw error
      return data as Supplier[]
    },
  })

  const [state, setState] = useState<DialogState>(() => emptyState(profile?.full_name ?? ''))
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'success' | 'error'>('idle')
  const [saveError, setSaveError] = useState<string | null>(null)
  // Snapshot of final_salary as loaded, so handleSave can tell whether the admin
  // actually changed it (vs. just re-saving other fields) before offering to
  // recalculate billing events.
  const originalFinalSalaryRef = useRef<number>(0)
  // Repair 40: סטטוס השמה lives outside DialogState on purpose — it is written ONLY by set_placement_status
  // (never by שמור) and is refreshed from the RPC result, because `editing` is the table's stale copy.
  const [placement, setPlacement] = useState<{ status: PlacementStatusValue; date: string | null }>({ status: 'active', date: null })

  // Last-resort safety net backing up handleSave's own 10s abort timeout.
  useSaveWatchdog(saveStatus === 'saving', () => {
    setSaveStatus('error')
    setSaveError('השמירה לא הושלמה — פג זמן. בדוק חיבור לאינטרנט ונסה שנית.')
  })

  // Recruiter: the one selected client via the picker RPC (id, name, ח.פ., % עמלה, ימי אחריות only).
  const { data: recruiterClients = [] } = useQuery<Client[]>({
    queryKey: ['recruiter-selected-client', state.client_id],
    enabled: isRecruiterView && !!state.client_id,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('search_clients_for_picker', { p_query: '', p_id: state.client_id })
      if (error) throw error
      return ((data as Client[] | null) ?? []).filter((c) => c.id === state.client_id)
    },
  })
  const clients = isRecruiterView ? recruiterClients : adminClients

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === state.client_id) ?? null,
    [clients, state.client_id],
  )

  const selectedServiceType = useMemo(
    () => serviceTypes.find((s) => s.id === state.service_type_id) ?? null,
    [serviceTypes, state.service_type_id],
  )

  // Billing events for the editing transaction
  const { data: txnBillingEvents = [], refetch: refetchEvents } = useQuery<BillingEvent[]>({
    queryKey: ['billing_events', editing?.id ?? 'none'],
    enabled: !!editing?.id && !isRecruiterView,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('billing_events')
        .select('*')
        .eq('transaction_id', editing!.id)
        .order('event_index', { ascending: true })
      if (error) throw error
      return data as BillingEvent[]
    },
  })

  useEffect(() => {
    if (!open) return
    setSaveStatus('idle')
    setSaveError(null)
    if (editing) {
      const custom = typeof editing.custom_fields === 'object' && editing.custom_fields
        ? { ...(editing.custom_fields as Record<string, unknown>) }
        : {}
      for (const k of MIRRORED_KEYS) {
        const col = (editing as unknown as Record<string, unknown>)[k]
        if (col != null && custom[k] == null) custom[k] = col
      }
      const legacySignDate =
        editing.close_date ??
        (typeof custom.sign_date === 'string' ? (custom.sign_date as string) : null)
      originalFinalSalaryRef.current = Number(custom.final_salary) || 0
      setPlacement({ status: editing.placement_status ?? 'active', date: editing.placement_status_date ?? null })
      setState({
        kind: editing.kind ?? 'service',
        service_type_id: editing.service_type_id,
        service_type_name: editing.service_type ?? '',
        client_id: editing.client_id ?? clients.find((c) => c.name === editing.client_name)?.id ?? null,
        client_name: editing.client_name ?? '',
        service_lead: editing.service_lead ?? profile?.full_name ?? '',
        entry_date: editing.entry_date ?? today(),
        close_date:
          legacySignDate ??
          (editing.kind === 'time_period' ? hoursCloseFields(editing.period_end, editing.period_start).close_date : null),
        notes: editing.notes,
        custom,
        work_start_date: editing.work_start_date,
        work_end_date: editing.work_end_date,
        warranty_end_date: editing.warranty_end_date,
        // Repair 74: the deal's own advance (saved in custom_fields) — before, the override was lost on reopen.
        advance_type_override: dealAdvanceOverride(custom)?.type ?? '',
        advance_amount_override: dealAdvanceOverride(custom)?.amount ?? '',
        advance_overridden: !!dealAdvanceOverride(custom),
        supplier_id: editing.supplier_id ?? null,
        supplier_percent: editing.supplier_percent ?? null,
        period_start: editing.period_start,
        period_end: editing.period_end,
        hours_total: editing.hours_total,
        hourly_rate_used: editing.hourly_rate_used,
        net_invoice_amount: editing.net_invoice_amount,
      })
    } else {
      originalFinalSalaryRef.current = 0
      setPlacement({ status: 'active', date: null })
      const s = emptyState(profile?.full_name ?? '')
      if (initial) {
        s.kind = initial.kind ?? s.kind
        s.service_type_name = initial.service_type ?? s.service_type_name
        s.service_type_id = initial.service_type_id ?? null
        s.client_id = initial.client_id ?? null
        s.client_name = initial.client_name ?? ''
        s.period_start = initial.period_start ?? null
        s.period_end = initial.period_end ?? null
        s.hours_total = initial.hours_total ?? null
        s.hourly_rate_used = initial.hourly_rate_used ?? null
        if (s.kind === 'time_period') s.close_date = hoursCloseFields(s.period_end, s.period_start).close_date
        if (initial.custom) s.custom = { ...s.custom, ...initial.custom }
      }
      setState(s)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id])

  // Hydrate from client selection: auto-fill commission_percent if empty.
  useEffect(() => {
    if (!selectedClient) return
    setState((s) => {
      const next = { ...s, client_name: selectedClient.name }
      if (next.custom.commission_percent == null && selectedClient.commission_percent != null) {
        next.custom = { ...next.custom, commission_percent: selectedClient.commission_percent }
      }
      return next
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClient?.id])

  // Derived custom fields per service type definition.
  useEffect(() => {
    if (!selectedServiceType) return
    setState((s) => {
      let custom = { ...s.custom }
      let changed = false
      for (const f of selectedServiceType.fields) {
        if (!f.derived) continue
        const val = evalDerived(
          f.derived,
          custom as Record<string, unknown>,
          selectedClient as unknown as Record<string, unknown> | null,
        )
        if (val != null && custom[f.key] !== val) {
          custom = { ...custom, [f.key]: val as unknown }
          changed = true
        }
      }
      if (s.work_start_date && selectedClient?.warranty_days) {
        const d = addDays(s.work_start_date, selectedClient.warranty_days)
        if (d && s.warranty_end_date !== d) {
          return { ...s, custom, warranty_end_date: d }
        }
      }
      return changed ? { ...s, custom } : s
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedServiceType?.id,
    JSON.stringify(state.custom),
    state.work_start_date,
    selectedClient?.warranty_days,
  ])

  const setCustom = (key: string, val: unknown) => {
    setState((s) => ({ ...s, custom: { ...s.custom, [key]: val } }))
  }

  // An hours (time_period) deal always carries the hours service type: a legacy
  // deal with no service type / the retired 'שעות עבודה' text shows (and, on
  // save, writes) שירות משאבי אנוש. Local state only — nothing is saved here.
  useEffect(() => {
    if (!open || state.kind !== 'time_period') return
    const hr = serviceTypes.find((s) => s.name === HOURS_SERVICE_NAME)
    if (!hr) return
    if (state.service_type_id === hr.id && state.service_type_name === HOURS_SERVICE_NAME) return
    setState((s) => ({ ...s, service_type_id: hr.id, service_type_name: HOURS_SERVICE_NAME }))
  }, [open, state.kind, state.service_type_id, state.service_type_name, serviceTypes])

  const handleServiceTypePick = (serviceTypeId: string) => {
    const st = serviceTypes.find((s) => s.id === serviceTypeId)
    setState((s) => ({
      ...s,
      // hours service ⇔ time_period: picking שירות משאבי אנוש makes it an
      // hours deal; picking anything else makes it a regular service deal.
      kind: isHoursServiceName(st?.name) ? 'time_period' : 'service',
      service_type_id: serviceTypeId,
      service_type_name: st?.name ?? '',
    }))
  }

  // Effective advance source: the deal's own choice (Repair 74: persisted, incl. "ללא מקדמה") or the client default
  const clientAdvance = effectiveDealAdvance(null, selectedClient)
  const effectiveAdvanceType: AdvanceType = state.advance_overridden ? state.advance_type_override : clientAdvance.type
  const effectiveAdvanceAmount = state.advance_overridden ? state.advance_amount_override : clientAdvance.amount

  const transactionApproved = !!editing?.approved_at || !editing?.needs_approval

  const handleSave = async () => {
    // An hours deal without a known rate must never save as ₪0 (Repair 38).
    if (state.kind === 'time_period' && !editing && computeHoursInvoiceAmount(state.hours_total, state.hourly_rate_used) == null) {
      setSaveStatus('error')
      setSaveError('לא ניתן לשמור עסקת שעות ללא תעריף שעה ללקוח')
      return
    }
    // Ask BEFORE starting the abort timer — window.confirm() blocks the thread,
    // and a slow decision here must not eat into the network request's timeout
    // budget (which would fire the moment the dialog closes).
    const isGiyusNow = isGiyusName(state.service_type_name)
    const finalSalaryNow = Number(state.custom.final_salary) || 0
    const finalSalaryChanged = isGiyusNow && finalSalaryNow !== originalFinalSalaryRef.current
    const hasExistingEvents = !!editing && txnBillingEvents.length > 0
    if (finalSalaryChanged && hasExistingEvents) {
      const proceed = window.confirm('שכר סופי עודכן. לעדכן את אירועי החיוב בהתאם?')
      if (!proceed) return
    }
    const shouldReconcile = finalSalaryChanged && hasExistingEvents

    setSaveStatus('saving')
    setSaveError(null)

    const controller = new AbortController()
    const timeoutId = setTimeout(() => {
      controller.abort(new DOMException('timeout', 'AbortError'))
    }, 10000)

    try {
      const mirrored: Record<string, unknown> = {}
      for (const k of MIRRORED_KEYS) {
        if (state.custom[k] !== undefined) mirrored[k] = state.custom[k]
      }
      // Keep legacy custom.sign_date in sync with close_date column.
      // Repair 74: an advance chosen for this deal is saved with it (custom_fields.advance_type / advance_amount).
      const customWithDates = {
        ...state.custom,
        sign_date: state.close_date,
        ...(state.advance_overridden && !isRecruiterView ? advanceCustomFields(effectiveAdvanceType, effectiveAdvanceAmount) : {}),
      }

      const isRecruiter = profile?.role === 'recruiter'
      const nowIso = new Date().toISOString()
      const approvalFields: Record<string, unknown> = editing
        ? {} // don't reset approval on edit
        : isRecruiter
        ? { needs_approval: true, created_by: profile!.id }
        : {
            needs_approval: false,
            created_by: profile!.id,
            approved_by: profile!.id,
            approved_at: nowIso,
          }

      // Hours deals: תאריך סגירה defaults to the last day of the covered month
      // (user may still edit it); other deals keep exactly what was entered.
      const effectiveCloseDate =
        state.close_date ||
        (state.kind === 'time_period' ? hoursCloseFields(state.period_end, state.period_start).close_date : null)

      const payload: Record<string, unknown> = {
        kind: state.kind,
        client_id: state.client_id,
        client_name: state.client_name,
        service_type: state.service_type_name,
        service_type_id: state.service_type_id,
        service_lead: state.service_lead || null,
        entry_date: state.entry_date,
        billing_month: monthOf(state.entry_date) ?? 1,
        billing_year: yearOf(state.entry_date) ?? new Date().getFullYear(),
        close_date: effectiveCloseDate,
        closing_month: monthOf(effectiveCloseDate),
        closing_year: yearOf(effectiveCloseDate),
        work_start_date: state.work_start_date,
        work_end_date: state.work_end_date,
        warranty_end_date: state.warranty_end_date,
        notes: state.notes,
        custom_fields: customWithDates,
        supplier_id: state.supplier_id,
        supplier_percent: state.supplier_percent,
        ...mirrored,
        ...approvalFields,
      }

      // time_period (hours billing): carry the hours fields through to the RPC —
      // previously dropped here entirely, which is why a time_period save never
      // persisted period/hours/rate/amount (see Repair 15).
      if (state.kind === 'time_period') {
        payload.period_start = state.period_start
        payload.period_end = state.period_end
        payload.hours_total = state.hours_total
        payload.hourly_rate_used = state.hourly_rate_used
        const hoursAmount = computeHoursInvoiceAmount(state.hours_total, state.hourly_rate_used)
        if (hoursAmount != null) {
          payload.net_invoice_amount = hoursAmount
        } else if (editing) {
          // No hours × rate to derive from → the sum of the deal's non-cancelled
          // billing events (never leave an invoiced hours deal at NULL).
          const live = txnBillingEvents.filter((e) => e.status !== 'cancelled')
          if (live.length > 0) payload.net_invoice_amount = sumEventInvoice(live)
        }
      }

      // For service kind: compute net_invoice_amount from salary × commission%.
      // For גיוס, final_salary (once set) is the more accurate figure and takes priority.
      if (state.kind === 'service') {
        const expectedSalary = Number(state.custom.salary) || 0
        const finalSalaryVal = Number(state.custom.final_salary) || 0
        const isGiyusNow = isGiyusName(state.service_type_name)
        const effectiveSalaryForInvoice = isGiyusNow && finalSalaryVal > 0 ? finalSalaryVal : expectedSalary
        const commPct = Number(state.custom.commission_percent) || 0
        if (effectiveSalaryForInvoice > 0 && commPct > 0) {
          const totalCommission = Math.round(effectiveSalaryForInvoice * (commPct / 100) * 100) / 100
          payload.net_invoice_amount = totalCommission
          payload.commission_amount = totalCommission
        }
      }

      // Repair 40: a לא הושלמה deal keeps the reduced value set by set_placement_status — a save must not
      // recompute or mirror it back to salary × commission%.
      if (placement.status === 'not_completed') {
        delete payload.net_invoice_amount
        delete payload.commission_amount
      }

      for (const k of ['commission_percent', 'salary', 'net_invoice_amount', 'commission_amount', 'hours_total', 'hourly_rate_used']) {
        if (payload[k] !== undefined && payload[k] !== null && payload[k] !== '') {
          payload[k] = Number(payload[k])
        }
      }

      // Compute the billing-events draft rows client-side (math unchanged — the
      // block now lives in lib/dealEvents.ts, shared verbatim with the recruiter's
      // server-side save, Repair 31) but do NOT write them yet. They're passed
      // alongside the transaction payload to a single atomic RPC below, so the
      // transaction row and its billing events either all persist or none do.
      // Recruiter (Repair 31): no access to the client's billing terms or the deal's events, so
      // generation happens server-side in recruiter-save-deal with this same function.
      const { events, reconcileWarning, shouldGenerateEvents } = isRecruiterView
        ? { events: [], reconcileWarning: null, shouldGenerateEvents: false }
        : buildDealEvents({
        editingId: editing?.id ?? null,
        kind: state.kind,
        serviceTypeName: state.service_type_name,
        entryDate: state.entry_date,
        workStartDate: state.work_start_date || null,
        custom: state.custom,
        supplierPercent: state.supplier_percent ?? null,
        clientName: state.client_name,
        periodStart: state.period_start,
        periodEnd: state.period_end,
        hoursTotal: state.hours_total,
        hourlyRate: state.hourly_rate_used,
        paymentSplit: selectedClient?.payment_split_json ?? [],
        advanceType: effectiveAdvanceType,
        advanceAmount: effectiveAdvanceAmount,
        existingEvents: txnBillingEvents,
        shouldReconcile,
        warrantyEndDate: state.warranty_end_date,
        warrantyDays: selectedClient?.warranty_days ?? null,
        placementNotCompleted: placement.status === 'not_completed',
      })

      // Auto-flip pending → to_bill for past-dated events when the transaction is approved.
      const txnApproved = !!(approvalFields.approved_at != null || (editing && editing.approved_at))

      let txnId: string | null
      if (isRecruiterView) {
        const { data: fnData, error: fnError } = await supabase.functions.invoke('recruiter-save-deal', {
          body: {
            mode: editing ? 'update' : 'insert',
            id: editing?.id ?? null,
            payload,
            final_salary_changed: finalSalaryChanged,
            work_end_date: state.work_end_date || null,
          },
          signal: controller.signal,
        })
        if (fnError) throw fnError
        txnId = (fnData as { id?: string } | null)?.id ?? null
      } else {
        const { data: rpcTxnId, error: rpcError } = await supabase
          .rpc('save_transaction_with_events', {
            p_mode: editing ? 'update' : 'insert',
            p_id: editing?.id ?? null,
            p_payload: payload,
            p_events: events,
            p_flip_to_bill: shouldGenerateEvents && txnApproved,
            p_work_end_date: state.work_end_date || null,
          })
          .abortSignal(controller.signal)
        if (rpcError) throw rpcError
        txnId = rpcTxnId as string | null
      }

      if (reconcileWarning) window.alert(reconcileWarning)

      // Email approval recipients if a recruiter created a new transaction.
      // Best-effort, post-save: the transaction + billing events already
      // committed atomically via the RPC above, so an email failure here
      // must never fail or roll back the save.
      if (!editing && isRecruiter && txnId) {
        try {
          await supabase.functions.invoke('send-approval-email', {
            body: {
              transactionId: txnId,
              createdByName: profile!.full_name,
              clientName: state.client_name,
              serviceType: state.service_type_name,
              amount: payload.net_invoice_amount ?? 0,
            },
            signal: controller.signal,
          })
        } catch (e) {
          console.warn('approval email skipped:', e)
        }
      }

      queryClient.invalidateQueries({ queryKey: ['transactions'] })
      queryClient.invalidateQueries({ queryKey: ['billing_events'] })
      setSaveStatus('success')
      setTimeout(() => {
        setSaveStatus('idle')
        onOpenChange(false)
        if (txnId) onSaved?.(txnId)
      }, 1000)
    } catch (err) {
      console.error('TransactionDialog save error:', err)
      const isAbort = err instanceof DOMException && err.name === 'AbortError'
      const isTimeout = isAbort && err.message === 'timeout'
      const rawMsg = String((err as { message?: unknown } | null)?.message ?? '')
      setSaveError(
        isTimeout
          ? 'השמירה לא הושלמה — פג זמן. בדוק חיבור לאינטרנט ונסה שנית.'
          : rawMsg.includes('placement_event_needs_candidate') ? NO_CANDIDATE_EVENTS // Repair 76: the DB guard
          : err instanceof Error ? err.message : 'שגיאה',
      )
      setSaveStatus('error')
    } finally {
      clearTimeout(timeoutId)
    }
  }

  // Repair 40: the RPC already committed — mirror its result into the dialog so a later שמור cannot
  // resurrect the old value, then refresh the table + this deal's events.
  const handlePlacementApplied = (r: PlacementResult) => {
    setPlacement({ status: r.status, date: r.date })
    if (r.new_net != null) {
      const net = Number(r.new_net)
      setState((s) => ({ ...s, net_invoice_amount: net, custom: { ...s.custom, net_invoice_amount: net } }))
    }
    queryClient.invalidateQueries({ queryKey: ['transactions'] })
    queryClient.invalidateQueries({ queryKey: ['billing_events'] })
    void refetchEvents()
  }

  const isGiyus = isGiyusName(state.service_type_name)
  const isHadracha = state.service_type_name === 'הדרכה'
  // Repair 76 (D3): a גיוס deal without a candidate (name OR number) has no candidate start, no warranty and no
  // placement events — only its advance; the remainder is "על העץ" until a candidate is entered.
  const noCandidate = isGiyus && state.kind === 'service' && !dealHasCandidate({ custom_fields: state.custom })

  // Repair 74 (D4) — live amounts: the fee and the billing events a save WOULD produce, recomputed on every change of
  // salary / commission / advance / dates, before save. Same engine + inputs as handleSave (buildDealEvents); the
  // outcome mirrors the save RPC (previewSaveOutcome). Admin / administration, גיוס only.
  const fee = !isRecruiterView && isGiyus
    ? feePreview({
        salary: Number(state.custom.salary) || 0,
        finalSalary: Number(state.custom.final_salary) || 0,
        commissionPct: Number(state.custom.commission_percent) || 0,
        isGiyus,
        advanceType: effectiveAdvanceType,
        advanceAmount: effectiveAdvanceAmount,
      })
    : null
  let previewRows: PreviewRow[] | null = null
  if (fee && state.kind === 'service' && placement.status !== 'not_completed') {
    const finalNow = Number(state.custom.final_salary) || 0
    // eslint-disable-next-line react-hooks/refs -- the loaded final salary; read-only, same value handleSave reads
    const reconcileNow = finalNow !== originalFinalSalaryRef.current && !!editing && txnBillingEvents.length > 0
    const draft = buildDealEvents({
      editingId: editing?.id ?? 'preview',
      kind: state.kind,
      serviceTypeName: state.service_type_name,
      entryDate: state.entry_date,
      workStartDate: state.work_start_date || null,
      custom: state.custom,
      supplierPercent: state.supplier_percent ?? null,
      clientName: state.client_name,
      periodStart: state.period_start,
      periodEnd: state.period_end,
      hoursTotal: state.hours_total,
      hourlyRate: state.hourly_rate_used,
      paymentSplit: selectedClient?.payment_split_json ?? [],
      advanceType: effectiveAdvanceType,
      advanceAmount: effectiveAdvanceAmount,
      existingEvents: txnBillingEvents,
      shouldReconcile: reconcileNow,
      warrantyEndDate: state.warranty_end_date,
      warrantyDays: selectedClient?.warranty_days ?? null,
      newId: () => 'preview',
    })
    if (draft.shouldGenerateEvents) previewRows = previewSaveOutcome(editing ? txnBillingEvents : [], draft.events)
  }

  // הדרכה pricing: מחיר (custom.price) × number of execution dates + travel.
  const executionDates = (state.custom.execution_dates as ExecutionDate[] | undefined) ?? []
  const hadrachaPrice = Number(state.custom.price) || 0
  const hadrachaTravelEnabled = !!state.custom.travel_billing_enabled
  const hadrachaTravelAmount = hadrachaTravelEnabled ? Number(state.custom.travel_billing_amount) || 0 : 0
  const hadrachaTotal = hadrachaPrice * executionDates.length + hadrachaTravelAmount

  const setExecutionDates = (dates: ExecutionDate[]) => setCustom('execution_dates', dates)

  // Always keep at least one (blank) execution-date row while on הדרכה.
  useEffect(() => {
    if (isHadracha && executionDates.length === 0) {
      setCustom('execution_dates', [{ date: '', hours: 0 }])
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHadracha, executionDates.length])

  // Keep net_invoice_amount (and its custom_fields mirror) in sync with the
  // live הדרכה total so both the on-screen total and the saved amount match.
  useEffect(() => {
    if (!isHadracha) return
    setCustom('net_invoice_amount', Math.round(hadrachaTotal * 100) / 100)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHadracha, hadrachaPrice, executionDates.length, hadrachaTravelEnabled, hadrachaTravelAmount])

  const renderField = (f: ServiceField) => {
    if (SECTION2_MANAGED_KEYS.has(f.key)) return null
    const value = state.custom[f.key]
    const widthCls = f.width === 'full' ? 'md:col-span-2' : ''
    const label = `${f.label}${f.derived ? ' 🔄' : ''}`
    const wrap = (child: React.ReactNode, labelOverride?: string) => (
      <div key={f.key} className={`space-y-1 ${widthCls}`}>
        <Label className="text-purple-700">{labelOverride ?? label}</Label>
        {child}
      </div>
    )
    const inputProps = { disabled: !!f.derived }

    // גיוס gets two salary fields (expected + final) instead of the usual one.
    if (f.key === 'salary' && isGiyus) {
      return [
        <div key="salary" className={`space-y-1 ${widthCls}`}>
          <Label className="text-purple-700">שכר משוער</Label>
          <Input
            type="number"
            dir="ltr"
            value={(value as number | string | undefined) ?? ''}
            onChange={(e) => setCustom('salary', e.target.value === '' ? null : Number(e.target.value))}
            {...inputProps}
          />
        </div>,
        <div key="final_salary" className={`space-y-1 ${widthCls}`}>
          <Label className="text-purple-700">שכר סופי</Label>
          <Input
            type="number"
            dir="ltr"
            placeholder="אופציונלי — עד לאישור המשרה"
            value={(state.custom.final_salary as number | string | undefined) ?? ''}
            onChange={(e) => setCustom('final_salary', e.target.value === '' ? null : Number(e.target.value))}
          />
        </div>,
      ]
    }

    // גיוס gets an optional position number directly above the position name
    // (מספר משרה → שם משרה → מועמד → מספר מועמד), migrated from the merged
    // השמה service type (Batch 8 Phase 2).
    if (f.key === 'position_name' && isGiyus) {
      return [
        <div key="position_number" className={`space-y-1 ${widthCls}`}>
          <Label className="text-purple-700">מספר משרה</Label>
          <Input
            value={(state.custom.position_number as string) ?? ''}
            onChange={(e) => setCustom('position_number', e.target.value)}
            placeholder="אופציונלי"
          />
        </div>,
        <div key="position_name" className={`space-y-1 ${widthCls}`}>
          <Label className="text-purple-700">{label}</Label>
          <Input value={(value as string) ?? ''} onChange={(e) => setCustom(f.key, e.target.value)} {...inputProps} />
        </div>,
      ]
    }

    // גיוס gets an optional candidate number right below the candidate name, so
    // billing can reference a number instead of exposing the candidate's name.
    if (f.key === 'candidate_name' && isGiyus) {
      return [
        <div key="candidate_name" className={`space-y-1 ${widthCls}`}>
          <Label className="text-purple-700">{label}</Label>
          <Input value={(value as string) ?? ''} onChange={(e) => setCustom(f.key, e.target.value)} {...inputProps} />
        </div>,
        <div key="candidate_number" className={`space-y-1 ${widthCls}`}>
          <Label className="text-purple-700">מספר מועמד</Label>
          <Input
            value={(state.custom.candidate_number as string) ?? ''}
            onChange={(e) => setCustom('candidate_number', e.target.value)}
            placeholder="אופציונלי"
          />
        </div>,
      ]
    }

    // הדרכה: relabel the flat-fee "מחיר" field for clarity (still custom.price).
    if (f.key === 'price' && isHadracha) {
      return wrap(
        <Input
          type="number"
          dir="ltr"
          value={(value as number | string | undefined) ?? ''}
          onChange={(e) => setCustom(f.key, e.target.value === '' ? null : Number(e.target.value))}
          {...inputProps}
        />,
        'מחיר הדרכה',
      )
    }

    switch (f.type) {
      case 'text':
        return wrap(
          <Input value={(value as string) ?? ''} onChange={(e) => setCustom(f.key, e.target.value)} {...inputProps} />,
        )
      case 'textarea':
        return wrap(
          <Textarea value={(value as string) ?? ''} onChange={(e) => setCustom(f.key, e.target.value)} rows={2} {...inputProps} />,
        )
      case 'number':
      case 'currency':
      case 'percent':
        return wrap(
          <Input
            type="number"
            dir="ltr"
            value={(value as number | string | undefined) ?? ''}
            onChange={(e) => setCustom(f.key, e.target.value === '' ? null : Number(e.target.value))}
            {...inputProps}
          />,
        )
      case 'date':
        return wrap(
          <DateInput
            value={(value as string) ?? ''}
            onChange={(e) => setCustom(f.key, e.target.value || null)}
            {...inputProps}
          />,
        )
      case 'select':
        return wrap(
          <Select value={(value as string) ?? ''} onValueChange={(v) => setCustom(f.key, v)} disabled={!!f.derived}>
            <SelectTrigger><SelectValue placeholder="בחר" /></SelectTrigger>
            <SelectContent>
              {(f.options ?? []).map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
            </SelectContent>
          </Select>,
        )
      case 'boolean':
        return wrap(
          <div className="flex items-center gap-2 pt-1">
            <Switch checked={!!value} onCheckedChange={(v) => setCustom(f.key, v)} disabled={!!f.derived} />
            <span className="text-sm text-gray-600">{value ? 'כן' : 'לא'}</span>
          </div>,
        )
      case 'employee': {
        // Repair 54 (D3): new work goes to ACTIVE employees only. A deal that already holds an inactive
        // employee keeps showing her, labelled "(לא פעיל)" and not selectable again — saving unchanged keeps her.
        const norm = (x: string) => x.trim().replace(/s+/g, ' ').toLowerCase()
        const current = typeof value === 'string' && value
          ? employees.find((e) => norm(e.full_name) === norm(value))
          : undefined
        const currentInactive = current && isInactive(current) ? current : null
        return wrap(
          <Select value={(value as string) ?? ''} onValueChange={(v) => setCustom(f.key, v)}>
            <SelectTrigger>
              {currentInactive
                ? <span className="truncate" data-testid="lead-inactive-value">{`${value as string} ${INACTIVE_SUFFIX}`}</span>
                : <SelectValue placeholder="בחר עובד/ת" />}
            </SelectTrigger>
            <SelectContent>
              {employees.filter((e) => !isInactive(e)).map((e) => (
                <SelectItem key={e.id} value={e.full_name}>{e.full_name}</SelectItem>
              ))}
              {currentInactive && (
                <SelectItem key={currentInactive.id} value={value as string} disabled>
                  {`${currentInactive.full_name} ${INACTIVE_SUFFIX}`}
                </SelectItem>
              )}
            </SelectContent>
          </Select>,
        )
      }
      default:
        return null
    }
  }

  const isTimePeriod = state.kind === 'time_period'
  // Hours deal amount: always derived from hours × rate (live); the stored amount
  // is only the fallback for an existing deal that has no hours/rate (Repair 38).
  const hoursAmount = computeHoursInvoiceAmount(state.hours_total, state.hourly_rate_used)
  const hoursAmountMissingRate = isTimePeriod && !editing && !!state.hours_total && hoursAmount == null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="sm:max-w-5xl w-[90vw] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? 'עריכת עסקה' : 'הוספת עסקה'}</DialogTitle>
        </DialogHeader>

        <div className="space-y-6 py-2">
          {/* Section 1 — פרטי עסקה */}
          <div>
            <h3 className="text-sm font-semibold text-purple-700 mb-3">פרטי עסקה</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5 md:col-span-2">
                <Label>לקוח *</Label>
                <ClientPicker
                  value={state.client_id}
                  onChange={(id, c) =>
                    setState((s) => ({ ...s, client_id: id, client_name: c?.name ?? '' }))
                  }
                  placeholder="חיפוש לקוח לפי שם או ח.פ. ..."
                />
                {selectedClient && (
                  <p className="text-[11px] text-muted-foreground">
                    {selectedClient.commission_percent != null && <span>עמלה {selectedClient.commission_percent}% · </span>}
                    {selectedClient.warranty_days != null && <span>אחריות {selectedClient.warranty_days} ימים · </span>}
                    {!isRecruiterView && selectedClient.payment_terms && <span>תנאי תשלום {selectedClient.payment_terms} · </span>}
                    {!isRecruiterView && selectedClient.hourly_rate != null && <span>תעריף שעה {fmt(selectedClient.hourly_rate)}</span>}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label>סוג שירות *</Label>
                <Select
                  value={state.service_type_id ?? ''}
                  onValueChange={(v) => v && handleServiceTypePick(v)}
                  disabled={isTimePeriod && !!(state.period_start || state.hours_total)}
                >
                  <SelectTrigger>
                    <span className="truncate text-sm">
                      {isTimePeriod
                        ? HOURS_SERVICE_NAME
                        : state.service_type_name || 'בחר סוג שירות'}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    {serviceTypes.map((st) => (
                      <SelectItem key={st.id} value={st.id}>{st.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>תאריך פתיחה</Label>
                <DateInput
                  value={state.entry_date}
                  onChange={(e) => setState((s) => ({ ...s, entry_date: e.target.value }))}
                />
              </div>
            </div>

            {!isTimePeriod && selectedServiceType && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                {selectedServiceType.fields.map(renderField)}
              </div>
            )}
            {!isTimePeriod && !selectedServiceType && (
              <p className="text-sm text-muted-foreground mt-3">בחר סוג שירות להצגת שדות.</p>
            )}
            {fee && !isTimePeriod && (
              <div className="mt-4 rounded-lg bg-purple-50 p-3 text-sm" data-testid="fee-preview">
                <p className="font-semibold text-purple-900">
                  עמלה כוללת: <span data-testid="fee-preview-total">{fee.fee != null ? fmt(fee.fee) : 'יחושב לאחר הזנת שכר משוער'}</span>
                  {fee.advance > 0 && <> · מקדמה: <span data-testid="fee-preview-advance">{fmt(fee.advance)}</span></>}
                  {fee.advance > 0 && fee.remainder != null && <> · יתרה לאחר המקדמה: <span data-testid="fee-preview-remainder">{fmt(fee.remainder)}</span></>}
                </p>
                <p className="text-xs text-muted-foreground">
                  מתעדכן בזמן אמת · נשמר בלחיצה על שמור
                  {fee.advance > 0 && !state.work_start_date ? ' · המקדמה מחויבת מתאריך הפתיחה; היתרה תחויב לאחר איוש (תאריך התחלת עבודה)' : ''}
                </p>
              </div>
            )}

            {isHadracha && (
              <div className="space-y-4 mt-4">
                <div className="space-y-2">
                  <Label className="text-purple-700">תאריכי ביצוע</Label>
                  {executionDates.map((ed, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <DateInput
                        value={ed.date}
                        onChange={(e) => {
                          const next = [...executionDates]
                          next[i] = { ...next[i], date: e.target.value }
                          setExecutionDates(next)
                        }}
                      />
                      <Input
                        type="number"
                        dir="ltr"
                        min={0}
                        max={24}
                        className="w-24"
                        placeholder="שעות"
                        value={ed.hours ?? ''}
                        onChange={(e) => {
                          const next = [...executionDates]
                          next[i] = { ...next[i], hours: e.target.value === '' ? 0 : Number(e.target.value) }
                          setExecutionDates(next)
                        }}
                      />
                      <span className="text-xs text-muted-foreground shrink-0">שע&apos;</span>
                      <button
                        type="button"
                        disabled={executionDates.length <= 1}
                        onClick={() => setExecutionDates(executionDates.filter((_, idx) => idx !== i))}
                        className="text-muted-foreground hover:text-red-500 disabled:opacity-30 transition-colors"
                        title="הסר תאריך"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setExecutionDates([...executionDates, { date: '', hours: 0 }])}
                    className="text-sm text-purple-700 underline"
                  >
                    + הוסף תאריך
                  </button>
                </div>

                <div className="flex items-center gap-3">
                  <Switch
                    checked={hadrachaTravelEnabled}
                    onCheckedChange={(v) => setCustom('travel_billing_enabled', v)}
                  />
                  <Label>חיוב נסיעות</Label>
                  {hadrachaTravelEnabled && (
                    <Input
                      type="number"
                      dir="ltr"
                      className="w-32"
                      placeholder="סכום ₪"
                      value={(state.custom.travel_billing_amount as number | string | undefined) ?? ''}
                      onChange={(e) =>
                        setCustom('travel_billing_amount', e.target.value === '' ? null : Number(e.target.value))
                      }
                    />
                  )}
                </div>

                {!isRecruiterView && <div className="rounded-lg bg-purple-50 p-3 text-sm">
                  <p className="font-semibold text-purple-900">סה&quot;כ לחיוב: {fmt(hadrachaTotal)}</p>
                  <p className="text-xs text-muted-foreground">
                    ({fmt(hadrachaPrice)} × {executionDates.length} תאריכים
                    {hadrachaTravelEnabled ? ` + ${fmt(hadrachaTravelAmount)} נסיעות` : ''})
                  </p>
                </div>}
              </div>
            )}
            {isTimePeriod && (
              <Card className="p-3 mt-4 bg-amber-50/50">
                <h4 className="text-xs font-semibold text-amber-800 mb-2">דיווח שעות</h4>
                {!state.period_end && (
                  <p className="text-xs text-muted-foreground mb-2">חיוב שעות מופק מיומן שעות (הפק חיוב שעות) או מדוח שעות.</p>
                )}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
                  <div>
                    <Label className="text-xs">תקופה</Label>
                    <p><DateCell value={state.period_start} /> → <DateCell value={state.period_end} /></p>
                  </div>
                  <div>
                    <Label className="text-xs">סה"כ שעות</Label>
                    <p>{(state.hours_total ?? 0).toFixed(2)}</p>
                  </div>
                  {!isRecruiterView && (
                    <>
                      <div>
                        <Label className="text-xs">תעריף שעה</Label>
                        <p>{fmt(state.hourly_rate_used, true)}</p>
                      </div>
                      <div>
                        <Label className="text-xs">סכום חשבונית</Label>
                        {hoursAmountMissingRate
                          ? <p className="text-amber-700">תעריף לא מוגדר</p>
                          : <p>{fmt(hoursAmount ?? state.net_invoice_amount, true)}</p>}
                      </div>
                    </>
                  )}
                </div>
              </Card>
            )}
          </div>

          <Separator />

          {/* Section 2 — תאריכים. The date sub-fields don't apply to הדרכה
              (no work-start/end, warranty, or close date for a training
              session) — הערות stays visible for every service type. */}
          <div>
            <h3 className="text-sm font-semibold text-purple-700 mb-3">תאריכים</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {!isHadracha && (
                <>
                  <div className="space-y-1.5">
                    <Label>תאריך התחלת עבודה</Label>
                    <DateInput
                      data-testid="work-start-input"
                      disabled={noCandidate}
                      title={noCandidate ? NO_CANDIDATE_HINT : undefined}
                      value={state.work_start_date ?? ''}
                      onChange={(e) => setState((s) => ({
                        ...s,
                        work_start_date: e.target.value || null,
                        // Repair 74 (D3): no candidate start → no warranty (the warranty runs from the start date).
                        warranty_end_date: e.target.value ? s.warranty_end_date : null,
                      }))}
                    />
                    {!isRecruiterView && !noCandidate && <p className="text-[11px] text-muted-foreground">בעת שמירה — נוצרים אירועי חיוב לפי פיצול התשלום של הלקוח.</p>}
                    {noCandidate && <p className="text-[11px] text-amber-700" data-testid="no-candidate-hint">{NO_CANDIDATE_HINT}</p>}
                    {isGiyus && !noCandidate && <p className="text-[11px] text-muted-foreground" data-testid="start-date-hint">תאריך שבו המועמד מתחיל לעבוד — לעסקת מקדמה לפני איוש השאירו ריק; תחילת העבודה על המשרה = תאריך פתיחה</p>}
                  </div>
                  <div className="space-y-1.5">
                    <Label>תאריך סיום עבודה</Label>
                    <DateInput
                      value={state.work_end_date ?? ''}
                      onChange={(e) => setState((s) => ({ ...s, work_end_date: e.target.value || null }))}
                    />
                    {!isRecruiterView && <p className="text-[11px] text-muted-foreground">בעת שמירה — אירועי חיוב עתידיים מבוטלים.</p>}
                  </div>
                  <div className="space-y-1.5">
                    <Label className="flex items-center gap-1">
                      תקופת אחריות מסתיימת
                      <button
                        type="button"
                        onClick={() => {
                          const days = selectedClient?.warranty_days ?? null
                          if (state.work_start_date && days != null) {
                            setState((s) => ({ ...s, warranty_end_date: addDays(state.work_start_date!, days) }))
                          }
                        }}
                        className="text-purple-500 hover:text-purple-700 disabled:opacity-40"
                        title="חשב מחדש מתחילת עבודה + תקופת אחריות"
                        disabled={noCandidate}
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>
                    </Label>
                    <DateInput
                      data-testid="warranty-end-input"
                      disabled={noCandidate}
                      title={noCandidate ? NO_CANDIDATE_HINT : undefined}
                      value={state.warranty_end_date ?? ''}
                      onChange={(e) => setState((s) => ({ ...s, warranty_end_date: e.target.value || null }))}
                    />
                    {/* Repair 83: how long the guarantee still runs (Asia/Jerusalem today). */}
                    {!noCandidate && warrantyCountdown(state.warranty_end_date, todayIsrael()) && (
                      <p
                        className={`text-[11px] ${isWithinWarranty(state.warranty_end_date, todayIsrael()) ? 'text-purple-700' : 'text-muted-foreground'}`}
                        data-testid="warranty-countdown"
                      >
                        {warrantyCountdown(state.warranty_end_date, todayIsrael())}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label>תאריך סגירה</Label>
                    <DateInput
                      value={state.close_date ?? ''}
                      onChange={(e) => setState((s) => ({ ...s, close_date: e.target.value || null }))}
                    />
                  </div>
                  {/* Repair 40 — סטטוס השמה (גיוס, existing deals). Changes only through the RPC + confirmation. */}
                  {isGiyus && editing && (
                    <PlacementStatusField
                      transactionId={editing.id}
                      status={placement.status}
                      statusDate={placement.date}
                      canEdit={!isRecruiterView}
                      currentNet={state.net_invoice_amount ?? (Number(state.custom.net_invoice_amount) || null)}
                      onApplied={handlePlacementApplied}
                    />
                  )}
                </>
              )}
              <div className="space-y-1.5 md:col-span-2">
                <Label>הערות</Label>
                <Textarea
                  value={state.notes ?? ''}
                  onChange={(e) => setState((s) => ({ ...s, notes: e.target.value || null }))}
                  rows={2}
                />
              </div>
            </div>
          </div>

          {/* Section 3 — מקדמה (only for service when client has advance configured OR override set) */}
          {!isRecruiterView && !isTimePeriod && (selectedClient?.advance_type || state.advance_type_override || state.advance_overridden) && (
            <>
              <Separator />
              <div>
                <h3 className="text-sm font-semibold text-purple-700 mb-3">מקדמה</h3>
                <p className="text-[11px] text-muted-foreground mb-2">
                  ברירת מחדל לפי הסכם לקוח — ניתן לשנות לעסקה זו
                </p>
                <AdvanceEditor
                  advanceType={effectiveAdvanceType}
                  advanceAmount={effectiveAdvanceAmount}
                  onTypeChange={(t) => setState((s) => ({
                    ...s,
                    advance_overridden: true,
                    advance_type_override: t,
                    // switching kind keeps the amount shown only when it stays meaningful (fixed ↔ fixed)
                    advance_amount_override: s.advance_overridden ? s.advance_amount_override : (t === clientAdvance.type ? clientAdvance.amount : ''),
                  }))}
                  onAmountChange={(v) => setState((s) => ({
                    ...s,
                    advance_overridden: true,
                    advance_type_override: s.advance_overridden ? s.advance_type_override : effectiveAdvanceType,
                    advance_amount_override: v,
                  }))}
                />
              </div>
            </>
          )}

          {/* Section 4 — ספק (supplier) — not for recruiters (Repair 31) */}
          {!isRecruiterView && (<>
          <Separator />
          <div>
            <h3 className="text-sm font-semibold text-purple-700 mb-3">ספק</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>ספק</Label>
                <Select
                  value={state.supplier_id ?? '__none__'}
                  onValueChange={(v) =>
                    setState((s) => ({ ...s, supplier_id: v === '__none__' ? null : v }))
                  }
                >
                  <SelectTrigger>
                    <span className="truncate text-sm">
                      {state.supplier_id == null
                        ? 'ללא ספק'
                        : (() => {
                            const sp = suppliers.find((s) => s.id === state.supplier_id)
                            return sp ? `${sp.last_name} ${sp.first_name}` : '—'
                          })()}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">ללא ספק</SelectItem>
                    {suppliers.map((sp) => (
                      <SelectItem key={sp.id} value={sp.id}>
                        {sp.last_name} {sp.first_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>עמלת ספק %</Label>
                <Input
                  type="number"
                  dir="ltr"
                  value={state.supplier_percent ?? ''}
                  onChange={(e) =>
                    setState((s) => ({
                      ...s,
                      supplier_percent: e.target.value === '' ? null : Number(e.target.value),
                    }))
                  }
                  disabled={!state.supplier_id}
                  placeholder={state.supplier_id ? '' : 'בחר ספק קודם'}
                />
              </div>
            </div>
          </div>
          </>)}

          {/* Section 5 — חיובים ותשלומים (only when editing) */}
          {editing && !isRecruiterView && (
            <>
              <Separator />
              <BillingEventsPanel
                events={txnBillingEvents}
                approved={transactionApproved}
                onChange={() => refetchEvents()}
                transaction={editing}
                selectedClient={selectedClient}
                placementDate={placement.status === 'not_completed' ? placement.date : null}
                serviceName={selectedServiceType?.name ?? null}
                preview={previewRows}
                noCandidate={noCandidate}
              />
            </>
          )}

          {!editing && !isRecruiterView && (
            <p className="text-xs text-muted-foreground">
              פרטי החיוב יחושבו לאחר שמירת העסקה
            </p>
          )}
          {!editing && !isRecruiterView && previewRows && <PreviewAddedRows rows={previewRows} />}
          {/* Repair 76 (D3): the remainder of an unfilled position — read-only, never an event */}
          {!isRecruiterView && noCandidate && fee && fee.remainder != null && fee.remainder > 0 && (
            <p className="text-xs font-medium text-emerald-800 rounded-md bg-emerald-50 px-3 py-2" data-testid="tree-remainder">
              יתרה על העץ: {fmt(fee.remainder)} — תחויב באיוש
            </p>
          )}
        </div>

        <DialogFooter className="flex flex-col gap-2">
          {saveStatus === 'success' && <p className="text-green-600 text-sm text-right">נשמר ✓</p>}
          {saveStatus === 'error' && (
            <p className="text-red-600 text-sm text-right">{saveError ?? 'שגיאה בשמירה'}</p>
          )}
          <div className="flex gap-2 flex-row-reverse">
            <Button
              onClick={handleSave}
              disabled={saveStatus === 'saving' || saveStatus === 'success' || !state.client_id}
              className="bg-purple-600 hover:bg-purple-700 text-white"
            >
              {saveStatus === 'saving' ? 'שומר...' : 'שמור'}
            </Button>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saveStatus === 'saving'}>
              ביטול
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Billing events read + inline edit (when editing existing transaction)
// ─────────────────────────────────────────────────────────────────────────────

function BillingEventsPanel({
  events,
  approved,
  onChange,
  transaction,
  selectedClient,
  placementDate,
  serviceName,
  preview = null,
  noCandidate = false,
}: {
  events: BillingEvent[]
  approved: boolean
  onChange: () => void
  transaction: Transaction
  selectedClient: Client | null
  /** Repair 40: set (dd) when the placement is לא הושלמה — banner + no auto-generation (D6). */
  placementDate: string | null
  /** Repair 46: resolved service type name (for the Paperless eligibility rule). */
  serviceName: string | null
  /** Repair 74 (D4): what the next save does to each row (live, before save); null = the save leaves events alone. */
  preview?: PreviewRow[] | null
  /** Repair 76: גיוס deal without a candidate — no placement event can be added or generated */
  noCandidate?: boolean
}) {
  const { profile } = useAuth()
  // Billing-event management is the back-office function: both admin and
  // מנהלה (administration) issue invoices and receipts, so both can add a
  // manual event. The DB has always allowed this (see the
  // administration_billing_events_all RLS policy) — the button was the only
  // block (Batch 8 Phase 5). Recruiters are explicitly NOT included — their
  // RLS policy is SELECT-only, so exposing the button to them would produce
  // a confusing failure.
  const canManageBillingEvents = profile?.role === 'admin' || profile?.role === 'administration'
  const paymentTermsSpec = parsePaymentTermSpec(selectedClient?.payment_terms)
  const nextEventIndex = events.reduce((m, e) => Math.max(m, e.event_index), 0) + 1

  return (
    <div>
      <h3 className="text-sm font-semibold text-purple-700 mb-3">
        חיובים ותשלומים{!approved && <span className="text-amber-600 text-xs ms-2">(העסקה ממתינה לאישור)</span>}
      </h3>
      {placementDate && (
        <div className="mb-3 rounded-md border border-red-200 bg-red-50/70 px-3 py-2 text-sm text-red-700" data-testid="placement-banner">
          ההשמה לא הושלמה · {fmtIsoDate(placementDate)} — חיובים עתידיים בוטלו
        </div>
      )}
      {events.length === 0 ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">אין אירועי חיוב לעסקה זו.</p>
          {preview && <PreviewAddedRows rows={preview} />}
          {transaction.kind === 'service' && transaction.work_start_date && (
            <GenerateBillingEventsButton
              transaction={transaction}
              selectedClient={selectedClient}
              onGenerated={onChange}
              blocked={!!placementDate || noCandidate}
              blockedReason={noCandidate ? NO_CANDIDATE_EVENTS : undefined}
            />
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {events.map((e) => (
            <BillingEventRow
              key={e.id}
              event={e}
              paymentTermsSpec={paymentTermsSpec}
              clientName={selectedClient?.name ?? transaction.client_name}
              transactionApproved={approved}
              onSaved={onChange}
              onDeleted={onChange}
              paperless={{
                isAdmin: profile?.role === 'admin',
                role: profile?.role ?? null,
                deal: transaction,
                link: selectedClient
                  ? { paperless_client_id: selectedClient.paperless_client_id ?? null, paperless_client_name: selectedClient.paperless_client_name ?? null, company_id: selectedClient.company_id ?? null }
                  : null,
                siblings: events,
                serviceName,
              }}
              previewRow={preview?.find((r) => r.event_index === e.event_index) ?? null}
              sendPlan={eventSendPlan(e, events, transaction, selectedClient?.payment_split_json, selectedClient?.warranty_days, isGiyusName(serviceName ?? transaction.service_type ?? ''))}
            />
          ))}
          {preview && <PreviewAddedRows rows={preview} />}
        </div>
      )}
      {canManageBillingEvents && (
        <div className="mt-3">
          <AddBillingEventButton
            transactionId={transaction.id}
            nextEventIndex={nextEventIndex}
            transactionApproved={approved}
            onAdded={onChange}
            blockedReason={noCandidate ? NO_CANDIDATE_EVENTS : null}
          />
        </div>
      )}
    </div>
  )
}

/** Repair 74 (D4): events the next save will ADD (live, before save). */
function PreviewAddedRows({ rows }: { rows: PreviewRow[] }) {
  const added = rows.filter((r) => r.kind === 'add')
  if (added.length === 0) return null
  return (
    <div className="rounded-md border border-dashed border-purple-300 bg-purple-50/40 p-2 text-xs space-y-1" data-testid="billing-preview-added">
      <p className="font-semibold text-purple-800">ייווצר בשמירה:</p>
      {added.map((r) => (
        <p key={r.event_index} className="text-purple-900" data-testid={`billing-preview-add-${r.event_index}`}>
          {r.description || (r.advance ? 'מקדמה' : 'חיוב')} · {fmt(r.amount)}
          {r.billing_date && <> · <DateCell value={r.billing_date} /></>}
          {r.advance ? ' · לחיוב מיידי' : ''}
        </p>
      ))}
    </div>
  )
}

function AddBillingEventButton({
  transactionId,
  nextEventIndex,
  transactionApproved,
  onAdded,
  blockedReason = null,
}: {
  transactionId: string
  nextEventIndex: number
  transactionApproved: boolean
  onAdded: () => void
  /** Repair 76: set when the deal may not get a new event (גיוס without a candidate) */
  blockedReason?: string | null
}) {
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState('')
  const [billingDate, setBillingDate] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!open) {
    return (
      <Button
        size="sm"
        variant="outline"
        className="text-purple-700 border-purple-300"
        onClick={() => setOpen(true)}
        disabled={!!blockedReason}
        title={blockedReason ?? undefined}
        data-testid="add-event-btn"
      >
        + הוסף אירוע
      </Button>
    )
  }

  const handleAdd = async () => {
    const amountNum = Number(amount)
    if (amount === '' || isNaN(amountNum) || !billingDate) {
      setError('יש למלא סכום ותאריך חשבון')
      return
    }
    setSaving(true)
    setError(null)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'AbortError')), 10000)
    try {
      const { error: insertErr } = await supabase
        .from('billing_events')
        .insert({
          transaction_id: transactionId,
          event_index: nextEventIndex,
          amount: amountNum,
          billing_date: billingDate,
          description: description.trim() || 'תשלום ידני',
          status: computeEventStatus({ status: 'pending', billing_date: billingDate, invoice_number: null, receipt_number: null }, transactionApproved),
          invoice_number: null,
          payment_date: null,
          receipt_number: null,
          advance_applied: 0,
          supplier_amount: 0,
        })
        .abortSignal(controller.signal)
      if (insertErr) throw insertErr
      setOpen(false)
      setAmount('')
      setBillingDate('')
      setDescription('')
      onAdded()
    } catch (err) {
      const isTimeout = err instanceof DOMException && err.name === 'AbortError'
      setError(isTimeout ? 'פג זמן — נסה שנית'
        : String((err as { message?: unknown } | null)?.message ?? '').includes('placement_event_needs_candidate') ? NO_CANDIDATE_EVENTS
        : 'שגיאה בהוספת האירוע')
    } finally {
      clearTimeout(timer)
      setSaving(false)
    }
  }

  return (
    <Card className="p-3 space-y-2">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">סכום</Label>
          <Input
            type="number"
            dir="ltr"
            className="h-8 text-sm"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">תאריך חשבון</Label>
          <DateInput value={billingDate} onChange={(e) => setBillingDate(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">תיאור</Label>
          <Input
            className="h-8 text-sm"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="תשלום ידני"
          />
        </div>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={saving}
          onClick={() => void handleAdd()}
          className="bg-purple-600 hover:bg-purple-700 text-white"
        >
          {saving ? 'שומר...' : 'שמור'}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setOpen(false)} disabled={saving}>
          ביטול
        </Button>
      </div>
    </Card>
  )
}

function GenerateBillingEventsButton({
  transaction,
  selectedClient,
  onGenerated,
  blocked = false,
  blockedReason,
}: {
  transaction: Transaction
  selectedClient: Client | null
  onGenerated: () => void
  /** Repair 40 / D6: placement is לא הושלמה — no auto-generated events. */
  blocked?: boolean
  /** Repair 76: the tooltip when blocked for another reason than לא הושלמה */
  blockedReason?: string
}) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleGenerate = async () => {
    setLoading(true)
    setError(null)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'AbortError')), 10000)
    try {
      const cf = (transaction.custom_fields ?? {}) as Record<string, unknown>
      const salary = Number(cf.salary ?? transaction.salary ?? 0)
      const commissionPct = Number(cf.commission_percent ?? transaction.commission_percent ?? 0)
      const supplierPct = transaction.supplier_percent ?? 0
      const paymentSplit = selectedClient?.payment_split_json ?? []
      const candidateName = String(cf.candidate_name ?? transaction.candidate_name ?? '')
      const serviceType = transaction.service_type ?? ''
      // The deal's own advance (Repair 74: saved in custom_fields) or, when none was chosen, the client's
      // configuration — the same rule handleSave uses.
      const dealAdv = effectiveDealAdvance(cf, selectedClient)
      const advance = resolveAdvanceAmount(
        dealAdv.type || null,
        dealAdv.amount ? Number(dealAdv.amount) : null,
        salary,
        commissionPct,
      )

      const events = generateServiceBillingEvents({
        transactionId: transaction.id,
        salary,
        commissionPercent: commissionPct,
        workStartDate: transaction.work_start_date!,
        paymentSplit,
        advanceAmount: advance,
        supplierPercent: supplierPct,
        candidateName,
        serviceType,
        advanceBillingDate: transaction.entry_date,
        warrantyEndDate: isGiyusName(serviceType) ? transaction.warranty_end_date : null,
        warrantyDays: isGiyusName(serviceType) ? selectedClient?.warranty_days ?? null : null,
      })
      await upsertBillingEvents(transaction.id, events, controller.signal)

      const isApproved = !transaction.needs_approval || !!transaction.approved_at
      if (isApproved) {
        const todayIso = new Date().toISOString().slice(0, 10)
        await supabase
          .from('billing_events')
          .update({ status: 'to_bill' })
          .eq('transaction_id', transaction.id)
          .eq('status', 'pending')
          .lte('billing_date', todayIso)
          .abortSignal(controller.signal)
      }

      onGenerated()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'שגיאה')
    } finally {
      clearTimeout(timer)
      setLoading(false)
    }
  }

  return (
    <div className="space-y-1">
      <p className="text-xs text-amber-700">
        עסקה זו נוצרה לפני מערכת החיובים האוטומטית. לחץ ליצירת אירועי חיוב.
      </p>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <Button
        size="sm"
        variant="outline"
        className="text-purple-700 border-purple-300"
        disabled={loading || blocked}
        title={blocked ? blockedReason ?? 'ההשמה לא הושלמה — לא נוצרים אירועי חיוב אוטומטית' : undefined}
        onClick={handleGenerate}
      >
        {loading ? 'יוצר...' : 'צור אירועי חיוב'}
      </Button>
    </div>
  )
}

// Color scheme: gray = not yet actionable, blue = ready to invoice,
// amber = invoiced & awaiting payment, emerald/green = money received, red = cancelled.
// Green ALWAYS means "paid" — billed must not be green.
const STATUS_COLOR: Record<BillingEvent['status'], string> = {
  pending:   'bg-gray-400',
  to_bill:   'bg-blue-500',
  billed:    'bg-amber-400',
  paid:      'bg-emerald-600',
  cancelled: 'bg-red-400',
}

const STATUS_LABEL: Record<BillingEvent['status'], string> = {
  pending:   'ממתין',
  to_bill:   'לחיוב',
  billed:    'חויב',
  paid:      'שולם',
  cancelled: 'מבוטל',
}

function BillingEventRow({
  event,
  paymentTermsSpec,
  clientName,
  transactionApproved,
  onSaved,
  onDeleted,
  paperless,
  previewRow = null,
  sendPlan = null,
}: {
  event: BillingEvent
  paymentTermsSpec: PaymentTermSpec | null
  clientName: string
  transactionApproved: boolean
  onSaved: () => void
  onDeleted: () => void
  /** Repair 46: the same Paperless actions as דוחות חיוב (admin only; one shared component). */
  paperless: {
    isAdmin: boolean
    /** Repair 56: admin → receipt actions; administration → passive "ממתין להפקת חשבונית מס/קבלה". */
    role: string | null
    deal: Transaction
    link: PaperlessLink
    siblings: BillingEvent[]
    serviceName: string | null
  }
  /** Repair 74 (D4): what the next save does to this row. */
  previewRow?: PreviewRow | null
  /** Repair 83: the recommended send date of a גיוס placement event (null = none shown). */
  sendPlan?: SplitSendPlan | null
}) {
  // Repair 50: read-only "תזכורות תשלום: n · אחרונה dd/MM/yyyy" (admin only; shown when n > 0)
  const { data: reminderStats } = useReminderStats(paperless.isAdmin)
  const reminderStat = reminderStats?.get(event.id)
  const reminderLast = reminderStat?.last
    ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Jerusalem' }).format(new Date(reminderStat.last))
    : null
  const [invoiceNumber, setInvoiceNumber] = useState(event.invoice_number ?? '')
  const [invoiceDateInput, setInvoiceDateInput] = useState(event.invoice_date ?? '')
  const [receiptNumber, setReceiptNumber] = useState(event.receipt_number ?? '')
  // Repair 56: bumped after a payment date is saved on an invoiced row → opens the receipt dialog ("מסמך המשך", Repair 61) (admin only).
  const [receiptSignal, setReceiptSignal] = useState(0)
  // Part B3.1 (Repair 19, 2026-10-06): תאריך תשלום צפוי exists ONLY once a
  // חשבון עסקה has been issued — i.e. only when invoice_date is set. No more
  // falling back to billing_date (the system's plan, never a commitment).
  const hasInvoice = !!event.invoice_date
  const calculatedTaxDate = hasInvoice ? calculateTaxInvoiceDate(event.invoice_date!, paymentTermsSpec) : null
  // Repair 18: an invoice exists (so a due_date COULD be computed) but
  // isn't, and nobody manually overrode it — the client's payment terms are
  // missing or unparseable. Never shown as "—" (that means not applicable).
  const termsMissing = hasInvoice && calculatedTaxDate == null && !event.due_date_is_manual
  // New state (Repair 19): no חשבון עסקה yet — this is the NORMAL, common
  // lifecycle stage, not a data problem, and must read differently from
  // termsMissing.
  const notYetInvoiced = !hasInvoice && !event.due_date_is_manual
  const [dueDateInput, setDueDateInput] = useState(event.due_date ?? calculatedTaxDate ?? '')
  // Repair 36: תאריך שליחה ללקוח (automatic = תאריך הפקה) + נשלח ללקוח. Both exist
  // only once a חשבון עסקה number is set.
  const hasInvoiceNumber = !!event.invoice_number
  const [sendDateInput, setSendDateInput] = useState(event.invoice_send_date ?? '')
  const [paymentDateActual, setPaymentDateActual] = useState(event.payment_date ?? '')
  const [amountOverride, setAmountOverride] = useState(String(event.amount))
  const [savingField, setSavingField] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [deleting, setDeleting] = useState(false)
  // Repair 48: deleting an event of a לא הושלמה deal re-syncs the deal's net (DB trigger) to Σ its remaining
  // non-cancelled events — tell the user the new value before they confirm.
  const fallenDelete = paperless.deal.placement_status === 'not_completed'
  const fallenNewNet = paperless.siblings
    .filter((x) => x.id !== event.id && x.status !== 'cancelled')
    .reduce((sum, x) => sum + Math.round(Number(x.amount) * 100), 0) / 100

  const handleDelete = async () => {
    setDeleting(true)
    setRowError(null)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'AbortError')), 10000)
    try {
      const { error } = await supabase.from('billing_events').delete().eq('id', event.id).abortSignal(controller.signal)
      if (error) throw error
      onDeleted()
    } catch (err) {
      console.error('BillingEventRow delete error:', err)
      const isTimeout = err instanceof DOMException && err.name === 'AbortError'
      setRowError(isTimeout ? 'פג זמן — נסה שנית' : 'שגיאה במחיקה')
    } finally {
      clearTimeout(timer)
      setDeleting(false)
    }
  }

  useEffect(() => {
    setInvoiceNumber(event.invoice_number ?? '')
    setInvoiceDateInput(event.invoice_date ?? '')
    setReceiptNumber(event.receipt_number ?? '')
    setDueDateInput(event.due_date ?? calculatedTaxDate ?? '')
    setSendDateInput(event.invoice_send_date ?? '')
    setPaymentDateActual(event.payment_date ?? '')
    setAmountOverride(String(event.amount))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.id, event.invoice_number, event.invoice_date, event.receipt_number, event.due_date, event.invoice_send_date, event.payment_date, event.amount])

  // Repair 17: the ONLY status-computation + document-pairing logic lives in
  // buildBillingEventPatch (src/lib/billingEvents.ts) — never set status or
  // the paired date/number inline here again.
  const saveField = async (
    field: EditableBillingField,
    value: string | number | boolean,
    extra?: Record<string, unknown>,
  ): Promise<boolean> => {
    setSavingField(field)
    setRowError(null)
    const patch = buildBillingEventPatch(event, field, value, transactionApproved)
    Object.assign(patch, extra)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'AbortError')), 10000)
    try {
      const { error } = await supabase.from('billing_events').update(patch).eq('id', event.id).abortSignal(controller.signal)
      if (error) throw error
      onSaved()
      return true
    } catch (err) {
      console.error('BillingEventRow save error:', err)
      const isTimeout = err instanceof DOMException && err.name === 'AbortError'
      setRowError(isTimeout ? 'פג זמן — נסה שנית' : 'שגיאה בשמירה')
      return false
    } finally {
      clearTimeout(timer)
      setSavingField(null)
    }
  }

  const ILS = new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    maximumFractionDigits: 0,
  })
  const receiptLocked = event.paperless_receipt_status === 'issued' || event.paperless_receipt_status === 'issuing' || event.paperless_receipt_status === 'unknown'

  return (
    <Card className="p-3 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <span className={`inline-block w-2.5 h-2.5 rounded-full flex-shrink-0 ${STATUS_COLOR[event.status]}`} />
          <span className="text-sm font-medium">{event.description ?? '—'}</span>
          <Badge variant="outline" className="text-xs">{STATUS_LABEL[event.status]}</Badge>
          {event.status === 'cancelled' && event.cancelled_reason === 'placement_not_completed' && (
            <span className="text-xs text-red-600" data-testid="cancel-reason">בוטל — ההשמה לא הושלמה</span>
          )}
          {sendPlan && (
            <span
              className={`text-xs cursor-help border-b border-dotted ${sendPlan.clamped ? 'text-amber-700 border-amber-400' : 'text-purple-700 border-purple-300'}`}
              title={sendPlanTooltip(sendPlan)}
              data-testid={`send-plan-${event.event_index}`}
            >
              {recommendedLabel(sendPlan)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Input
            type="number"
            dir="ltr"
            className="h-7 w-28 text-sm font-bold text-purple-900"
            value={amountOverride}
            onChange={(e) => setAmountOverride(e.target.value)}
            onBlur={() => {
              const n = Number(amountOverride)
              if (amountOverride !== '' && !isNaN(n) && n !== event.amount) {
                void saveField('amount', n)
              }
            }}
            title={ILS.format(event.amount)}
          />
          {!deleteConfirm ? (
            <button
              type="button"
              onClick={() => setDeleteConfirm(true)}
              className="text-muted-foreground hover:text-red-500 transition-colors"
              title="מחק שורת חיוב"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-1 text-xs">
              {fallenDelete ? (
                <span className="text-red-600" data-testid="fallen-delete-confirm">
                  העסקה סומנה 'לא הושלמה'. מחיקת החיוב תעדכן את ערך העסקה ל־{ILS.format(fallenNewNet)}. למחוק?
                </span>
              ) : (
                <span className="text-red-600">מחק?</span>
              )}
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="text-red-600 hover:text-red-800 font-medium"
              >
                {deleting ? '...' : 'כן'}
              </button>
              <button
                type="button"
                onClick={() => setDeleteConfirm(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                ביטול
              </button>
            </div>
          )}
        </div>
      </div>

      {rowError && <p className="text-xs text-destructive text-right" dir="rtl">{rowError}</p>}
      {previewRow?.kind === 'update' && toAgorot(previewRow.amount) !== toAgorot(event.amount) && (
        <p className="text-xs text-purple-700" data-testid={`event-preview-${event.event_index}`}>
          בשמירה הסכום יתעדכן ל־{ILS.format(previewRow.amount)}
        </p>
      )}
      {previewRow?.kind === 'remove' && (
        <p className="text-xs text-amber-700" data-testid={`event-preview-${event.event_index}`}>
          השורה תוסר בשמירה
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2 border border-blue-100 rounded-lg p-3 bg-blue-50/30">
          <h4 className="text-xs font-semibold text-blue-800 flex items-center gap-1">
            <span className="inline-block w-2 h-2 rounded-full bg-blue-400" />
            חשבון עסקה
          </h4>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">מספר חשבון עסקה</Label>
              <Input
                className="h-7 text-sm"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                onBlur={() => {
                  if (invoiceNumber !== (event.invoice_number ?? '')) {
                    void saveField('invoice_number', invoiceNumber)
                  }
                }}
                placeholder={savingField === 'invoice_number' ? 'שומר...' : 'מספר חשבון'}
              />
              <PaperlessEventActions
                showLabels
                isAdmin={paperless.isAdmin}
                event={event}
                deal={paperless.deal}
                link={paperless.link}
                siblings={paperless.siblings}
                serviceName={paperless.serviceName}
                sendPlan={sendPlan}
                onChanged={onSaved}
                onError={setRowError}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">תאריך הפקה</Label>
              <Input
                type="date"
                className="h-7 text-sm"
                value={invoiceDateInput}
                onChange={(e) => setInvoiceDateInput(e.target.value)}
                onBlur={() => {
                  if (invoiceDateInput !== (event.invoice_date ?? '')) {
                    void saveField('invoice_date', invoiceDateInput)
                  }
                }}
              />
            </div>
          </div>
          {/* Repair 58 — מספר הקצאה of the חשבון עסקה (admin only): the stored value, or — for a console-issued bill — the R2 state. */}
          {paperless.isAdmin && event.invoice_number && (event.paperless_tax_confirm || event.paperless_issue_status === 'issued') && (
            <AllocationLine value={event.paperless_tax_confirm} amountAgorot={toAgorot(event.amount)} testId="deal-bill-allocation"
              refresh={event.paperless_issue_status === 'issued' ? { kind: 'bill', eventId: event.id, documentId: event.paperless_document_id, onRefreshed: () => onSaved() } : undefined} />
          )}
          {paperless.isAdmin && reminderStat && reminderStat.count > 0 && reminderLast && (
            <p className="text-xs text-muted-foreground" data-testid="reminder-summary">תזכורות תשלום: {reminderStat.count} · אחרונה {reminderLast}</p>
          )}
          {/* Part B1 (Repair 19, 2026-10-06): תאריך תשלום צפוי moved here from
              the receipt block — it's a property of the חשבון עסקה, computed
              from תאריך ההפקה above. תאריך חיוב מתוכנן (billing_date) no
              longer has a UI slot in this dialog — it's an internal
              scheduling field only (still drives the pending→to_bill
              worklist and the not-yet-invoiced sections elsewhere). */}
          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-blue-100">
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">
              תאריך תשלום צפוי
              {event.due_date_is_manual && (
                <span className="text-amber-600 mr-1">(ידני)</span>
              )}
              {!event.due_date_is_manual && !termsMissing && !notYetInvoiced && (
                <span className="text-purple-600 mr-1">(מחושב)</span>
              )}
              {!event.due_date_is_manual && termsMissing && (
                <span className="text-amber-600 mr-1">(תנאי תשלום חסרים)</span>
              )}
              {!event.due_date_is_manual && notYetInvoiced && (
                <span className="text-gray-500 mr-1">(טרם הופק חשבון עסקה)</span>
              )}
            </Label>
            <div className="flex gap-1 items-center">
              <Input
                type="date"
                className="h-7 text-sm"
                value={dueDateInput}
                onChange={(e) => setDueDateInput(e.target.value)}
                onBlur={() => {
                  if (dueDateInput !== (event.due_date ?? '')) {
                    const isManual = dueDateInput !== (calculatedTaxDate ?? '')
                    void saveField('due_date', dueDateInput, { due_date_is_manual: isManual })
                  }
                }}
              />
              {event.due_date_is_manual && (
                <button
                  type="button"
                  className="text-xs text-muted-foreground hover:text-foreground"
                  title="אפס לתאריך מחושב"
                  onClick={() => {
                    void saveField('due_date_is_manual', false)
                  }}
                >
                  ↩
                </button>
              )}
            </div>
            {termsMissing && (
              <p className="text-[11px] text-amber-600">
                תנאי תשלום לא מוגדרים ל{clientName} — ניתן להזין תאריך תשלום צפוי ידנית, או להגדיר תנאי תשלום בכרטיס הלקוח
              </p>
            )}
            {notYetInvoiced && (
              <p className="text-[11px] text-muted-foreground">
                יחושב לאחר הפקת חשבון עסקה — ניתן גם להזין תאריך ידנית כבר עכשיו
              </p>
            )}
          </div>
          {/* Repair 36: תאריך שליחה ללקוח + נשלח ללקוח — admin/administration (this block is
              never rendered for a recruiter). Automatic = תאריך הפקה; a manual value survives. */}
          <div className="space-y-1" data-testid="invoice-send-block">
            <Label className="text-[11px] text-muted-foreground">
              תאריך שליחה ללקוח
              {hasInvoiceNumber && event.invoice_send_date_is_manual && (
                <span className="text-amber-600 mr-1" data-testid="send-date-marker">(ידני)</span>
              )}
              {hasInvoiceNumber && !event.invoice_send_date_is_manual && (
                <span className="text-purple-600 mr-1" data-testid="send-date-marker">(מחושב)</span>
              )}
            </Label>
            <div className="flex gap-1 items-center">
              <Input
                type="date"
                className="h-7 text-sm"
                data-testid="invoice-send-date"
                value={sendDateInput}
                disabled={!hasInvoiceNumber}
                onChange={(e) => setSendDateInput(e.target.value)}
                onBlur={() => {
                  if (sendDateInput !== (event.invoice_send_date ?? '')) {
                    void saveField('invoice_send_date', sendDateInput)
                  }
                }}
              />
              {hasInvoiceNumber && event.invoice_send_date_is_manual && (
                <button
                  type="button"
                  className="text-xs text-muted-foreground hover:text-foreground"
                  title="אפס לתאריך מחושב"
                  data-testid="send-date-reset"
                  onClick={() => {
                    void saveField('invoice_send_date_is_manual', false)
                  }}
                >
                  ↩
                </button>
              )}
            </div>
            <label className={`flex items-center gap-2 text-xs pt-1 ${hasInvoiceNumber ? 'cursor-pointer' : 'opacity-60'}`}>
              <Checkbox
                checked={event.invoice_sent}
                disabled={!hasInvoiceNumber || savingField === 'invoice_sent'}
                onCheckedChange={(v) => void saveField('invoice_sent', !!v)}
                data-testid="invoice-sent-checkbox"
                aria-label="נשלח ללקוח"
              />
              נשלח ללקוח
            </label>
            {!hasInvoiceNumber && (
              <p className="text-[11px] text-muted-foreground">יוזן לאחר הפקת חשבון עסקה</p>
            )}
          </div>
          </div>
        </div>

        <div className="space-y-2 border border-green-100 rounded-lg p-3 bg-green-50/30">
          <h4 className="text-xs font-semibold text-green-800 flex items-center gap-1">
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
            חשבונית מס קבלה
          </h4>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">מספר חשבונית מס קבלה</Label>
              <Input
                className="h-7 text-sm"
                value={receiptNumber}
                onChange={(e) => setReceiptNumber(e.target.value)}
                onBlur={() => {
                  if (receiptNumber !== (event.receipt_number ?? '')) {
                    void saveField('receipt_number', receiptNumber)
                  }
                }}
                disabled={receiptLocked}
                title={receiptLocked ? 'חשבונית המס/קבלה מקושרת מפייפרלס — לשינוי השתמש ב"בטל קישור"' : undefined}
                placeholder={savingField === 'receipt_number' ? 'שומר...' : 'מספר חשבונית'}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">תאריך תשלום</Label>
              <Input
                type="date"
                className="h-7 text-sm"
                value={paymentDateActual}
                onChange={(e) => setPaymentDateActual(e.target.value)}
                onBlur={() => {
                  if (paymentDateActual !== (event.payment_date ?? '')) {
                    // Repair 56: on an invoiced row with no receipt, saving the date opens the receipt dialog ("מסמך המשך", Repair 61) (admin).
                    const opensReceipt = !!paymentDateActual && paperless.role === 'admin' && event.status !== 'cancelled' && !!event.invoice_number && !event.receipt_number
                    void saveField('payment_date', paymentDateActual).then((ok) => { if (ok && opensReceipt) setReceiptSignal((n) => n + 1) })
                  }
                }}
                disabled={receiptLocked || (!event.receipt_number && !event.invoice_number)}
                title={receiptLocked
                  ? 'חשבונית המס/קבלה מקושרת מפייפרלס — לשינוי השתמש ב"בטל קישור"'
                  : !event.receipt_number && !event.invoice_number ? 'יש להפיק חשבון עסקה תחילה' : undefined}
              />
            </div>
          </div>
          <PaperlessReceiptActions
            showLabels
            role={paperless.role}
            event={event}
            deal={paperless.deal}
            link={paperless.link}
            siblings={paperless.siblings}
            serviceName={paperless.serviceName}
            onChanged={onSaved}
            onError={setRowError}
            openIssueSignal={receiptSignal}
          />
          {/* Repair 58 — מספר הקצאה of the חשבונית מס/קבלה (admin only). */}
          {paperless.isAdmin && event.receipt_number && (event.paperless_receipt_tax_confirm || event.paperless_receipt_status === 'issued') && (
            <AllocationLine value={event.paperless_receipt_tax_confirm} amountAgorot={toAgorot(event.amount)} testId="deal-receipt-allocation"
              refresh={event.paperless_receipt_status === 'issued' ? { kind: 'receipt', eventId: event.id, documentId: event.paperless_receipt_document_id, onRefreshed: () => onSaved() } : undefined} />
          )}
        </div>
      </div>
    </Card>
  )
}
