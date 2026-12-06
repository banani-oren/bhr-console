// Repair 50 — sent payment reminders per billing event (count + last date), admin only (billing_event_emails is admin-SELECT).
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { fetchReminderStats } from '@/lib/emailLog'

export const REMINDER_STATS_KEY = ['reminder-stats']

export function useReminderStats(enabled: boolean) {
  return useQuery({ queryKey: REMINDER_STATS_KEY, enabled, queryFn: () => fetchReminderStats(supabase), staleTime: 15000 })
}
