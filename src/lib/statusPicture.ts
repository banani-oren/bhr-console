// Repair 49 — "תמונת מצב": every number of the admin dashboard's top section AND the list behind it, built from
// the SAME arrays in the SAME pass, so a headline can never disagree with its drill-down. All money is
// integer agorot here (finance.ts is the only place that rounds); nothing in this file touches Supabase.
//
// Definitions (Oren 2026-12-05) — see CLAUDE.md "תמונת מצב":
//  1 מה נכנס         P = paid by payment_date in the current Jerusalem month · YTD · T / C from collectionMonth()
//  2 נותר לגבייה      R_upcoming (billed, invoiced, today ≤ due ≤ month end)
//  3 באיחור           R_late (isOverduePayment: billed, invoiced, due < today)
//  4 לחייב עכשיו      status to_bill, approved, no invoice number, deal not fallen   (+ deals with a remainder and no event)
//  5 צפי 3 חודשים     per month: billed by due_date + planned-not-invoiced by its expected PAYMENT month (Repair 67: the
//                    cash-flow engine's plannedPaymentDate — the same month the plan / /cashflow put it in) + unbilled hours
//  6 מצב העסקאות      open גיוס · closed this month · fallen this year
import {
  collectionMonth, computeHoursInvoiceAmount, isFallenDeal, isGiyus, isOpenRecruitment, isTreeEvent, paidEventsInRange, toAgorot,
  billableRemainderAgorot, eventInvoiceAgorot,
} from '@/lib/finance'
import { pendingHours, type HoursRow } from '@/lib/hoursForecast'
import { isPlannedNotBilledBy } from '@/lib/billingEvents'
import { plannedPaymentDate } from '@/lib/cashflow'
import type { DrillItem } from '@/components/DrillDownDialog'

export type PicEvent = {
  id: string
  transaction_id: string
  event_index: number
  amount: number | string
  supplier_amount: number | string | null
  description: string | null
  status: 'pending' | 'to_bill' | 'billed' | 'paid' | 'cancelled'
  billing_date: string | null
  invoice_date: string | null
  invoice_number: string | null
  due_date: string | null
  payment_date: string | null
  receipt_number: string | null
  advance_applied: number | string | null
  cancelled_reason: string | null
  paperless_issue_status?: 'issuing' | 'issued' | 'failed' | 'unknown' | null
  paperless_issue_started_at?: string | null
  paperless_pdf_path?: string | null
  paperless_issue_error?: string | null
}
export type PicDeal = {
  id: string
  client_id: string | null
  client_name: string
  service_type: string | null
  service_type_id: string | null
  position_name: string | null
  candidate_name: string | null
  net_invoice_amount: number | string | null
  close_date: string | null
  /** Repair 65: isOpenRecruitment */
  work_start_date?: string | null
  entry_date: string | null
  placement_status?: 'active' | 'not_completed' | null
  placement_status_date?: string | null
  needs_approval: boolean
  approved_at: string | null
  custom_fields?: Record<string, unknown> | null
  /** Repair 66: an hours deal covers its period (hoursForecast.ts) */
  kind?: string | null
  period_start?: string | null
  period_end?: string | null
}
export type PicClient = { id: string; name: string; hourly_rate: number | string | null; /** Repair 67: the planned charges' payment month */ payment_terms?: string | null }
export type PicHours = { client_id: string | null; client_name: string | null; hours: number | string | null }

/** A drill row plus the raw event behind it (the host attaches the shared "הפק" action to row-4 items). */
export type PicItem = DrillItem & { event?: PicEvent; deal?: PicDeal }

