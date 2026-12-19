// Repair 81 — THE "hours × the client's rate" grouping (pure, agorot). One helper for the admin dashboard's
// "שעות שלא חויבו — לפי תעריף הלקוח" (statusPicture row 7) and the /m hours page's money line — no second formula:
// the amount is computeHoursInvoiceAmount(Σ hours of the client, clients.hourly_rate), BEFORE VAT; no rate → null.
import { computeHoursInvoiceAmount, toAgorot } from '@/lib/finance'

export type HoursRowIn = { client_id: string | null; client_name?: string | null; hours: number | string | null }
export type RateClient = { id: string; name: string; hourly_rate?: number | string | null }
export type ClientHours = {
  /** client id, or 'n:<name>' for a row without a client id */
  key: string
  clientId: string | null
  name: string
  /** Σ hours (unrounded) */
  hours: number
  rate: number | string | null
  /** agorot before VAT; null when the client has no rate */
  amount: number | null
}

/** Group hours rows by client (first-seen order) and price each group by the client's hourly rate. */
export function hoursByClient(rows: HoursRowIn[], clients: RateClient[]): ClientHours[] {
  const clientById = new Map(clients.map((c) => [c.id, c]))
  const byClient = new Map<string, { clientId: string | null; name: string; hours: number }>()
  for (const h of rows) {
    const key = h.client_id ?? 'n:' + (h.client_name ?? '')
    const g = byClient.get(key) ?? { clientId: h.client_id, name: (h.client_id ? clientById.get(h.client_id)?.name : null) ?? h.client_name ?? 'לקוח לא ידוע', hours: 0 }
    g.hours += Number(h.hours) || 0
    byClient.set(key, g)
  }
  return [...byClient.entries()].map(([key, g]) => {
    const rate = g.clientId ? clientById.get(g.clientId)?.hourly_rate ?? null : null
    const amt = computeHoursInvoiceAmount(g.hours, rate)
    return { key, clientId: g.clientId, name: g.name, hours: g.hours, rate, amount: amt == null ? null : toAgorot(amt) }
  })
}

/** Σ of the priced groups (agorot) + how many groups / hours have no rate. */
export function hoursAmountTotal(groups: ClientHours[]): { amount: number; priced: number; unpricedHours: number } {
  let amount = 0, priced = 0, unpricedHours = 0
  for (const g of groups) {
    if (g.amount == null) unpricedHours += g.hours
    else { amount += g.amount; priced += 1 }
  }
  return { amount, priced, unpricedHours: Math.round(unpricedHours * 100) / 100 }
}

/** "₪1,234.50" — he-IL ILS */
export const formatIls = (agorot: number) => new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' }).format(agorot / 100)
