// Repair 64 — "יעד החודש" at the top of תמונת מצב (desktop + /m/dashboard, admin only).
// The number is THE plan of /cashflow (usePlanBasis: cashflow_settings.recover_months → requiredRevenuePlan), so the
// dashboard and the cash-flow page always show the same target. Performance = money that entered the bank this month
// (paid by payment_date, incl. VAT). Mobile: read-only, no link to /cashflow.
// Repair 65 (Oren 2026-12-12): everything INCLUDING VAT, no before-VAT tooltip. The bar has four parts — נכנס עד כה ·
// בפירעון עד סוף החודש · באיחור · חסר — and "בפירעון" / "באיחור" are the very numbers of the "צריך להיכנס החודש" card
// (the host passes `due` = dueIncVat(pic), the same object that card shows). "צפוי עד סוף החודש" is gone.
import { Link } from 'react-router-dom'
import { Target } from 'lucide-react'
import { usePlanBasis } from '@/lib/cashflowData'
import { targetBar, type DueParts } from '@/lib/dashboardMoney'
import { cn } from '@/lib/utils'
// Repair 65: the SAME formatter as the due card and the drills (agorot shown when not round) — one number, one look
import { money } from '@/components/DrillDownDialog'

const pct = (part: number, whole: number) => (whole > 0 ? Math.max(0, Math.min(100, Math.round((part * 1000) / whole) / 10)) : 0)
export const STRIPES = 'repeating-linear-gradient(-45deg, #86efac 0 6px, #dcfce7 6px 12px)'
export const AMBER_STRIPES = 'repeating-linear-gradient(-45deg, #fcd34d 0 6px, #fef3c7 6px 12px)'

export default function MonthTargetCard({ mobile = false, due, dueLoading = false, dueError = false, basis }: {
  mobile?: boolean
  /** "צריך להיכנס החודש" incl. VAT — null while תמונת מצב loads / fails */
  due: DueParts | null
  dueLoading?: boolean
  dueError?: boolean
  /** Repair 66: the host's usePlanBasis() (StatusPicture also needs the plan for the month cards — computed ONCE) */
  basis: ReturnType<typeof usePlanBasis>
}) {
  const { target, recoverMonths, base, loading, error } = basis
  const shell = 'mb-3 rounded-lg border border-green-200 bg-green-50/40 px-3 py-2.5'
  if (loading || (dueLoading && !due)) return <div className={shell} data-testid="month-target-loading"><p className="text-sm text-muted-foreground">טוען יעד החודש…</p></div>
  if (error || !target || dueError || !due) {
    return (
      <div className={shell} data-testid="month-target-error">
        <p className="text-sm text-destructive">לא ניתן לחשב את יעד החודש כרגע.</p>
      </div>
    )
  }
  const b = targetBar(target, due)
  return (
    <div className={shell} data-testid="month-target" data-target={b.target} data-collected={b.collected}
      data-upcoming={b.upcoming} data-late={b.late} data-gap={b.gap} data-months={recoverMonths}>
      <div className={cn('flex gap-x-4 gap-y-1', mobile ? 'flex-col' : 'flex-wrap items-baseline justify-between')}>
        <p className="flex items-center gap-2 text-base font-semibold" data-testid="month-target-title">
          <Target className="size-4 text-green-700" />
          יעד החודש: <span dir="ltr" className="tabular-nums text-green-800" data-testid="month-target-value">{money(b.target)}</span>
          <span className="text-xs font-normal text-muted-foreground">(כולל מע״מ)</span>
        </p>
        <p className={cn('text-sm font-semibold', b.covered ? 'text-green-700' : 'text-amber-700')} data-testid="month-target-status">
          {b.covered ? 'היעד מכוסה' : <>אם כל מה שבפירעון ובאיחור ייכנס, חסרים <span dir="ltr" className="tabular-nums">{money(b.gap)}</span></>}
        </p>
      </div>
      <div className="mt-2 flex h-3 w-full overflow-hidden rounded-full bg-slate-200" dir="rtl" role="img" data-testid="month-target-bar"
        aria-label={`נכנס עד כה ${money(b.collected)}, בפירעון עד סוף החודש ${money(b.upcoming)}, באיחור ${money(b.late)}, חסר ${money(b.missing)}, מתוך ${money(b.target)}`}>
        <div className="h-full bg-green-600" style={{ width: `${pct(b.collected, b.scale)}%` }} data-testid="month-target-bar-collected" />
        <div className="h-full" style={{ width: `${pct(b.upcoming, b.scale)}%`, background: STRIPES }} data-testid="month-target-bar-upcoming" />
        <div className="h-full" style={{ width: `${pct(b.late, b.scale)}%`, background: AMBER_STRIPES }} data-testid="month-target-bar-late" />
        <div className="h-full flex-1" data-testid="month-target-bar-missing" />
      </div>
      <div className={cn('mt-1.5 flex gap-x-5 gap-y-0.5 text-xs', mobile ? 'flex-col' : 'flex-wrap')}>
        <span className="inline-flex items-center gap-1.5" data-testid="month-target-collected">
          <span className="inline-block size-2.5 rounded-sm bg-green-600" /> נכנס עד כה <span dir="ltr" className="font-semibold tabular-nums">{money(b.collected)}</span>
        </span>
        <span className="inline-flex items-center gap-1.5" data-testid="month-target-upcoming">
          <span className="inline-block size-2.5 rounded-sm" style={{ background: STRIPES }} /> בפירעון עד סוף החודש <span dir="ltr" className="font-semibold tabular-nums">{money(b.upcoming)}</span>
        </span>
        <span className="inline-flex items-center gap-1.5" data-testid="month-target-late">
          <span className="inline-block size-2.5 rounded-sm" style={{ background: AMBER_STRIPES }} /> באיחור <span dir="ltr" className="font-semibold tabular-nums">{money(b.late)}</span>
        </span>
        <span className="inline-flex items-center gap-1.5" data-testid="month-target-missing">
          <span className="inline-block size-2.5 rounded-sm bg-slate-200 ring-1 ring-slate-300" /> חסר <span dir="ltr" className="font-semibold tabular-nums">{money(b.missing)}</span>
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
