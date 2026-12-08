// Repair 56 — last sent חשבונית מס/קבלה e-mail per billing event (admin only; billing_event_emails is admin-SELECT).
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { fetchReceiptSends } from '@/lib/emailLog'

export const RECEIPT_SENDS_KEY = ['receipt-sends']

export function useReceiptSends(enabled: boolean) {
  return useQuery({ queryKey: RECEIPT_SENDS_KEY, enabled, queryFn: () => fetchReceiptSends(supabase), staleTime: 15000 })
}
