import { supabase } from '@/lib/supabase'
import { addBusinessDays } from '@/lib/ilCalendar'
import { computeHoursInvoiceAmount } from '@/lib/finance'
import type { BillingEvent, PaymentSplit } from '@/lib/types'

/**
 * A payment-terms string resolves to exactly one of two date shapes, never
 * both (Repair 19, 2026-10-06):
 *
 *   'eom'      — last day of the reference date's month, + N calendar days
 *                (שוטף, שוטף+N, bare integer N) — unchanged since Repair 18.
 *   'business' — the reference date + N business days, Sunday-Thursday
 *                (מיידי = 5 business days — Oren, 2026-10-06: "לתשלום מיידי
 *                אומר שהתשלום יתקבל בתוך 5 ימי עסקים"). Since Repair 32 (2026-10-19)
 *                a business day is a legal Israeli workday: Sunday–Thursday and not an official
 *                non-working day (src/lib/ilCalendar.ts / table il_non_working_days).
 *
 * Matched pair with `bhr_payment_term_spec()` in
 * `20261006_business_days_and_event_index.sql` — change both together or
 * the client-side preview and the DB-persisted value will disagree.
 */
export type PaymentTermShape = 'eom' | 'business'
export type PaymentTermSpec = { shape: PaymentTermShape; days: number }

const BUSINESS_TERM_VARIANTS = new Set(['מיידי', 'מידי', 'לתשלוםמיידי', 'תשלוםמיידי'])

/**
 * Parses a client's payment_terms string into a shape + day count. Returns
 * `null` when the terms are NOT usable — missing, empty/whitespace, or a
 * non-empty string this parser doesn't recognise. Repair 18 (2026-10-04):
 * this used to default to 30, which made "no terms configured", "terms I
 * couldn't read" (an RLS leak — see bhr_billing_event_payment_terms), and "a
 * terms string I can't parse" all produce an identical, confident-looking
 * invented date nobody decided on. **Never reintroduce `?? 30` / `|| 30` on
 * this function's result** — a missing due_date is a real signal the UI
 * must show, not paper over.
 */
export function parsePaymentTermSpec(terms: string | null | undefined): PaymentTermSpec | null {
  if (!terms || !String(terms).trim()) return null
  const s = String(terms).replace(/\s+/g, '')
  if (BUSINESS_TERM_VARIANTS.has(s)) return { shape: 'business', days: 5 }
  if (s === 'שוטף') return { shape: 'eom', days: 0 }
  let m = s.match(/^שוטף\+?(\d+)(?:יום)?$/)
  if (m) return { shape: 'eom', days: Number(m[1]) }
  m = s.match(/^(\d+)(?:יום)?$/)
  if (m) return { shape: 'eom', days: Number(m[1]) }
  return null
}

export function addDays(iso: string, days: number): string {
  const d = new Date(iso)
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * N business days after an ISO "YYYY-MM-DD" date — Israeli workdays (Sun–Thu, minus the official
 * non-working days). Lives in ilCalendar.ts; re-exported here. Matched pair with the SQL
 * `bhr_add_business_days()` (Repair 32).
 */
export { addBusinessDays }

/**
 * Last calendar day of the month of an ISO "YYYY-MM-DD" date, computed in UTC
 * (same approach as calculateTaxInvoiceDate) to avoid local-vs-UTC drift.
 */
export function endOfMonth(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) return iso
  const year = Number(m[1])
  const month = Number(m[2]) // 1-12
  const eom = new Date(Date.UTC(year, month, 0)) // day 0 of next month = last of this
  return eom.toISOString().slice(0, 10)
}

