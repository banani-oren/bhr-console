import {
  generateHadrachaBillingEvent,
  generateServiceBillingEvents,
  generateTimePeriodBillingEvent,
  reconcileFinalSalaryBillingEvents,
  resolveAdvanceAmount,
  type BillingEventDraft,
} from './billingEvents'
import { dealHasCandidate, isAdvanceEvent, isGiyusName } from './finance'
import type { BillingEvent, PaymentSplit } from './types'

// Repair 31: the billing-event drafts a deal save produces, extracted VERBATIM from
// TransactionDialog.handleSave so that two callers run the exact same engine:
//   • TransactionDialog (admin / administration) — in the browser, as before;
//   • the recruiter-save-deal Edge Function — server-side, because a recruiter session can
//     no longer read clients' billing terms or billing_events (accounting data).
// Pure: no I/O. The caller supplies the client's billing config and the deal's existing events.

export type AdvanceKind = 'fixed' | 'percent' | ''

/**
 * Repair 74 — the deal's OWN advance choice, persisted in custom_fields (before Repair 74 the dialog's override lived
 * only in component state, so reopening a deal and saving silently went back to the client's agreement):
 *   custom_fields.advance_type   = 'fixed' | 'percent' | 'none'   ('none' = "ללא מקדמה" chosen for this deal)
 *   custom_fields.advance_amount = number | null
 * Absent → the client's agreement (advance_type / advance_amount) is the default.
 */
export type DealAdvance = { type: AdvanceKind; amount: string; overridden: boolean }

export function dealAdvanceOverride(custom: Record<string, unknown> | null | undefined): DealAdvance | null {
  const t = custom?.advance_type
  if (t !== 'fixed' && t !== 'percent' && t !== 'none') return null
  const a = custom?.advance_amount
  return { type: t === 'none' ? '' : t, amount: t === 'none' || a == null || a === '' ? '' : String(a), overridden: true }
}

/** The effective advance of a deal: its own choice when saved, otherwise the client's agreement. */
export function effectiveDealAdvance(
  custom: Record<string, unknown> | null | undefined,
  client: { advance_type?: string | null; advance_amount?: number | string | null } | null | undefined,
): DealAdvance {
  const own = dealAdvanceOverride(custom)
  if (own) return own
  const t = client?.advance_type
  return {
    type: t === 'fixed' || t === 'percent' ? t : '',
    amount: client?.advance_amount != null && client.advance_amount !== '' ? String(client.advance_amount) : '',
    overridden: false,
  }
}

/** custom_fields keys written when the deal's advance was chosen in the dialog. */
export function advanceCustomFields(type: AdvanceKind, amount: string): { advance_type: 'fixed' | 'percent' | 'none'; advance_amount: number | null } {
  const n = amount.trim() === '' ? null : Number(amount)
  if (!type) return { advance_type: 'none', advance_amount: null }
  return { advance_type: type, advance_amount: n != null && Number.isFinite(n) ? n : null }
}

export type DealEventsInput = {
  /** Existing transaction id; a placeholder is used for a not-yet-inserted deal (the RPC resolves the real id). */
  editingId: string | null
  kind: 'service' | 'time_period'
  serviceTypeName: string
  entryDate: string
  workStartDate: string | null
  /** state.custom — salary, final_salary, commission_percent, candidate_name, execution_dates, workshop_name, net_invoice_amount */
  custom: Record<string, unknown>
  supplierPercent: number | null
  clientName: string
  periodStart: string | null
  periodEnd: string | null
  hoursTotal: number | string | null
  hourlyRate: number | string | null
  /** The client's billing config (already merged with any per-deal advance override by the caller). */
  paymentSplit: PaymentSplit[]
  advanceType: AdvanceKind
  advanceAmount: string
  existingEvents: BillingEvent[]
  /** final_salary changed AND the deal already has events (the admin dialog asks before setting this). */
  shouldReconcile: boolean
  /** a newPlaceholder id generator, injectable for tests; defaults to crypto.randomUUID */
  newId?: () => string
  /** Repair 40 / D8: the deal's תקופת אחריות מסתיימת — the last split event of a גיוס deal follows it. */
  warrantyEndDate?: string | null
  /** Repair 83: the client's warranty_days — a single-entry agreement with days = warranty_days is guarantee-tied. */
  warrantyDays?: number | null
  /** Repair 40 / D6: placement_status = 'not_completed' → no event is created or re-amounted by a save. */
  placementNotCompleted?: boolean
}

