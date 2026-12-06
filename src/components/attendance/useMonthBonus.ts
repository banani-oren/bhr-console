import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { fetchBonusEvents, normalizeLead, currentMonthKey, type BonusEvent } from '@/lib/bonus'
import { buildMonthBonus, type MonthBonus } from '@/lib/bonusMonth'
import type { BonusModel } from '@/lib/types'

// Repair 53 — data hooks of "בונוס החודש (לידיעה)" (MonthBonusSection.tsx). Admin: the browser runs bonusMonth.ts on
// ['bonus-events'] (the /bonuses query key and fetch). Employee: my-bonus-overview { month } — no new table access.

export type MonthBonusResult = { data: MonthBonus | null; computedAt: string | null; loading: boolean; error: boolean }

/** The employee's own month bonus (my-bonus-overview, scoped to her JWT). */
export function useMyMonthBonus(profileId: string | undefined, monthKey: string): MonthBonusResult {
  const q = useQuery<{ month_bonus: MonthBonus; at: string }>({
    queryKey: ['my-month-bonus', profileId, monthKey],
    enabled: !!profileId,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke('my-bonus-overview', { body: { month: monthKey } })
      if (error) throw error
      const mb = (data as { month_bonus?: MonthBonus } | null)?.month_bonus
      if (!mb) throw new Error('no month_bonus')
      return { month_bonus: mb, at: new Date().toISOString() }
    },
  })
  return { data: q.data?.month_bonus ?? null, computedAt: q.data?.at ?? null, loading: q.isLoading, error: q.isError }
}

/** Admin: the employee's month bonus from the same events + key as /bonuses. */
export function useAdminMonthBonus(profileId: string, employeeName: string, monthKey: string, enabled: boolean): MonthBonusResult {
  const profileQ = useQuery<{ bonus_model: BonusModel | null } | null>({
    queryKey: ['month-bonus-model', profileId],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('bonus_model').eq('id', profileId).maybeSingle()
      if (error) throw error
      return (data as { bonus_model: BonusModel | null } | null) ?? null
    },
  })
  const eventsQ = useQuery<BonusEvent[]>({ queryKey: ['bonus-events'], enabled, queryFn: () => fetchBonusEvents(supabase) })
  const loading = profileQ.isLoading || eventsQ.isLoading
  let data: MonthBonus | null = null
  if (enabled && profileQ.data !== undefined && eventsQ.data) {
    const model = profileQ.data?.bonus_model ?? null
    const mine = eventsQ.data.filter((e) => normalizeLead(e.service_lead) === normalizeLead(employeeName))
    data = buildMonthBonus(mine, model?.tiers ?? [], model != null, monthKey, currentMonthKey())
  }
  const at = eventsQ.dataUpdatedAt ? new Date(Math.max(eventsQ.dataUpdatedAt, profileQ.dataUpdatedAt || 0)).toISOString() : null
  return { data, computedAt: at, loading, error: profileQ.isError || eventsQ.isError }
}