/**
 * Calculates the expected payment date (תאריך תשלום צפוי) from the real
 * invoice date (תאריך הפקה) and the client's parsed payment-term spec:
 * - 'eom'      — advance to the last day of the invoice month, then add N days
 * - 'business' — add N Israeli workdays directly
 *
 * Example ('eom'): invoice 11 May 2026, days=30 → end of May (31 May) + 30 = 30 June 2026
 * Example ('business'): invoice Wed 7 Oct 2026, days=5 → 14 Oct 2026 (Oren's worked example, 2026-10-06)
 *
 * Calendar arithmetic is done in UTC to avoid local-vs-UTC drift when the input
 * "YYYY-MM-DD" is parsed as UTC midnight by the Date constructor.
 *
 * The Postgres function `bhr_calc_due_date` (migration 20260913_due_date.sql;
 * two-shape since `20261006_business_days_and_event_index.sql` — Repair 19)
 * is the authoritative, DB-persisted implementation of this same formula.
 * This client-side copy is only a live preview shown in TransactionDialog
 * before a row is saved.
 *
 * **Part B3.1 (Repair 19, 2026-10-06): `invoiceDate` must be the real
 * invoice_date ONLY — never `invoice_date ?? billing_date`.** Before a
 * חשבון עסקה is issued there is no expected payment date, full stop; callers
 * must not call this function at all when `invoice_date` is null (see
 * TransactionDialog's `hasInvoice` gate).
 *
 * Returns `null` when `spec` is `null` (Repair 18) — no usable terms means
 * no תאריך תשלום צפוי, not a guessed one.
 */
export function calculateTaxInvoiceDate(invoiceDate: string, spec: PaymentTermSpec | null): string | null {
  if (spec == null) return null
  if (spec.shape === 'business') return addBusinessDays(invoiceDate, spec.days)
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(invoiceDate)
  if (!m) return invoiceDate
  const year = Number(m[1])
  const month = Number(m[2]) // 1-12
  // Last day of the invoice month, plus the additional days, all in UTC.
  const eom = new Date(Date.UTC(year, month, 0)) // month is 1-based here so day 0 of next month = last of this
  eom.setUTCDate(eom.getUTCDate() + spec.days)
  return eom.toISOString().slice(0, 10)
}

/**
 * The ONLY place billing_events.status is computed — Repair 17 (2026-10-03).
 * Every save path (TransactionDialog's BillingEventRow, BillingReports'
 * BillingEventDashRow) must route status changes through this function (via
 * buildBillingEventPatch below), never set `status` by hand inline — that
 * drift is exactly what let the two screens' status logic disagree before.
 *
 *   cancelled  — set manually; nothing here overrides it (מבוטל)
 *   paid       — receipt_number present (שולם)
 *   billed     — invoice_number present, no receipt (ממתין לתשלום)
 *   to_bill    — no invoice, transaction approved, billing_date <= today (טרם חויב — לחיוב עכשיו)
 *   pending    — no invoice, and (not approved OR billing_date > today) (טרם חויב)
 */
export function computeEventStatus(
  event: Pick<BillingEvent, 'status' | 'billing_date' | 'invoice_number' | 'receipt_number'>,
  transactionApproved: boolean,
): BillingEvent['status'] {
  if (event.status === 'cancelled') return 'cancelled'
  // receipt_number = חשבונית מס קבלה number → payment confirmed
  if (event.receipt_number) return 'paid'
  // invoice_number = חשבון עסקה number → proforma sent
  if (event.status === 'billed' || event.invoice_number) return 'billed'
  if (!transactionApproved) return 'pending'
  const today = new Date().toISOString().slice(0, 10)
  if (event.billing_date && event.billing_date <= today) return 'to_bill'
  return 'pending'
}

/** The four stored statuses collapse into these UI buckets for filters/reports. */
export type CollectionBucket = 'not_billed' | 'awaiting_payment' | 'paid' | 'cancelled'

export function collectionBucket(status: BillingEvent['status']): CollectionBucket {
  switch (status) {
    case 'cancelled': return 'cancelled'
    case 'paid': return 'paid'
    case 'billed': return 'awaiting_payment'
    case 'pending':
    case 'to_bill':
    default:
      return 'not_billed'
  }
}

/**
 * Repair 49 — THE "planned but not yet invoiced" rule of דוח צפי גבייה (section 4): open (pending / to_bill),
 * planned billing_date on or before the month end. Shared by CollectionForecastDialog and the admin
 * dashboard's 3-month forecast so the two can never drift.
 */
