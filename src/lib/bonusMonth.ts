import type { BonusTier } from './types'
import { bonusBreakdown, buildBonusDeals, buildLedgerFromDeals, type BonusEvent } from './bonus'

// Repair 53 — "בונוס החודש (לידיעה)" in the monthly attendance report. NOT a second bonus rule: it is the SAME
// engine as /bonuses (bonus.ts — buildBonusDeals → buildLedgerFromDeals, Repair 27: a deal counts only when fully
// collected, at full value, in the month of its last payment) read for ONE employee and ONE month, actual only
// (the current month = actual so far, "עד כה"; the forecast is never shown here).
//
// Runs in the browser for admin (events from fetchBonusEvents, query key ['bonus-events'] like /bonuses) and inside
// the my-bonus-overview Edge Function for the employee herself (`month` parameter), so both sides build the SAME
// payload. Content (Oren, 2026-12-06): the bonus, the counted total, the tier reached and the deals that counted
// (client · position number/name · candidate). No per-deal amount, no invoice, no payment date, no supplier figure.

export type MonthBonusDeal = {
  deal_id: string
  client_name: string | null
  position_number: string | null
  position_name: string | null
  candidate_name: string | null
}

export type MonthBonus = {
  month: string // 'YYYY-MM'
  is_current: boolean // the current month → "עד כה"
  has_model: boolean // false → hidden for the employee, "לא הוגדר מודל בונוס" for admin
  counted_total: number // ₪ — Σ deal value of the deals that counted (= /bonuses actual revenue of the month)
  tier_min: number | null // ₪ — the threshold of the tier reached; null = below the first tier
  bonus: number // ₪ — the month's actual bonus (= /bonuses actual bonus)
  deals: MonthBonusDeal[]
}

/**
 * @param events the employee's own bonus events (already filtered to her service_lead)
 * @param tiers  her bonus_model tiers; `hasModel` = her profile has a bonus_model (same test as /bonuses)
 */
export function buildMonthBonus(events: BonusEvent[], tiers: BonusTier[], hasModel: boolean, monthKey: string, todayKey: string): MonthBonus {
  const empty: MonthBonus = { month: monthKey, is_current: monthKey === todayKey, has_model: hasModel, counted_total: 0, tier_min: null, bonus: 0, deals: [] }
  if (!hasModel || monthKey > todayKey) return empty
  const deals = buildBonusDeals(events, todayKey)
  const lm = buildLedgerFromDeals(deals, tiers, todayKey).get(monthKey)
  if (!lm) return empty
  const counted = lm.deals
    .filter((d) => d.kind === 'actual')
    .sort((a, b) => (a.completionDate ?? '').localeCompare(b.completionDate ?? '') || (a.client_name ?? '').localeCompare(b.client_name ?? '', 'he'))
  const br = bonusBreakdown(lm.actualRevenue, tiers)
  return {
    ...empty,
    counted_total: lm.actualRevenue,
    tier_min: br.currentTier ? br.currentTier.min : null,
    bonus: lm.actualBonus,
    deals: counted.map((d) => ({
      deal_id: d.transaction_id,
      client_name: d.client_name,
      position_number: d.position_number,
      position_name: d.position_name,
      candidate_name: d.candidate_name,
    })),
  }
}

/** "לקוח · משרה {מספר} {שם} · {מועמד}" — the one deal line of the screen and the PDF. */
export function monthBonusDealLine(d: MonthBonusDeal): string {
  const pos = ['משרה', d.position_number, d.position_name].filter((x) => x && String(x).trim()).join(' ')
  return [d.client_name?.trim() || '—', pos === 'משרה' ? null : pos, d.candidate_name?.trim() || null].filter(Boolean).join(' · ')
}
