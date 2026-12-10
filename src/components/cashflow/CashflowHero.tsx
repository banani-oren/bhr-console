// Repair 63 — the hero card at the top of the forecast: one plain sentence + three big numbers (revenue needed per
// quarter, ≈ placements per quarter, gap vs the current pace), the target picker (end of a quarter, or a month), and a
// "פרטים" expander with the accounting details (break-even, 6/12-month averages, the monthly average needed).
// Every number is passed in by the page, computed by cashflowPlan.ts — this component only displays.
import { useState } from 'react'
import { ChevronDown, ChevronLeft, Info, Target } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { cfMonthLabel } from '@/lib/cashflow'
import { quarterEnd, quarterLabel } from '@/lib/cashflowPlan'
import { cn } from '@/lib/utils'

const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const money = (ag: number) => ILS0.format(Math.round(ag / 100))

export type HeroNumbers = {
  /** text after "עד סוף" / "עד" */
  targetLabel: string
  /** required revenue before VAT per quarter (agorot) */
  perQuarter: number
  /** ≈ placements per quarter (null when there is no placement history) */
  placements: number | null
  placementBasis: string
  /** required − current pace, per quarter (≤ 0 → "אתם בקצב") */
  gapPerQuarter: number
  /** with the savings scenario (null when the scenario is off) */
  scenarioPerQuarter: number | null
  breakEven: number
  breakEvenTip: string
  avg6: number
  avg12: number
  /** average required per month up to the target (W) */
  perMonth: number
}

export default function CashflowHero({ n, quarterOptions, monthOptions, targetMonth, onTarget }: {
  n: HeroNumbers
  quarterOptions: string[]
  monthOptions: string[]
  targetMonth: string
  onTarget: (ym: string) => void
}) {
  const [details, setDetails] = useState(false)
  const inPace = n.gapPerQuarter <= 0
  const isQuarterEnd = quarterOptions.some((q) => quarterEnd(q) === targetMonth)
  return (
    <Card className="border-green-200" data-testid="cf-hero">
      <CardContent className="space-y-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-lg font-semibold" data-testid="cf-hero-sentence">
            <Target className="size-5 text-green-700" /> כדי שהחשבון יעבור לפלוס עד {n.targetLabel}:
          </p>
          <div className="flex flex-wrap items-center gap-1.5 text-sm" data-testid="cf-target-picker">
            <span className="text-muted-foreground">חשבון חיובי עד סוף:</span>
            {quarterOptions.map((q) => (
              <button key={q} type="button" onClick={() => onTarget(quarterEnd(q))} data-testid={`cf-target-${q}`} aria-pressed={targetMonth === quarterEnd(q)}
                className={cn('rounded-full border px-2.5 py-0.5 cursor-pointer', targetMonth === quarterEnd(q) ? 'border-green-600 bg-green-600 text-white' : 'hover:bg-muted')}>
                {quarterLabel(q)}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg bg-green-50 p-3" data-testid="cf-hero-revenue" data-agorot={n.perQuarter}>
            <p className="text-2xl font-bold tabular-nums text-green-700" dir="ltr" style={{ textAlign: 'right' }}>{money(n.perQuarter)}</p>
            <p className="text-sm text-muted-foreground">הכנסות ברבעון (לפני מע״מ)</p>
          </div>
          <div className="rounded-lg bg-muted/50 p-3" data-testid="cf-hero-placements" data-n={n.placements ?? ''} title={n.placementBasis}>
            <p className="flex items-center gap-1 text-2xl font-bold tabular-nums">
              {n.placements == null ? '—' : `≈ ${n.placements}`}
              <Info className="size-4 text-muted-foreground" aria-label={n.placementBasis} />
            </p>
            <p className="text-sm text-muted-foreground">השמות ברבעון</p>
          </div>
          <div className={cn('rounded-lg p-3', inPace ? 'bg-green-50' : 'bg-amber-50')} data-testid="cf-hero-gap" data-agorot={n.gapPerQuarter}>
            {inPace ? (
              <p className="text-2xl font-bold text-green-700">אתם בקצב</p>
            ) : (
              <p className="text-2xl font-bold tabular-nums text-amber-700" dir="ltr" style={{ textAlign: 'right' }}>{money(n.gapPerQuarter)}</p>
            )}
            <p className="text-sm text-muted-foreground">{inPace ? 'הקצב הנוכחי מספיק' : 'פער מול הקצב הנוכחי, ברבעון'}</p>
          </div>
        </div>

        {n.scenarioPerQuarter != null && (
          <p className="text-sm" data-testid="cf-hero-scenario">
            חיסכון בתרחיש מקטין את היעד ל-<span dir="ltr" className="font-semibold tabular-nums">{money(n.scenarioPerQuarter)}</span> ברבעון
          </p>
        )}
        <p className="text-xs text-muted-foreground" data-testid="cf-hero-civi">בקרוב: אילו משרות פתוחות ב-CIVI יכולות לסגור את הפער</p>

        <div>
          <button type="button" onClick={() => setDetails((d) => !d)} aria-expanded={details} data-testid="cf-hero-details-toggle"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground cursor-pointer">
            {details ? <ChevronDown className="size-4" /> : <ChevronLeft className="size-4" />} פרטים
          </button>
          {details && (
            <div className="mt-2 grid gap-2 rounded-md border bg-muted/30 p-3 text-sm md:grid-cols-2" data-testid="cf-hero-details">
              <p data-testid="cf-break-even" data-agorot={n.breakEven}>
                נקודת איזון: <span dir="ltr" className="font-semibold tabular-nums">{money(n.breakEven)}</span> לפני מע״מ בחודש
                <span className="mr-1 inline-flex cursor-help align-middle" title={n.breakEvenTip} data-testid="cf-break-even-tip"><Info className="size-3.5 text-muted-foreground" /></span>
              </p>
              <p data-testid="cf-averages">
                ממוצע 6 חודשים אחרונים: <span dir="ltr" className="font-semibold tabular-nums">{money(n.avg6)}</span> · 12 חודשים: <span dir="ltr" className="font-semibold tabular-nums">{money(n.avg12)}</span>
              </p>
              <p data-testid="cf-per-month" data-agorot={n.perMonth}>
                כדי להגיע לפלוס עד {n.targetLabel}: <span dir="ltr" className="font-semibold tabular-nums text-green-700">{money(n.perMonth)}</span> בחודש בממוצע
              </p>
              <p data-testid="cf-gap-month" data-agorot={n.perMonth - n.avg6}>
                פער ממוצע: <span dir="ltr" className={cn('font-semibold tabular-nums', n.perMonth - n.avg6 > 0 ? 'text-amber-700' : 'text-green-700')}>{money(n.perMonth - n.avg6)}</span> בחודש
              </p>
              <label className="flex flex-wrap items-center gap-2 md:col-span-2">
                <span className="text-muted-foreground">או חודש מסוים:</span>
                <select value={isQuarterEnd ? '' : targetMonth} onChange={(e) => e.target.value && onTarget(e.target.value)} data-testid="cf-target-month"
                  className="h-8 rounded-md border bg-background px-2 text-sm">
                  <option value="">—</option>
                  {monthOptions.map((m) => <option key={m} value={m}>{cfMonthLabel(m)}</option>)}
                </select>
              </label>
              <p className="text-xs text-muted-foreground md:col-span-2">
                ההכנסה הנדרשת = הצפי הקיים + הכנסה חדשה, כך שהיתרה משתפרת בהדרגה מהיום ועוברת לפלוס בחודש היעד. לא כולל בונוס על הכנסה חדשה.
              </p>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