export type DealEventsResult = {
  events: BillingEventDraft[]
  reconcileWarning: string | null
  shouldGenerateEvents: boolean
  /** Repair 76: a גיוס deal with no candidate — only the advance may be generated */
  placementBlocked?: boolean
}

const toDraft = (e: BillingEvent): BillingEventDraft => ({
  transaction_id: e.transaction_id,
  event_index: e.event_index,
  amount: e.amount,
  description: e.description,
  billing_date: e.billing_date,
  status: e.status,
  invoice_number: e.invoice_number,
  payment_date: e.payment_date,
  receipt_number: e.receipt_number,
  advance_applied: e.advance_applied,
  supplier_amount: e.supplier_amount,
})

export function buildDealEvents(input: DealEventsInput): DealEventsResult {
  const {
    editingId, kind, serviceTypeName, entryDate, workStartDate: workStartInput, custom, supplierPercent,
    clientName, periodStart, periodEnd, hoursTotal, hourlyRate, paymentSplit, advanceType, advanceAmount,
    existingEvents, shouldReconcile,
  } = input
  const newId = input.newId ?? (() => crypto.randomUUID())
  const isGiyusNow = isGiyusName(serviceTypeName)
  const hasExistingEvents = existingEvents.length > 0
  // Repair 76 (Oren 2026-12-13): placement events exist only when the deal has a candidate (name OR number). A גיוס
  // deal without one gets at most its ADVANCE — whatever start date was typed — and the save RPC removes any
  // un-issued placement event it had. The remainder stays "על העץ" (isOpenRecruitment) until a candidate starts.
  const placementBlocked = kind === 'service' && isGiyusNow && !dealHasCandidate({ custom_fields: custom })
  const workStartRaw = placementBlocked ? null : workStartInput

  // Repair 40 / D6 — a לא הושלמה deal never gets generated or re-amounted events. The save RPC deletes
  // every pending/to_bill row not present in p_events, so the open events are carried forward untouched
  // (cancelled / billed / paid rows are never deleted by the RPC and keep their index).
  if (input.placementNotCompleted) {
    return {
      events: existingEvents
        .filter((e) => e.status === 'pending' || e.status === 'to_bill')
        .filter((e) => !placementBlocked || isAdvanceEvent(e)) // Repair 76: never carry a placement event without a candidate
        .map(toDraft),
      reconcileWarning: null,
      shouldGenerateEvents: false,
      placementBlocked,
    }
  }

  let events: BillingEventDraft[] = []
  let reconcileWarning: string | null = null
  // Split events need a work-start date (their billing_date is derived from it).
  const canGenerateSplits = kind === 'service' && !!workStartRaw
  // The advance does NOT — it is due the moment the placement is opened, so it
  // is emitted from תאריך פתיחה (entry_date) as soon as the client has an advance.
  const canGenerateAdvanceOnly = kind === 'service' && isGiyusNow && !workStartRaw
  // הדרכה bills as a single event, generated from the live price × execution-
  // dates + travel total (Batch 8 Phase 5) — mutually exclusive with the גיוס tracks.
  const isHadrachaNow = serviceTypeName === 'הדרכה'
  const canGenerateHadracha = kind === 'service' && isHadrachaNow
  // דיווח שעות bills as a single event per report, same shape as הדרכה.
  const canGenerateTimePeriod =
    kind === 'time_period' && !!periodEnd && (Number(hoursTotal) || 0) > 0
  const shouldGenerateEvents =
    canGenerateSplits || canGenerateAdvanceOnly || canGenerateHadracha || canGenerateTimePeriod

  if (canGenerateHadracha) {
    const executionDatesRaw = (custom.execution_dates as { date: string; hours?: number }[] | undefined) ?? []
    const executionDateStrings = executionDatesRaw.map((d) => d?.date).filter((d): d is string => !!d)
    // Same total the on-screen "סה"כ לחיוב" card shows and the useEffect
    // mirrors onto net_invoice_amount — reused here, not recomputed.
    const hadrachaAmount = Number(custom.net_invoice_amount) || 0
    const hadrachaEvent = generateHadrachaBillingEvent({
      transactionId: editingId ?? newId(),
      amount: hadrachaAmount,
      executionDates: executionDateStrings,
      entryDate,
      trainingName: String(custom.workshop_name ?? ''),
      serviceType: serviceTypeName,
      supplierPercent: supplierPercent ?? 0,
    })

    // The RPC's delete-then-insert only reinserts rows present in p_events, so a
    // manually-added event (always at index ≥2) that hasn't progressed yet must be
    // carried through explicitly or it would be wiped by every regeneration.
    const manualSurvivors = existingEvents
      .filter((e) => e.event_index !== 1 && (e.status === 'pending' || e.status === 'to_bill'))
      .map(toDraft)

    events = hadrachaEvent ? [hadrachaEvent, ...manualSurvivors] : manualSurvivors

    const existingIndex1 = existingEvents.find((e) => e.event_index === 1)
    const isLocked = existingIndex1 && (existingIndex1.status === 'billed' || existingIndex1.status === 'paid')
    if (isLocked && hadrachaEvent && Math.abs(hadrachaEvent.amount - existingIndex1.amount) > 0.005) {
      reconcileWarning =
        'אירוע החיוב של הדרכה זו כבר חויב — הסכום החדש לא עודכן אוטומטית. יש לעדכן ידנית או להוסיף אירוע נוסף.'
    }
  } else if (canGenerateTimePeriod) {
    const timePeriodEvent = generateTimePeriodBillingEvent({
      transactionId: editingId ?? newId(),
      hoursTotal: Number(hoursTotal) || 0,
      hourlyRate: Number(hourlyRate) || 0,
      clientName,
      periodStart: periodStart ?? '',
      periodEnd: periodEnd ?? '',
    })

    const manualSurvivors = existingEvents
      .filter((e) => e.event_index !== 1 && (e.status === 'pending' || e.status === 'to_bill'))
      .map(toDraft)

    events = [timePeriodEvent, ...manualSurvivors]

    const existingIndex1 = existingEvents.find((e) => e.event_index === 1)
    const isLocked = existingIndex1 && (existingIndex1.status === 'billed' || existingIndex1.status === 'paid')
    if (isLocked && Math.abs(timePeriodEvent.amount - existingIndex1.amount) > 0.005) {
      reconcileWarning =
        'אירוע החיוב של דוח השעות הזה כבר חויב — הסכום החדש לא עודכן אוטומטית. יש לעדכן ידנית או להוסיף אירוע נוסף.'
    }
  } else if (shouldGenerateEvents) {
    const workStartDate = workStartRaw || null
    // Never persisted — the RPC always resolves the real transaction_id server-side.
    const placeholderTxnId = editingId ?? newId()
    const expectedSalary = Number(custom.salary) || 0
    const finalSalaryVal = Number(custom.final_salary) || 0
    const effectiveSalary = isGiyusNow && finalSalaryVal > 0 ? finalSalaryVal : expectedSalary
    const commissionPct = Number(custom.commission_percent) || 0
    const supplierPct = supplierPercent ?? 0
    const advAmount = advanceAmount ? Number(advanceAmount) : null
    // Advance is always derived from expected salary — locked once generated,
    // never recalculated from final_salary.
    const advance = resolveAdvanceAmount(advanceType || null, advAmount, expectedSalary, commissionPct)

    // A transaction that previously held only an advance-only event must take the
    // full regeneration path once a work-start date is added.
    const hadOnlyAdvanceEvent =
      hasExistingEvents && existingEvents.length === 1 && existingEvents[0].event_index === 1
    const effectiveShouldReconcile = shouldReconcile && !hadOnlyAdvanceEvent

    if (effectiveShouldReconcile && workStartDate) {
      const { toUpsert, warning } = reconcileFinalSalaryBillingEvents({
        transactionId: placeholderTxnId,
        existingEvents,
        finalSalary: effectiveSalary,
        commissionPercent: commissionPct,
        workStartDate,
        paymentSplit,
        advanceAmount: advance,
        supplierPercent: supplierPct,
        candidateName: String(custom.candidate_name ?? ''),
        serviceType: serviceTypeName,
        warrantyEndDate: isGiyusNow ? input.warrantyEndDate ?? null : null,
        warrantyDays: isGiyusNow ? input.warrantyDays ?? null : null,
      })
      events = toUpsert
      reconcileWarning = warning
    } else {
      events = generateServiceBillingEvents({
        transactionId: placeholderTxnId,
        salary: effectiveSalary,
        commissionPercent: commissionPct,
        workStartDate,
        paymentSplit,
        advanceAmount: advance,
        supplierPercent: supplierPct,
        candidateName: String(custom.candidate_name ?? ''),
        serviceType: serviceTypeName,
        advanceBillingDate: entryDate,
        warrantyEndDate: isGiyusNow ? input.warrantyEndDate ?? null : null,
        warrantyDays: isGiyusNow ? input.warrantyDays ?? null : null,
      })
    }
  }

  return { events, reconcileWarning, shouldGenerateEvents, placementBlocked }
}

