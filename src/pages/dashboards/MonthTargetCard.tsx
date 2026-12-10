// Repair 64 — "יעד החודש" at the top of תמונת מצב (desktop + /m/dashboard, admin only).
// The number is THE plan of /cashflow (usePlanBasis: cashflow_settings.recover_months → requiredRevenuePlan), so the
// dashboard and the cash-flow page always show the same target. Performance = money that entered the bank this month
// (paid by payment_date, incl. VAT); "צפוי" = R_upcoming incl. VAT. Mobile: read-only, no link to /cashflow.
import { Link } from 'react-router-dom'
import { Target } from 'lucide-react'
import { usePlanBasis } from '@/lib/cashflowData'
import { cn } from '@/lib/utils'

const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const money = (ag: number) => ILS0.format(Math.round(ag / 100))
const pct = (part: number, whole: number) => (whole > 0 ? Math.max(0, Math.min(100, Math.round((part * 1000) / whole) / 10)) : 0)
export const STRIPES = 'repeating-linear-gradient(-45deg, #86efac 0 6px, #dcfce7 6px 12px)'

export default function MonthTargetCard({ mobile = false }: { mobile?: boolean }) {
  const { target, recoverMonths, base, loading, error } = usePlanBasis()
  const shell = 'mb-3 rounded-lg border border-green-200 bg-green-50/40 px-3 py-2.5'
  if (loading) return <div className={shell} data-testid="month-target-loading"><p className="text-sm text-muted-foreground">טוען יעד החודש…</p></div>
  if (error || !target) {
    return (
      <div className={shell} data-testid="month-target-error">
        <p className="text-sm text-destructive">לא ניתן לחשב את יעד החודש כרגע.</p>
      </div>
    )
  }
  const scale = Math.max(target.targetCashIn, target.collectedSoFar + target.expectedRestOfMonth)
  const covered = target.gap <= 0
  return (
    <div className={shell} data-testid="month-target" data-target={target.targetCashIn} data-collected={target.collectedSoFar}
      data-expected={target.expectedRestOfMonth} data-gap={target.gap} data-months={recoverMonths}>
      <div className={cn('flex gap-x-4 gap-y-1', mobile ? 'flex-col' : 'flex-wrap items-baseline justify-between')}>
        <p className="flex items-center gap-2 text-base font-semibold" data-testid="month-target-title"
          title={`כולל מע״מ · לפני מע״מ: ${money(target.targetRevenueBeforeVat)}`}>
          <Target className="size-4 text-green-700" />
          יעד החודש: <span dir="ltr" className="tabular-nums text-green-800" data-testid="month-target-value">{money(target.targetCashIn)}</span>
        </p>
        <p className={cn('text-sm font-semibold', covered ? 'text-green-700' : 'text-amber-700')} data-testid="month-target-status">
          {covered ? 'היעד מכוסה' : <>חסרים <span dir="ltr" className="tabular-nums">{money(target.gap)}</span> כדי לעמוד ביעד</>}
        </p>
      </div>
      <div className="mt-2 flex h-3 w-full overflow-hidden rounded-full bg-slate-200" dir="rtl" role="img" data-testid="month-target-bar"
        aria-label={`נכנס ${money(target.collectedSoFar)}, צפוי ${money(target.expectedRestOfMonth)}, מתוך ${money(target.targetCashIn)}`}>
        <div className="h-full bg-green-600" style={{ width: `${pct(target.collectedSoFar, scale)}%` }} data-testid="month-target-bar-collected" />
        <div className="h-full" style={{ width: `${pct(target.expectedRestOfMonth, scale)}%`, background: STRIPES }} data-testid="month-target-bar-expected" />
      </div>
      <div className={cn('mt-1.5 flex gap-x-5 gap-y-0.5 text-xs', mobile ? 'flex-col' : 'flex-wrap')}>
        <span className="inline-flex items-center gap-1.5" data-testid="month-target-collected">
          <span className="inline-block size-2.5 rounded-sm bg-green-600" /> נכנס עד כה <span dir="ltr" className="font-semibold tabular-nums">{money(target.collectedSoFar)}</span>
        </span>
        <span className="inline-flex items-center gap-1.5" data-testid="month-target-expected">
          <span className="inline-block size-2.5 rounded-sm" style={{ background: STRIPES }} /> צפוי עד סוף החודש <span dir="ltr" className="font-semibold tabular-nums">{money(target.expectedRestOfMonth)}</span>
        </span>
      </div>
      <p className="mt-1.5 text-[11px] text-muted-foreground" data-testid="month-target-plan">
        לפי התוכנית: סגירת המינוס תוך {recoverMonths} חודשים
        {!mobile && <> · <Link to="/cashflow" className="text-purple-700 hover:underline" data-testid="month-target-link">שנה בתזרים</Link></>}
        {base?.noBalance && <> · לא הוזנה יתרת בנק — מחושב מ-₪0</>}
      </p>
    </div>
  )
}
