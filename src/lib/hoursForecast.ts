// Repair 66 (Oren 2026-12-12) — unbilled שירות משאבי אנוש hours are FUTURE INFLOWS.
// Rule: logged hours of work month M that are not billed yet are collected at the start of M+1 (expected date = the 5th
// of M+1; a date already past → today). Only logged hours — never an average or a projection of future months.
//
// "Billed" (the hours leave this source and are counted only as the deal's billing event — no double count):
//   • the hours row is linked to a deal (hours_log.billed_transaction_id), OR
//   • an hours deal of the SAME client (kind 'time_period' or service "שירות משאבי אנוש"), not fallen, covers the work
//     month (period_start month ≤ M ≤ period_end month). Verified 2026-12-12: every past work month (Jan–Nov 2026) has
//     such a paid deal while its hours rows were never linked — without this rule ≈ ₪190,000 would be counted twice.
// Amount = computeHoursInvoiceAmount(hours, client rate) — THE hours × rate function — BEFORE VAT (agorot here).
// A client without a rate is skipped (the dashboard row "שעות שלא חויבו" keeps showing "תעריף לא מוגדר").
// Pure: no Supabase, string month math only.
import { computeHoursInvoiceAmount, isFallenDeal, toAgorot } from '@/lib/finance'

const HOURS_SERVICE_NAME = 'שירות משאבי אנוש' // = hoursService.ts (not imported: that module talks to Supabase)
const HE = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
const addMonth = (ym: string, n: number) => {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}

export type HoursRow = { client_id: string | null; client_name: string | null; hours: number | string | null; month: number | null; year: number | null }
export type HoursClient = { id: string; name: string; hourly_rate?: number | string | null }
export type HoursDeal = {
  id: string
  client_id: string | null
  kind?: string | null
  service_type?: string | null
  service_type_id?: string | null
  period_start?: string | null
  period_end?: string | null
  placement_status?: string | null
}
export type PendingHours = {
  /** 'hours:<work ym>:<client key>' */
  id: string
  workYm: string
  payYm: string
  /** expected payment date = the 5th of payYm, or today when that already passed */
  date: string
  clientId: string | null
  client: string
  hours: number
  rate: number
  /** before VAT, agorot */
  net: number
  /** "שעות דצמבר — <client> · ייגבה בתחילת ינואר" */
  desc: string
}

/** The hours deal covers work month `ym` (string compare on 'YYYY-MM'). */
const covers = (d: HoursDeal, ym: string) => {
  const s = (d.period_start ?? '').slice(0, 7)
  const e = (d.period_end ?? d.period_start ?? '').slice(0, 7)
  return !!s && s <= ym && ym <= e
}

/** Every logged, unbilled hours amount (per client × work month) as an expected inflow of the next month. */
export function pendingHours(
  rows: HoursRow[],
  clients: HoursClient[],
  deals: HoursDeal[],
  serviceName: (d: HoursDeal) => string | null | undefined,
  today: string,
): PendingHours[] {
  const clientById = new Map(clients.map((c) => [c.id, c]))
  const hoursDeals = deals.filter((d) => !isFallenDeal(d) && (d.kind === 'time_period' || (serviceName(d) ?? d.service_type) === HOURS_SERVICE_NAME))
  const groups = new Map<string, { clientId: string | null; name: string; ym: string; hours: number }>()
  for (const r of rows) {
    if (!r.year || !r.month) continue
    const ym = `${r.year}-${String(r.month).padStart(2, '0')}`
    if (r.client_id && hoursDeals.some((d) => d.client_id === r.client_id && covers(d, ym))) continue // billed via a deal
    const ck = r.client_id ?? 'n:' + (r.client_name ?? '')
    const key = `${ym}:${ck}`
    const g = groups.get(key) ?? { clientId: r.client_id, name: (r.client_id ? clientById.get(r.client_id)?.name : null) ?? r.client_name ?? 'לקוח לא ידוע', ym, hours: 0 }
    g.hours += Number(r.hours) || 0
    groups.set(key, g)
  }
  const out: PendingHours[] = []
  for (const [key, g] of groups) {
    const rate = g.clientId ? clientById.get(g.clientId)?.hourly_rate ?? null : null
    const amt = computeHoursInvoiceAmount(g.hours, rate)
    if (amt == null) continue
    const payYm = addMonth(g.ym, 1)
    const fifth = `${payYm}-05`
    out.push({
      id: `hours:${key}`, workYm: g.ym, payYm, date: fifth > today ? fifth : today,
      clientId: g.clientId, client: g.name, hours: Math.round(g.hours * 100) / 100, rate: Number(rate), net: toAgorot(amt),
      desc: `שעות ${HE[Number(g.ym.slice(5, 7)) - 1]} — ${g.name} · ייגבה בתחילת ${HE[Number(payYm.slice(5, 7)) - 1]}`,
    })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.client.localeCompare(b.client))
}