// ── Repair 74 — live preview of what a save will do to the billing events (D4) ──────────────────────────────────────
// Mirrors save_transaction_with_events: every pending / to_bill row without a Paperless issue on record is deleted and
// the drafts are inserted at the indices no surviving row occupies. Pure — the dialog shows it BEFORE save.
export type PreviewRow = {
  event_index: number
  kind: 'keep' | 'update' | 'remove' | 'add'
  amount: number
  oldAmount: number | null
  description: string | null
  billing_date: string | null
  advance: boolean
}

const survivesSave = (e: Pick<BillingEvent, 'status' | 'paperless_issue_status'>) =>
  !(e.status === 'pending' || e.status === 'to_bill') ||
  ['issuing', 'unknown', 'issued'].includes(String(e.paperless_issue_status ?? ''))

export function previewSaveOutcome(existing: BillingEvent[], drafts: BillingEventDraft[]): PreviewRow[] {
  const occupied = new Set(existing.filter(survivesSave).map((e) => e.event_index))
  const byIndex = new Map(drafts.filter((d) => !occupied.has(d.event_index)).map((d) => [d.event_index, d]))
  const rows: PreviewRow[] = []
  for (const e of existing) {
    const d = byIndex.get(e.event_index)
    if (survivesSave(e)) {
      rows.push({ event_index: e.event_index, kind: 'keep', amount: Number(e.amount), oldAmount: Number(e.amount), description: e.description, billing_date: e.billing_date, advance: Number(e.advance_applied) > 0 })
    } else if (d) {
      rows.push({ event_index: e.event_index, kind: 'update', amount: Number(d.amount), oldAmount: Number(e.amount), description: d.description, billing_date: d.billing_date, advance: Number(d.advance_applied) > 0 })
      byIndex.delete(e.event_index)
    } else {
      rows.push({ event_index: e.event_index, kind: 'remove', amount: 0, oldAmount: Number(e.amount), description: e.description, billing_date: e.billing_date, advance: Number(e.advance_applied) > 0 })
    }
  }
  for (const d of byIndex.values()) {
    rows.push({ event_index: d.event_index, kind: 'add', amount: Number(d.amount), oldAmount: null, description: d.description, billing_date: d.billing_date, advance: Number(d.advance_applied) > 0 })
  }
  return rows.sort((a, b) => a.event_index - b.event_index)
}

/** Repair 74 — the deal's fee as the dialog shows it live: total fee, the advance, and the remainder after it (₪, 2 dp). */
export function feePreview(p: { salary: number; finalSalary: number; commissionPct: number; isGiyus: boolean; advanceType: AdvanceKind; advanceAmount: string }) {
  const effSalary = p.isGiyus && p.finalSalary > 0 ? p.finalSalary : p.salary
  const fee = effSalary > 0 && p.commissionPct > 0 ? Math.round(effSalary * (p.commissionPct / 100) * 100) / 100 : null
  const advance = resolveAdvanceAmount(p.advanceType || null, p.advanceAmount ? Number(p.advanceAmount) : null, p.salary, p.commissionPct)
  const remainder = fee != null ? Math.round(Math.max(fee - advance, 0) * 100) / 100 : null
  return { fee, advance, remainder }
}