export function isPlannedNotBilledBy(
  e: { status: BillingEvent['status']; billing_date: string | null },
  monthEnd: string,
): boolean {
  return collectionBucket(e.status) === 'not_billed' && !!e.billing_date && e.billing_date <= monthEnd
}

/**
 * The client is late paying an issued invoice — תאריך תשלום צפוי renders red.
 * Part B3.2 (Repair 19, 2026-10-06): פיגור requires a חשבון עסקה to have
 * actually been issued (invoice_date present) — explicit, not just inferred
 * from status, so this stays correct even in the (currently nonexistent)
 * edge case of a 'billed' row whose invoice_date was cleared independently
 * of its invoice_number.
 */
export function isOverduePayment(
  e: Pick<BillingEvent, 'status' | 'invoice_date' | 'due_date'>,
  today: string,
): boolean {
  return e.status === 'billed' && !!e.invoice_date && !!e.due_date && e.due_date < today
}

/**
 * We are late issuing the invoice — תאריך חיוב מתוכנן renders red. Evaluated
 * and kept as-is in Repair 19 (Part B3.2): billing_date remains a real
 * internal scheduling anchor (it still drives the pending→to_bill
 * transition), so "we're late issuing per the system's own plan" is still a
 * meaningful, correctly-driven signal — nothing to remove or fix here.
 */
export function isDueToInvoice(
  e: Pick<BillingEvent, 'status' | 'billing_date'>,
  today: string,
): boolean {
  void today // status already encodes "billing_date <= today" — kept for signature symmetry with isOverduePayment
  return e.status === 'to_bill'
}

/**
 * Repair 36 (2026-10-19): an issued חשבון עסקה that should already have gone to
 * the client and has not — the ONE predicate behind the BillingReports
 * "טרם נשלחו ללקוח" filter, the red dot and the system-open popup. `today` is
 * an Asia/Jerusalem "YYYY-MM-DD" string.
 */
export function isUnsentInvoiceDue(
  e: Pick<BillingEvent, 'status' | 'invoice_number' | 'invoice_sent' | 'invoice_send_date'>,
  today: string,
): boolean {
  return (
    !!e.invoice_number &&
    !e.invoice_sent &&
    e.status !== 'paid' &&
    e.status !== 'cancelled' &&
    !!e.invoice_send_date &&
    e.invoice_send_date <= today
  )
}

export type EditableBillingField =
  | 'invoice_number' | 'invoice_date'
  | 'receipt_number' | 'payment_date'
  | 'amount' | 'billing_date' | 'due_date' | 'due_date_is_manual'
  | 'invoice_sent' | 'invoice_send_date' | 'invoice_send_date_is_manual'

/**
 * Builds the full patch for a single-field edit on an existing billing_event
 * row: applies the §3.3 document-pairing rules (a document's number and date
 * are set and cleared together) and then recomputes `status` via
 * computeEventStatus — the only two places the UI is allowed to touch either.
 * Shared by TransactionDialog's BillingEventRow and BillingReports'
 * BillingEventDashRow so their status/pairing logic can never diverge again.
 */
