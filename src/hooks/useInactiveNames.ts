// Repair 54 (D3): normalised names of INACTIVE users, so history views that key on a name (service_lead)
// can label them "(לא פעיל)". Admin + מנהלה only (list_profiles_for_attendance); others get an empty set.
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { normalizeLead } from '@/lib/bonus'
import { INACTIVE_SUFFIX } from '@/lib/userStatus'

export function useInactiveNames(enabled = true): Set<string> {
  const { data } = useQuery<Set<string>>({
    queryKey: ['inactive-user-names'],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('list_profiles_for_attendance')
      if (error) throw error
      return new Set(((data ?? []) as { full_name: string; status?: string }[])
        .filter((p) => p.status === 'inactive').map((p) => normalizeLead(p.full_name)))
    },
  })
  return data ?? EMPTY
}
const EMPTY = new Set<string>()

/** "שם (לא פעיל)" when the lead's name belongs to an inactive user. */
export const leadLabel = (name: string | null | undefined, inactive: Set<string>): string =>
  name && inactive.has(normalizeLead(name)) ? `${name.trim()} ${INACTIVE_SUFFIX}` : (name ?? '')