const monthEndOf = (ym: string) => {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7))
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}
const addMonths = (ym: string, n: number) => {
  const idx = Number(ym.slice(0, 4)) * 12 + (Number(ym.slice(5, 7)) - 1) + n
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`
}
const sum = (items: { amount: number }[]) => items.reduce((s, i) => s + i.amount, 0)
const approved = (d: PicDeal | undefined) => !!d && (!d.needs_approval || d.approved_at != null)
const dealWhat = (d: PicDeal) => [d.position_name, d.candidate_name].filter(Boolean).join(' · ')

export const HE_MONTH = [
  'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר',
]
export const monthLabel = (ym: string) => `${HE_MONTH[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`

export function buildPicture(input: {
  events: PicEvent[]
  deals: PicDeal[]
  serviceNameById: Map<string, string>
  clients: PicClient[]
  hours: PicHours[]
  today: string
  /**
   * Repair 66: every hours row not linked to a deal (all work months). The unbilled ones (pendingHours) join row 5 in the
   * month after their work month as "צפוי לחיוב". Absent → row 5 as before. Row 7 (the current month) is unchanged.
   */
  pendingHoursRows?: HoursRow[]
}) {
  const { deals, serviceNameById, clients, hours, today } = input
  const nameOf = (d: PicDeal) => (d.service_type_id ? serviceNameById.get(d.service_type_id) ?? null : null)
  const dealById = new Map(deals.map((d) => [d.id, d]))
  // Repair 76 (D4): a not-invoiced placement event of a גיוס deal with no candidate is "על העץ" — never בפירעון /
  // באיחור / לחייב; its amount stays in the deal's remainder (בתהליך גיוס). Same rule as the cash-flow engine.
  const events = input.events.filter((e) => {
    const d = dealById.get(e.transaction_id)
    return !(d && isTreeEvent(e, d, nameOf(d)))
  })
  const live = events.filter((e) => e.status !== 'cancelled')
  const ym = today.slice(0, 7)
  const year = Number(today.slice(0, 4))

  const mk = (e: PicEvent, extra: Partial<PicItem> = {}): PicItem => {
    const d = dealById.get(e.transaction_id)
    return {
      id: e.id,
      dealId: e.transaction_id,
      clientId: d?.client_id ?? null,
      client: d?.client_name ?? 'לקוח לא ידוע',
      desc: e.description,
      invoice: e.invoice_number,
      due: e.due_date,
      planned: e.billing_date,
      paid: e.payment_date,
      amount: eventInvoiceAgorot(e),
      event: e,
      deal: d,
      ...extra,
    }
  }

  // ── 1–3: one pass through collectionMonth (Repair 28) — lists come from the same loop as its sums ──
  const cm = collectionMonth(live, today)
  const paidMonth = cm.paidMonthEvents.map((e) => mk(e))
  const ytdItems = paidEventsInRange(live, `${year}-01-01`, `${year}-12-31`).map((e) => mk(e))
  const tItems = [...cm.paidInTEvents, ...cm.upcomingEvents, ...cm.lateEvents].map((e) => mk(e, {
    late: (e as { daysLate?: number }).daysLate ?? null,
  }))
  const upcoming = cm.upcomingEvents.map((e) => mk(e))
  const late = cm.lateEvents.map((e) => mk(e, { late: e.daysLate }))
  const noDue = cm.noDueEvents.map((e) => mk(e))

  const row1 = {
    P: sum(paidMonth), ytd: sum(ytdItems), T: toAgorot(cm.T), C: toAgorot(cm.C),
    pct: cm.T > 0 ? Math.round((cm.C / cm.T) * 100) : null as number | null,
    paidMonth, ytdItems, tItems,
  }
  const row2 = { total: sum(upcoming), items: upcoming, clients: new Set(upcoming.map((i) => i.clientId ?? i.client)).size }
  const row3 = { total: sum(late), items: late, clients: new Set(late.map((i) => i.clientId ?? i.client)).size }

  // ── 4: לחייב עכשיו ──
  const toBill = live
    .filter((e) => e.status === 'to_bill' && !(e.invoice_number ?? '').trim()
      && approved(dealById.get(e.transaction_id)) && !isFallenDeal(dealById.get(e.transaction_id)))
    .map((e) => mk(e, { late: null }))
  const eventsByDeal = new Map<string, PicEvent[]>()
  for (const e of events) { const l = eventsByDeal.get(e.transaction_id) ?? []; l.push(e); eventsByDeal.set(e.transaction_id, l) }
  const remainder: PicItem[] = []
  for (const d of deals) {
    // Repair 66: an unfilled position's remainder is "בתהליך גיוס", never "יתרה שטרם נוצר לה חיוב"
    const a = billableRemainderAgorot(d, eventsByDeal.get(d.id) ?? [], nameOf(d))
    if (a <= 0) continue
    remainder.push({
      id: 'rem:' + d.id, dealId: d.id, clientId: d.client_id, client: d.client_name,
      desc: ['יתרה שטרם נוצר לה חיוב', dealWhat(d)].filter(Boolean).join(' · '), amount: a, deal: d,
    })
  }
  const row4 = { total: sum(toBill), items: toBill, remainderTotal: sum(remainder), remainder }

  // ── 5: next three Jerusalem months ──
  // Repair 66: unbilled hours of work month M → "צפוי לחיוב" of M+1 (the same rule as the cash-flow engine)
  const hoursAhead = input.pendingHoursRows ? pendingHours(input.pendingHoursRows, clients.map((c) => ({ id: c.id, name: c.name, hourly_rate: c.hourly_rate })), deals, (d) => (d.service_type_id ? serviceNameById.get(d.service_type_id) ?? null : null), today) : []
  // Repair 67 (Oren 2026-12-12): each card = the cash-flow engine's inflow of that month, line by line — billed by due_date
  // (status billed + an invoice number, as the engine) + every planned (not invoiced) charge in the month its money is
  // expected (plannedPaymentDate: invoiced on max(planned date, today), paid per the client's terms) + unbilled hours.
  // Before: a planned charge sat in the month it is BILLED, so a card could read "above target" in a month the money
  // will not arrive.
  const termsOf = (d: PicDeal | undefined) => (d?.client_id ? clients.find((c) => c.id === d.client_id)?.payment_terms ?? null : null)
  const plannedPay = live
    .filter((e) => (e.status === 'pending' || e.status === 'to_bill') && !(e.invoice_number ?? '').trim()
      && isPlannedNotBilledBy(e, '9999-12-31')
      && approved(dealById.get(e.transaction_id)) && !isFallenDeal(dealById.get(e.transaction_id)))
    .map((e) => ({ e, pay: plannedPaymentDate(e.billing_date!, termsOf(dealById.get(e.transaction_id)), today) }))
  const months = [1, 2, 3].map((k) => {
    const key = addMonths(ym, k)
    const start = `${key}-01`, end = monthEndOf(key)
    const billed = live
      .filter((e) => e.status === 'billed' && !!(e.invoice_number ?? '').trim() && !!e.due_date && e.due_date.slice(0, 10) >= start && e.due_date.slice(0, 10) <= end)
      .map((e) => mk(e, { desc: (e.description ?? '') + ' · חויב — תאריך פירעון' }))
    const planned = plannedPay
      .filter(({ pay }) => pay.date >= start && pay.date <= end)
      .map(({ e, pay }) => mk(e, {
        due: pay.date,
        desc: (e.description ?? '') + (pay.due ? ' · צפוי לחיוב' : ' · צפוי לחיוב · ללא תנאי תשלום — שובץ בחודש החיוב'),
      }))
    const hoursItems: PicItem[] = hoursAhead.filter((h) => h.date.slice(0, 7) === key).map((h) => ({ // the engine's month (inMonth on the line date)
      id: h.id, dealId: null, clientId: h.clientId, client: h.client, desc: `${h.desc} · ${h.hours} שעות × ₪${h.rate}`,
      planned: h.date, due: h.date, amount: h.net,
    }))
    const items = [...billed, ...planned, ...hoursItems]
    return { key, label: monthLabel(key), billed: sum(billed), planned: sum(planned) + sum(hoursItems), hours: sum(hoursItems), total: sum(items), items, billedItems: billed, plannedItems: [...planned, ...hoursItems] }
  })
  const row5 = { months, noDue: sum(noDue), noDueItems: noDue }

  // ── 6: מצב העסקאות ──
  const giyus = deals.filter((d) => isGiyus({ service_type: d.service_type }, nameOf(d)))
  const dealItem = (d: PicDeal, extra: Partial<PicItem> = {}): PicItem => ({
    id: d.id, dealId: d.id, clientId: d.client_id, client: d.client_name, desc: dealWhat(d) || null,
    amount: toAgorot(d.net_invoice_amount), deal: d, ...extra,
  })
  // Repair 65: the one predicate (finance.ts) — the cash-flow engine's 'בתהליך גיוס' uses the very same one
  const open = deals.filter((d) => isOpenRecruitment(d, nameOf(d), eventsByDeal.get(d.id) ?? [])).map((d) => dealItem(d, { date: d.entry_date }))
  // Repair 65: a deal still open (isOpenRecruitment) is never also "closed this month"
  const closedMonth = giyus.filter((d) => !isFallenDeal(d) && !!d.close_date && d.close_date.slice(0, 7) === ym && !isOpenRecruitment(d, nameOf(d), eventsByDeal.get(d.id) ?? []))
    .map((d) => dealItem(d, { date: d.close_date }))
  const fallen = deals
    .filter((d) => isFallenDeal(d) && (d.placement_status_date ?? '').slice(0, 4) === String(year))
    .map((d) => {
      const evs = eventsByDeal.get(d.id) ?? []
      const billed = evs.filter((e) => e.status !== 'cancelled').reduce((s, e) => s + eventInvoiceAgorot(e), 0)
      const lost = evs.filter((e) => e.status === 'cancelled' && e.cancelled_reason === 'placement_not_completed')
        .reduce((s, e) => s + eventInvoiceAgorot(e), 0)
      return dealItem(d, { date: d.placement_status_date, amount: billed, amount2: lost })
    })
  const row6 = { open, closedMonth, fallen }

  // ── extra: שעות שלא חויבו (current month, שירות משאבי אנוש) ──
  const clientById = new Map(clients.map((c) => [c.id, c]))
  const byClient = new Map<string, { clientId: string | null; name: string; hours: number }>()
  for (const h of hours) {
    const key = h.client_id ?? 'n:' + (h.client_name ?? '')
    const g = byClient.get(key) ?? { clientId: h.client_id, name: (h.client_id ? clientById.get(h.client_id)?.name : null) ?? h.client_name ?? 'לקוח לא ידוע', hours: 0 }
    g.hours += Number(h.hours) || 0
    byClient.set(key, g)
  }
  const hourItems: PicItem[] = [...byClient.entries()].map(([key, g]) => {
    const rate = g.clientId ? clientById.get(g.clientId)?.hourly_rate ?? null : null
    const amt = computeHoursInvoiceAmount(g.hours, rate)
    const hrs = Math.round(g.hours * 100) / 100
    return {
      id: 'h:' + key, dealId: null, clientId: g.clientId, client: g.name,
      text: amt == null ? `${hrs} שעות · תעריף לא מוגדר` : `${hrs} שעות × ₪${Number(rate)}`,
      amount: amt == null ? 0 : toAgorot(amt),
    }
  })
  const row7 = { total: sum(hourItems), items: hourItems, missingRate: hourItems.filter((i) => i.text?.includes('תעריף לא מוגדר')).length }

  return { today, ym, year, cm, row1, row2, row3, row4, row5, row6, row7 }
}