export function buildBillingEventPatch(
  event: Pick<BillingEvent, 'status' | 'billing_date' | 'invoice_number' | 'invoice_date' | 'receipt_number' | 'payment_date'>,
  field: EditableBillingField,
  value: string | number | boolean,
  transactionApproved: boolean,
): Record<string, unknown> {
  const patch: Record<string, unknown> = { [field]: value === '' ? null : value }

  if (field === 'invoice_number') {
    if (value && !event.invoice_date) patch.invoice_date = new Date().toISOString().slice(0, 10)
    else if (!value) {
      patch.invoice_date = null
      // Repair 36: the sending state goes with the document (the DB trigger does the same).
      patch.invoice_sent = false
      patch.invoice_send_date = null
      patch.invoice_send_date_is_manual = false
    }
  }
  // Repair 36: a hand-typed send date is a manual override unless it equals the
  // computed one (= invoice_date); clearing it hands the date back to the trigger.
  if (field === 'invoice_send_date') {
    patch.invoice_send_date_is_manual = !!value && value !== event.invoice_date
  }
  if (field === 'receipt_number') {
    if (value && !event.payment_date) patch.payment_date = new Date().toISOString().slice(0, 10)
    else if (!value) patch.payment_date = null
  }

  // computeEventStatus's `event.status === 'billed'` branch is a deliberate
  // one-way lock for its OTHER caller (regeneration, which must never
  // downgrade an already-billed/paid row it doesn't have fresh data for) —
  // but that same stickiness would silently block demotion here: clearing
  // invoice_number on a billed row would compute 'billed' forever, since the
  // OLD status rides along in nextEvent. Reset to a neutral baseline (never
  // 'billed'/'paid' themselves, since those are only ever reached via a
  // present invoice/receipt number below) so status is derived fresh from
  // the patched fields — except 'cancelled', which must stay sticky exactly
  // as computeEventStatus's own first check intends.
  const neutralStatus = event.status === 'cancelled' ? 'cancelled' : 'pending'
  const nextEvent = { ...event, ...patch, status: neutralStatus } as Pick<BillingEvent, 'status' | 'billing_date' | 'invoice_number' | 'receipt_number'>
  patch.status = computeEventStatus(nextEvent, transactionApproved)
  return patch
}

// due_date / due_date_is_manual are intentionally omitted: they are computed
// and persisted by the DB trigger `trg_billing_events_due_date` on insert,
// never set by draft-generation code. invoice_date is omitted for the same
// reason as it: a document date entered by hand, never by a generator.
export type BillingEventDraft = Omit<BillingEvent, 'id' | 'created_at' | 'updated_at' | 'due_date' | 'due_date_is_manual' | 'invoice_date' | 'invoice_sent' | 'invoice_send_date' | 'invoice_send_date_is_manual'>

// ── Repair 83 (Oren 20/12/2026) — recommended send date = the planned date (billing_date) ─────────────────────────
// "המערכת תחשב את תום האחריות ותמליץ על תאריך של 10 ימים לפני תפוגת האחריות לשליחת החשבוניות. בחלוקת תשלום,
// התשלום הראשון יקבל המלצה בהתאם להסכם."
/** The guarantee-tied payment is sent this many calendar days before the guarantee ends. */
export const SEND_BEFORE_WARRANTY_END_DAYS = 10

/**
 * Index of the split entry tied to the END of the guarantee, or -1.
 * - multi-entry agreement: its LAST entry when that entry has days > 0 (the Repair 40 / D8 condition);
 * - single-entry agreement: its only entry when days > 0 AND days === the client's warranty_days (the agreement model
 *   has no explicit flag — equality with the guarantee period is the marker, Repair 83 §A).
 */
export function guaranteeTiedSplitIndex(split: PaymentSplit[], warrantyDays?: number | null): number {
  if (split.length === 0) return -1
  const last = split.length - 1
  const s = split[last]
  if (!(Number(s.days) > 0)) return -1
  if (split.length > 1) return last
  return warrantyDays != null && warrantyDays > 0 && Number(s.days) === Number(warrantyDays) ? last : -1
}

export type SplitSendPlan = {
  /** the recommended send date = the planned billing_date */
  date: string
  /** 'agreement' = work_start_date + split.days · 'guarantee' = warranty_end_date − 10 days */
  basis: 'agreement' | 'guarantee'
  /** the split entry's days (tooltip "לפי ההסכם: X ימים מתחילת העבודה") */
  days: number
  /** the guarantee end used (guarantee basis only) */
  warrantyEnd: string | null
  /** warranty_end − 10 fell before the first payment / the start date → the later date was used */
  clamped: boolean
}

const isIsoDate = (v: string | null | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}/.test(v)

/**
 * THE rule for the planned (= recommended send) date of one split event of a placement. Pure.
 * Guarantee-tied entry with a valid warranty end (≥ start): max(warranty_end − 10, first payment's date, start);
 * every other entry (and a deal without a warranty date): work_start_date + days — unchanged.
 */
