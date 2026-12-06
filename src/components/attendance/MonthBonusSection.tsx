import type { ReactNode } from 'react'
import { Trophy } from 'lucide-react'
import { monthBonusDealLine } from '@/lib/bonusMonth'
import type { MonthBonusResult } from './useMonthBonus'
import { fmtDateTimeIL } from '@/lib/attendanceApproval'
import { Card } from '@/components/ui/card'

// Repair 53 — "בונוס החודש (לידיעה)" of the monthly attendance report (employee view, admin month view, PDF).
// Information only: the attendance approval does NOT cover it (no snapshot, no lock). Same engine as /bonuses
// (bonusMonth.ts on bonus.ts). Admin: computed in the browser from ['bonus-events'] (the /bonuses query key).
// Employee: through my-bonus-overview { month } — she gains no table access.

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 0, maximumFractionDigits: 2 })

export default function MonthBonusSection({ result, viewer }: { result: MonthBonusResult; viewer: 'employee' | 'admin' }) {
  const { data, loading, error, computedAt } = result
  if (viewer === 'employee' && (error || (data && !data.has_model))) return null // no model → hidden for her
  const shell = (body: ReactNode, extra = '') => (
    <Card className={`space-y-2 border-purple-200 bg-purple-50/40 p-4 ${extra}`} data-testid="month-bonus" dir="rtl">
      <div className="flex flex-wrap items-center gap-2">
        <Trophy className="h-4 w-4 text-purple-700" aria-hidden />
        <h3 className="text-sm font-semibold text-purple-900">בונוס החודש (לידיעה)</h3>
        {data?.is_current && <span className="rounded-full bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-800" data-testid="month-bonus-sofar">עד כה</span>}
      </div>
      {body}
    </Card>
  )
  if (loading) return shell(<p className="text-xs text-muted-foreground" data-testid="month-bonus-loading">טוען...</p>)
  if (error || !data) return shell(<p className="text-xs text-destructive" data-testid="month-bonus-error">לא ניתן לטעון את הבונוס כרגע.</p>)
  if (!data.has_model) return shell(<p className="text-sm text-muted-foreground" data-testid="month-bonus-no-model">לא הוגדר מודל בונוס</p>)
  return shell(
    <>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span>נספר לבונוס: <b data-testid="month-bonus-total">{ILS.format(data.counted_total)}</b></span>
        <span>מדרגה: <b data-testid="month-bonus-tier">{data.tier_min != null ? `${ILS.format(data.tier_min)} ומעלה` : 'מתחת למדרגה הראשונה'}</b></span>
        <span>בונוס: <b className="text-purple-900" data-testid="month-bonus-amount">{ILS.format(data.bonus)}</b></span>
      </div>
      {data.deals.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="month-bonus-empty">לא נסגרו עסקאות לבונוס בחודש זה</p>
      ) : (
        <div className="space-y-0.5">
          <p className="text-xs text-muted-foreground">העסקאות שנספרו ({data.deals.length}):</p>
          <ul className="list-inside list-disc text-sm" data-testid="month-bonus-deals">
            {data.deals.map((d) => <li key={d.deal_id} data-testid="month-bonus-deal">{monthBonusDealLine(d)}</li>)}
          </ul>
        </div>
      )}
      {computedAt && <p className="text-[11px] text-muted-foreground" data-testid="month-bonus-asof">חושב נכון ל-{fmtDateTimeIL(computedAt)} · לא חלק מאישור הנוכחות</p>}
    </>,
  )
}
