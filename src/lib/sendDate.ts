// Repair 83 (Oren 20/12/2026) — "תאריך שליחה מומלץ": the texts shown next to a גיוס placement event, the guarantee
// countdown, and the plan of a stored event. Pure (no supabase) — unit-tested in scripts/test-send-date.mjs.
// THE date rule itself is `splitSendPlan` in billingEvents.ts (it is also the planned billing_date).
import { daysBetween, eventSplitIndex, splitSendPlan, SEND_BEFORE_WARRANTY_END_DAYS, type SplitSendPlan } from './billingEvents'
import { fmtIsoDate } from './placement'
import type { BillingEvent, PaymentSplit } from './types'

export type { SplitSendPlan }

/** "מומלץ לשליחה: dd/MM/yyyy" */
export const recommendedLabel = (plan: SplitSendPlan) => `מומלץ לשליחה: ${fmtIsoDate(plan.date)}`

/** The tooltip: first payment → by the agreement; guarantee payment → 10 days before the end (+ clamp note). */
export function sendPlanTooltip(plan: SplitSendPlan): string {
  if (plan.basis === 'agreement') return `לפי ההסכם: ${plan.days} ימים מתחילת העבודה`
  const base = `${SEND_BEFORE_WARRANTY_END_DAYS} ימים לפני תום האחריות (${fmtIsoDate(plan.warrantyEnd)})`
  return plan.clamped ? `${base} — הוקדם מדי, נקבע לפי התשלום הראשון / תחילת העבודה` : base
}

/** "נותרו N ימים" / "מסתיימת היום" / "הסתיימה לפני N ימים"; null without a valid date. */
export function warrantyCountdown(warrantyEnd: string | null | undefined, today: string): string | null {
  if (!warrantyEnd || !/^\d{4}-\d{2}-\d{2}/.test(warrantyEnd)) return null
  const n = daysBetween(today, warrantyEnd)
  if (n > 0) return n === 1 ? 'נותר יום אחד' : `נותרו ${n} ימים`
  if (n === 0) return 'מסתיימת היום'
  return -n === 1 ? 'הסתיימה לפני יום אחד' : `הסתיימה לפני ${-n} ימים`
}

/** "תום אחריות: dd/MM/yyyy (בעוד N ימים)" — the Paperless issue confirm step. */
export function warrantyConfirmLine(warrantyEnd: string, today: string): string {
  const n = daysBetween(today, warrantyEnd)
  const rel = n > 0 ? (n === 1 ? 'בעוד יום אחד' : `בעוד ${n} ימים`) : n === 0 ? 'היום' : (-n === 1 ? 'הסתיימה לפני יום אחד' : `הסתיימה לפני ${-n} ימים`)
  return `תום אחריות: ${fmtIsoDate(warrantyEnd)} (${rel})`
}

/** Still inside the guarantee period: today < warranty_end_date. */
export const isWithinWarranty = (warrantyEnd: string | null | undefined, today: string) =>
  !!warrantyEnd && /^\d{4}-\d{2}-\d{2}/.test(warrantyEnd) && today < warrantyEnd.slice(0, 10)

type DealShape = { work_start_date: string | null; warranty_end_date: string | null }
type EventShape = Pick<BillingEvent, 'event_index' | 'description' | 'advance_applied' | 'status'>

/**
 * The send plan of one STORED placement event of a גיוס deal (null for the advance, manual rows, cancelled rows,
 * deals without a start date). `isGiyus` is the caller's service-type check.
 */
export function eventSendPlan(
  event: EventShape,
  siblings: EventShape[],
  deal: DealShape,
  split: PaymentSplit[] | null | undefined,
  warrantyDays: number | null | undefined,
  isGiyus: boolean,
): SplitSendPlan | null {
  if (!isGiyus || !deal.work_start_date || event.status === 'cancelled') return null
  const eff = split && split.length > 0 ? split : [{ percent: 100, days: 0 }]
  const i = eventSplitIndex(event, siblings, eff)
  if (i < 0) return null
  return splitSendPlan({ split: eff, splitIndex: i, workStartDate: deal.work_start_date, warrantyEndDate: deal.warranty_end_date, warrantyDays })
}