export function splitSendPlan(params: {
  split: PaymentSplit[]
  splitIndex: number
  workStartDate: string
  warrantyEndDate?: string | null
  warrantyDays?: number | null
}): SplitSendPlan {
  const { split, splitIndex, workStartDate } = params
  const start = workStartDate.slice(0, 10)
  const s = split[splitIndex]
  const days = Number(s?.days ?? 0)
  const agreement: SplitSendPlan = { date: addDays(start, days), basis: 'agreement', days, warrantyEnd: null, clamped: false }
  const w = params.warrantyEndDate
  if (splitIndex !== guaranteeTiedSplitIndex(split, params.warrantyDays) || !isIsoDate(w) || w.slice(0, 10) < start) return agreement
  const warrantyEnd = w.slice(0, 10)
  const recommended = addDays(warrantyEnd, -SEND_BEFORE_WARRANTY_END_DAYS)
  const firstPayment = split.length > 1 ? addDays(start, Number(split[0].days ?? 0)) : start
  const floor = firstPayment > start ? firstPayment : start
  return recommended < floor
    ? { date: floor, basis: 'guarantee', days, warrantyEnd, clamped: true }
    : { date: recommended, basis: 'guarantee', days, warrantyEnd, clamped: false }
}

/** Whole calendar days from `fromIso` to `toIso` (negative when `toIso` is earlier). */
export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso.slice(0, 10) + 'T00:00:00Z') - Date.parse(fromIso.slice(0, 10) + 'T00:00:00Z')) / 86_400_000)
}

/**
 * Which split entry a stored placement event belongs to, or -1 (advance, manual "+ הוסף אירוע", other shapes).
 * Generated layout: advance at event_index 1 when present, splits at the next indices; the description ends with
 * the entry's "N%". Both must agree — a manual row never gets a recommendation.
 */
export function eventSplitIndex(
  event: Pick<BillingEvent, 'event_index' | 'description' | 'advance_applied'>,
  events: Pick<BillingEvent, 'event_index' | 'description' | 'advance_applied'>[],
  split: PaymentSplit[],
): number {
  if (Number(event.advance_applied ?? 0) > 0 || /מקדמה/.test(event.description ?? '')) return -1
  const eff = split.length > 0 ? split : [{ percent: 100, days: 0 }]
  const hasAdvance = events.some((e) => e.event_index === 1 && (Number(e.advance_applied ?? 0) > 0 || /מקדמה/.test(e.description ?? '')))
  const i = event.event_index - 1 - (hasAdvance ? 1 : 0)
  if (i < 0 || i >= eff.length) return -1
  return new RegExp(`(^|·\\s*)${eff[i].percent}%\\s*$`).test((event.description ?? '').trim()) ? i : -1
}

