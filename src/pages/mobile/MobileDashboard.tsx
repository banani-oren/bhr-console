// Repair 50 — /m/dashboard: the admin's "תמונת מצב" on the phone. View only: the SAME StatusPicture (same load, same
// buildPicture) in its read-only mobile variant; every number still opens its list (as a full-height sheet) but no write and
// no navigation is reachable from here. Admin only — anyone else is sent back to /m (guard in App.tsx + here).
import { Navigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { Button } from '@/components/ui/button'
import StatusPicture from '@/pages/dashboards/StatusPicture'

export default function MobileDashboard() {
  const { profile } = useAuth()
  const qc = useQueryClient()
  if (profile?.role !== 'admin') return <Navigate to="/m" replace />

  const refresh = () => Promise.all(['status-picture', 'profiles-with-bonus', 'bonus-events', 'cashflow'].map((k) => qc.invalidateQueries({ queryKey: [k] })))
  return (
    <div className="space-y-3 p-3" data-testid="mobile-dashboard">
      <div className="flex items-center justify-between">
        <h1 className="text-base font-semibold">דשבורד</h1>
        <Button type="button" size="sm" variant="outline" onClick={() => void refresh()} data-testid="mobile-refresh" className="gap-1.5">
          <RefreshCw className="h-3.5 w-3.5" />רענן
        </Button>
      </div>
      <StatusPicture variant="mobile" />
    </div>
  )
}
