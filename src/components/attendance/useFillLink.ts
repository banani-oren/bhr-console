import { useQuery } from '@tanstack/react-query'
import { fetchLatestFillLink, type FillLink } from '@/lib/attendanceFill'

/** Repair 55: the latest fill link of one employee + month (admin; under the 'admin-month' key so the strip's refresh updates it). */
export function useFillLink(profileId: string, monthKey: string, enabled: boolean) {
  return useQuery<FillLink | null>({
    queryKey: ['admin-month', 'fill-link', profileId, monthKey],
    enabled,
    queryFn: () => fetchLatestFillLink(profileId, monthKey),
  })
}