export function generateServiceBillingEvents(params: {
  transactionId: string
  salary: number
  commissionPercent: number
  workStartDate: string | null
  paymentSplit: PaymentSplit[]
  advanceAmount: number
  supplierPercent: number
  candidateName: string
  serviceType: string
  advanceBillingDate?: string | null
  /**
   * Repair 40 / D8 (גיוס only — the caller passes it only for גיוס): when the deal has a
   * warranty_end_date and the client's split has more than one entry whose LAST entry has
   * days > 0, the last split event is due at the end of the guarantee period — it follows
   * warranty_end_date instead of work_start_date + days. Otherwise unchanged.
   * Repair 83: that event is planned 10 days BEFORE the warranty end (`splitSendPlan`), and a single-entry agreement
   * whose days equal the client's warranty_days is guarantee-tied too.
   */
  warrantyEndDate?: string | null
  /** Repair 83: the client's warranty_days — marks a single-entry agreement as guarantee-tied. */
  warrantyDays?: number | null
}): BillingEventDraft[] {
  const { transactionId, salary, commissionPercent, workStartDate,
          paymentSplit, advanceAmount, supplierPercent, candidateName, serviceType,
          advanceBillingDate, warrantyEndDate, warrantyDays } = params

  const totalCommission = salary * (commissionPercent / 100)

  const events: BillingEventDraft[] = []
  const advance = Math.round((advanceAmount ?? 0) * 100) / 100
  const hasAdvance = advance > 0
  let eventIndex = 1

  if (hasAdvance) {
    const advanceSupplierAmt = Math.round(advance * (supplierPercent / 100) * 100) / 100
    events.push({
      transaction_id: transactionId,
      event_index: eventIndex++,
      amount: advance,
      description: [serviceType, candidateName, 'מקדמה'].filter(Boolean).join(' · '),
      billing_date: advanceBillingDate ?? workStartDate,
      status: 'pending' as const,
      invoice_number: null,
      payment_date: null,
      receipt_number: null,
      advance_applied: advance,
      supplier_amount: advanceSupplierAmt,
    })
  }

  // Advance-only mode: no work-start date yet, so split events (whose dates
  // are derived from it) can't be computed. The advance is emitted alone —
  // see Batch 8 Phase 3.
  if (!workStartDate) {
    return events
  }

  const split: PaymentSplit[] = paymentSplit.length > 0
    ? paymentSplit
    : [{ percent: 100, days: 0 }]

  // Remaining commission after the advance is split across the client's payment
  // terms exactly as before the advance existed — payment_split_json percentages
  // always apply to what's left to collect, not the original gross total.
  const remaining = hasAdvance ? Math.max(totalCommission - advance, 0) : totalCommission

  for (const [si, s] of split.entries()) {
    const gross = remaining * (s.percent / 100)
    const supplierAmt = Math.round(gross * (supplierPercent / 100) * 100) / 100
    const amount = Math.round(gross * 100) / 100
    const billingDate = splitSendPlan({ split, splitIndex: si, workStartDate, warrantyEndDate, warrantyDays }).date
    const description = [serviceType, candidateName, `${s.percent}%`].filter(Boolean).join(' · ')

    events.push({
      transaction_id: transactionId,
      event_index: eventIndex++,
      amount,
      description,
      billing_date: billingDate,
      status: 'pending' as const,
      invoice_number: null,
      payment_date: null,
      receipt_number: null,
      advance_applied: 0,
      supplier_amount: supplierAmt,
    })
  }

  return events
}

/**
 * הדרכה (training) transactions bill as a single event for the whole
 * engagement. The amount is the figure the dialog already computes and
 * displays live (מחיר הדרכה × number of execution dates + travel), which is
 * mirrored onto net_invoice_amount on save.
 *
 * billing_date = the LAST execution date — a training is invoiced once it has
 * been delivered, not when it was booked. With no execution dates recorded
 * yet, fall back to the transaction's entry_date (תאריך פתיחה) so the event
 * still exists and can be corrected by hand.
 */
export function generateHadrachaBillingEvent(params: {
  transactionId: string
  amount: number
  executionDates: string[]     // ISO yyyy-mm-dd, unsorted is fine
  entryDate: string
  trainingName: string
  serviceType: string
  supplierPercent: number
}): BillingEventDraft | null {
  const { transactionId, amount, executionDates, entryDate, trainingName, serviceType, supplierPercent } = params

  const roundedAmount = Math.round(amount * 100) / 100
  if (roundedAmount <= 0) return null

  const validDates = executionDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
  const billingDate = validDates.sort().at(-1) ?? entryDate
  const supplierAmt = Math.round(roundedAmount * (supplierPercent / 100) * 100) / 100

  return {
    transaction_id: transactionId,
    event_index: 1,
    amount: roundedAmount,
    description: [serviceType, trainingName].filter(Boolean).join(' · '),
    billing_date: billingDate,
    status: 'pending' as const,
    invoice_number: null,
    payment_date: null,
    receipt_number: null,
    advance_applied: 0,
    supplier_amount: supplierAmt,
  }
}

/**
 * Hours (time_period) transactions bill as a single event per report.
 *
 * billing_date = the LAST DAY OF THE MONTH the report covers (Oren,
 * 2026-10-03): advance to the end of periodEnd's month (falling back to
 * periodStart, then today, if periodEnd is missing). Payment terms are
 * applied ONLY by the due_date trigger on top of this — never baked in here,
 * or the client's שוטף+X gets double-counted (the bug this replaces).
 */
