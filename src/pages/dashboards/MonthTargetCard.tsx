// Repair 64 — "יעד החודש" at the top of תמונת מצב (desktop + /m/dashboard, admin only).
// The number is THE plan of /cashflow (usePlanBasis: cashflow_settings.recover_months → requiredRevenuePlan), so the
// dashboard and the cash-flow page always show the same target. Performance = money that entered the bank this month
// (paid by payment_date, incl. VAT). Mobile: read-only, no link to /cashflow.
// Repair 65 (Oren 2026-12-12): everything INCLUDING VAT, no before-VAT tooltip. The bar has four parts — נכנס עד כה ·
// בפירעון עד סוף החודש · באיחור · חסר — and "בפירעון" / "באיחור" are the very numbers of the "צריך להיכנס החודש" card
// (the host passes `due` = dueIncVat(pic), the same object that card shows). "צפוי עד סוף החודש" is gone.
// Repair 67 (Oren 2026-12-12): no stripes — one solid colour per state from moneyStateColors.ts (the same colours mark the
// cards below); חסר is rose (was grey), the empty track stays a light neutral; the legend = swatches identical to the
// segments, in the bar's order; each segment has a tooltip "<state>: ₪X — <meaning>".
import { Link } from 'react-router-dom'
import { Target } from 'lucide-react'
import { usePlanBasis } from '@/lib/cashflowData'
import { targetBar, type DueParts } from '@/lib/dashboardMoney'
import { cn } from '@/lib/utils'
// Repair 65: the SAME formatter as the due card and the drills (agorot shown when not round) — one number, one look
import { money } from '@/components/DrillDownDialog'
import { BAR_TRACK, MONEY_STATE, stateFill, type MoneyState } from '@/lib/moneyStateColors'

const pct = (part: number, whole: number) => (whole > 0 ? Math.max(0, Math.min(100, Math.round((part * 1000) / whole) / 10)) : 0)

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
  // the bar's order (right to left in RTL) = the legend's order
  const parts: { state: MoneyState; label: string; amount: number }[] = [
    { state: 'collected', label: 'נכנס עד כה', amount: b.collected },
    { state: 'upcoming', label: 'בפירעון עד סוף החודש', amount: b.upcoming },
    { state: 'late', label: 'באיחור', amount: b.late },
    { state: 'missing', label: 'חסר', amount: b.missing },
  ]
  return (
    <div className={shell} data-testid="month-target" data-target={b.target} data-collected={b.collected}
      data-upcoming={b.upcoming} data-late={b.late} data-gap={b.gap} data-months={recoverMonths}>
      <div className={cn('flex gap-x-4 gap-y-1', mobile ? 'flex-col' : 'flex-wrap items-baseline justify-between')}>
        <p className="flex items-center gap-2 text-base font-semibold" data-testid="month-target-title">
          <Target className="size-4 text-green-700" />
          יעד החודש: <span dir="ltr" className="tabular-nums text-green-800" data-testid="month-target-value">{money(b.target)}</span>
          <span className="text-xs font-normal text-muted-foreground">(כולל מע״מ)</span>
        </p>
        <p className={cn('text-sm font-semibold', b.covered ? MONEY_STATE.upcoming.text : MONEY_STATE.missing.text)} data-testid="month-target-status">
          {b.covered ? 'היעד מכוסה' : <>אם כל מה שבפירעון ובאיחור ייכנס, חסרים <span dir="ltr" className="tabular-nums">{money(b.gap)}</span></>}
        </p>
      </div>
      <div className="mt-2 flex h-3 w-full overflow-hidden rounded-full" style={{ background: BAR_TRACK }} dir="rtl" role="img" data-testid="month-target-bar"
        aria-label={`נכנס עד כה ${money(b.collected)}, בפירעון עד סוף החודש ${money(b.upcoming)}, באיחור ${money(b.late)}, חסר ${money(b.missing)}, מתוך ${money(b.target)}`}>
        {parts.map((p) => (
          <div key={p.state} className="h-full" style={{ width: `${pct(p.amount, b.scale)}%`, ...stateFill(p.state) }}
            title={`${p.label}: ${money(p.amount)} — ${MONEY_STATE[p.state].meaning}`} data-testid={`month-target-bar-${p.state}`} data-state={p.state} />
        ))}
      </div>
      <div className={cn('mt-1.5 flex gap-x-5 gap-y-0.5 text-xs', mobile ? 'flex-col' : 'flex-wrap')} data-testid="month-target-legend">
        {parts.map((p) => (
          <span key={p.state} className="inline-flex items-center gap-1.5" data-testid={`month-target-${p.state}`} title={MONEY_STATE[p.state].meaning}>
            <span className="inline-block size-2.5 shrink-0 rounded-[3px]" style={stateFill(p.state)} data-testid={`month-target-swatch-${p.state}`} />
            {p.label} <span dir="ltr" className={cn('font-semibold tabular-nums', MONEY_STATE[p.state].text)}>{money(p.amount)}</span>
          </span>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-muted-foreground" data-testid="month-target-plan">
        לפי התוכנית: סגירת המינוס תוך {recoverMonths} חודשים
        {!mobile && <> · <Link to="/cashflow" className="text-purple-700 hover:underline" data-testid="month-target-link">שנה בתזרים</Link></>}
        {base?.noBalance && <> · לא הוזנה יתרת בנק — מחושב מ-₪0</>}
      </p>
    </div>
  )
}
