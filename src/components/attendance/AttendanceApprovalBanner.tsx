import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ClipboardCheck } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { fetchMyPendingApprovals } from '@/lib/attendanceApproval'
import { monthLabel } from '@/lib/attendanceMonth'
import AttendanceCorrectionDialog from './AttendanceCorrectionDialog'

// Repair 52 — "דוח הנוכחות של {חודש} ממתין לאישורך": shown to an employee (recruiter / מנהלה) for every month admin
// sent her for approval. Desktop (dashboard, /attendance): Repair 55 (C2) — "להשלמה ואישור" opens the full-height
// correction view (AttendanceCorrectionDialog) right there; it used to link to the month already on screen (a no-op).
// Mobile (/m, /m/attendance): text only — completing and approving happen on the computer (Repair 50 mobile rule).
// Renders nothing while loading / on error.

export default function AttendanceApprovalBanner({ variant = 'desktop', className = '' }: { variant?: 'desktop' | 'mobile'; className?: string }) {
  const { profile } = useAuth()
  const [openMonth, setOpenMonth] = useState<string | null>(null)
  const isEmployee = profile?.role === 'recruiter' || profile?.role === 'administration'
  const q = useQuery({
    queryKey: ['attendance-pending-approvals', profile?.id],
    enabled: !!profile?.id && isEmployee,
    queryFn: () => fetchMyPendingApprovals(profile!.id),
    staleTime: 60_000,
  })
  const rows = q.data ?? []
  // the dialog stays mounted through its own "תודה, הדוח אושר" step even after the row leaves the list
  const dialog = openMonth && profile?.id
    ? <AttendanceCorrectionDialog profileId={profile.id} monthKey={openMonth} onClose={() => setOpenMonth(null)} />
    : null
  if (!isEmployee || rows.length === 0) return dialog

  if (variant === 'mobile') {
    return (
      <div className={`space-y-1 ${className}`} data-testid="approval-banner-mobile">
        {rows.map((r) => (
          <div key={r.id} dir="rtl" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-right text-sm text-amber-950">
            <p className="font-semibold">דוח הנוכחות של {monthLabel(r.month.slice(0, 7))} ממתין לאישורך</p>
            <p className="text-xs">היכנס/י מהמחשב כדי להשלים ולאשר</p>
          </div>
        ))}
      </div>
    )
  }
  return (
    <div className={`space-y-2 ${className}`} data-testid="approval-banner">
      {rows.map((r) => {
        const key = r.month.slice(0, 7)
        return (
          <button type="button" key={r.id} onClick={() => setOpenMonth(key)} data-testid="approval-banner-link" data-month={key}
            className="flex w-full items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-right text-sm font-semibold text-amber-950 hover:bg-amber-100">
            <ClipboardCheck className="h-4 w-4 shrink-0 text-amber-700" />
            דוח הנוכחות של {monthLabel(key)} ממתין לאישורך
            <span className="mr-auto text-xs font-normal text-amber-800 underline">להשלמה ואישור</span>
          </button>
        )
      })}
      {dialog}
    </div>
  )
}