export function generateTimePeriodBillingEvent(params: {
  transactionId: string
  hoursTotal: number
  hourlyRate: number
  clientName: string
  periodStart: string
  periodEnd: string
}): BillingEventDraft {
  const { transactionId, hoursTotal, hourlyRate, clientName,
          periodStart, periodEnd } = params
  const amount = computeHoursInvoiceAmount(hoursTotal, hourlyRate) ?? 0
  const billingDate = endOfMonth(periodEnd || periodStart || new Date().toISOString().slice(0, 10))

  return {
    transaction_id: transactionId,
    event_index: 1,
    amount,
    description: `שעות עבודה · ${clientName} · ${periodStart} – ${periodEnd}`,
    billing_date: billingDate,
    status: 'pending' as const,
    invoice_number: null,
    payment_date: null,
    receipt_number: null,
    advance_applied: 0,
    supplier_amount: 0,
  }
}

export async function upsertBillingEvents(
  transactionId: string,
  events: BillingEventDraft[],
  signal: AbortSignal = new AbortController().signal,
): Promise<void> {
  // Delete only events that haven't progressed — billed/paid/cancelled stay untouched.
  await supabase
    .from('billing_events')
    .delete()
    .eq('transaction_id', transactionId)
    .in('status', ['pending', 'to_bill'])
    .abortSignal(signal)

  if (events.length === 0) return

  // After the delete, some event_index values may still exist (billed/paid/cancelled).
  // Inserting a duplicate index causes a phantom row — skip those indices.
  const { data: surviving } = await supabase
    .from('billing_events')
    .select('event_index')
    .eq('transaction_id', transactionId)
    .abortSignal(signal)

  const occupiedIndices = new Set((surviving ?? []).map((r: { event_index: number }) => r.event_index))
  const toInsert = events.filter((e) => !occupiedIndices.has(e.event_index))

  if (toInsert.length === 0) return

  const { error } = await supabase.from('billing_events').insert(toInsert).abortSignal(signal)
  if (error) throw error
}

export async function cancelFutureBillingEvents(
  transactionId: string,
  workEndDate: string,
  signal: AbortSignal = new AbortController().signal,
): Promise<void> {
  const { error } = await supabase
    .from('billing_events')
    .update({ status: 'cancelled' })
    .eq('transaction_id', transactionId)
    .in('status', ['pending', 'to_bill'])
    .gt('billing_date', workEndDate)
    .abortSignal(signal)
  if (error) throw error
}

/**
 * The advance (מקדמה) is a PART OF THE COMMISSION, never an extra charge.
 *
 *  - 'fixed'   → a flat ₪ amount, capped at the total commission
 *  - 'percent' → that percentage OF THE COMMISSION
 *                (commission itself is salary × commissionPct / 100)
 *
 * Confirmed with Oren 2026-08-22: עמלה 75%, מקדמה 30%, שכר ₪10,000
 * → commission ₪7,500 → advance ₪2,250, remaining ₪5,250.
 * Previously this computed `salary × pct/100` (a % of GROSS SALARY), which
 * coincides with the correct value only when commission_percent === 100.
 *
 * Repair 74 (Oren 2026-12-13): a FIXED advance is billed when work on the position starts — often before the salary
 * is known. With no salary (fee unknown) the fixed amount stands as entered (no cap can be computed); once a salary
 * exists the cap applies as before. A PERCENT advance still needs the fee (no salary → 0).
 */
export function resolveAdvanceAmount(
  advanceType: string | null | undefined,
  advanceAmount: number | null | undefined,
  salary: number,
  commissionPct: number,
): number {
  if (!advanceType || !advanceAmount) return 0
  const totalCommission = Math.round(salary * (commissionPct / 100) * 100) / 100
  if (totalCommission <= 0) {
    return advanceType === 'fixed' && Number(advanceAmount) > 0 ? Math.round(Number(advanceAmount) * 100) / 100 : 0
  }
  const raw =
    advanceType === 'fixed'
      ? advanceAmount
      : advanceType === 'percent'
      ? totalCommission * (advanceAmount / 100)
      : 0
  // The advance can never exceed the whole fee.
  return Math.round(Math.min(raw, totalCommission) * 100) / 100
}

/**
 * Recomputes billing events for a גיוס transaction after final_salary changes,
 * when some events may already be billed/paid (and therefore locked/untouchable).
 *
 * The advance always stays derived from expected salary (locked once generated —
 * never recalculated here). Split events are regenerated from final salary using
 * generateServiceBillingEvents as the reference shape (same event_index/dates/
 * descriptions a fresh generation would produce), but any event_index that's
 * already billed/paid is left out of the result entirely (untouched in the DB).
 * The LAST still-open event absorbs whatever delta remains so that
 * locked-events-total + regenerated-events-total == the new total commission.
 */
export function reconcileFinalSalaryBillingEvents(params: {
  transactionId: string
  existingEvents: BillingEvent[]
  finalSalary: number
  commissionPercent: number
  workStartDate: string
  paymentSplit: PaymentSplit[]
  advanceAmount: number
  supplierPercent: number
  candidateName: string
  serviceType: string
  /** Repair 40 / D8 — passed through so a reconcile keeps the same dates a fresh generation would. */
  warrantyEndDate?: string | null
  /** Repair 83 — the client's warranty_days (single-entry guarantee-tied agreements). */
  warrantyDays?: number | null
}): { toUpsert: BillingEventDraft[]; warning: string | null } {
  const {
    transactionId, existingEvents, finalSalary, commissionPercent,
    workStartDate, paymentSplit, advanceAmount, supplierPercent,
    candidateName, serviceType, warrantyEndDate, warrantyDays,
  } = params

  // Repair 45: an event whose Paperless issue is in progress / unknown / done is as fixed as a billed one —
  // its amount is never regenerated and its slot is never reused.
  const locked = existingEvents.filter(
    (e) => e.status === 'billed' || e.status === 'paid' ||
      e.paperless_issue_status === 'issuing' || e.paperless_issue_status === 'unknown' || e.paperless_issue_status === 'issued',
  )
  const lockedIndices = new Set(locked.map((e) => e.event_index))
  const lockedSum = locked.reduce((sum, e) => sum + e.amount, 0)

  const newTotalCommission = finalSalary * (commissionPercent / 100)

  // Always pass the real advanceAmount here (even if the advance event itself is
  // already locked) so the resulting event_index layout (1=advance, 2+=splits)
  // matches the transaction's actual shape — the lockedIndices filter below is
  // what excludes the advance from toRegen when it's already billed/paid, not a
  // change to advanceAmount. Passing 0 here would shift every split event's
  // index down by one and misalign it against the real DB rows.
  const fresh = generateServiceBillingEvents({
    transactionId,
    salary: finalSalary,
    commissionPercent,
    workStartDate,
    paymentSplit,
    advanceAmount,
    supplierPercent,
    candidateName,
    serviceType,
    warrantyEndDate,
    warrantyDays,
  })
  const toRegen = fresh.filter((e) => !lockedIndices.has(e.event_index))

  let warning: string | null = null
  if (toRegen.length > 0) {
    const lastIdx = toRegen.length - 1
    const sumOfOthers = toRegen.slice(0, lastIdx).reduce((sum, e) => sum + e.amount, 0)
    const reconciled = Math.round((newTotalCommission - lockedSum - sumOfOthers) * 100) / 100
    if (reconciled < 0) {
      warning = 'שכר סופי גורם לסכום שלילי באירוע החיוב האחרון — יש לבדוק ידנית.'
    }
    toRegen[lastIdx] = { ...toRegen[lastIdx], amount: reconciled }
  } else if (Math.round((newTotalCommission - lockedSum) * 100) / 100 !== 0) {
    // Every event is already billed/paid — there's no open slot left to absorb
    // the delta between the old and new total commission. Nothing to upsert;
    // just tell the admin so they know to reconcile manually if needed.
    warning = 'כל אירועי החיוב כבר חויבו/שולמו — לא ניתן לעדכן אוטומטית את ההפרש משכר סופי. יש לבדוק ידנית.'
  }

  return { toUpsert: toRegen, warning }
}
