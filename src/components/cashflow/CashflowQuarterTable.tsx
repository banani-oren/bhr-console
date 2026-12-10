// Repair 63 — the quarter table of the default view: calendar quarters as columns (RTL: the current quarter on the right).
// Opening = the first month's opening, closing = the last month's closing, flows summed (toQuarters, cashflowPlan.ts).
// Every cell opens the drill-down of the lines behind it, like the monthly table; "פירוט חודשי" is the Repair 62 table.
import type { CfQuarter } from '@/lib/cashflowPlan'
import { cn } from '@/lib/utils'

const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const money = (ag: number) => ILS0.format(Math.round(ag / 100))

export type QuarterCellKind = 'opening' | 'inflow' | 'outflow' | 'closing' | 'required' | 'gap' | 'targetClosing' | 'saving' | 'scenarioClosing'
export type QuarterCellRef = { row: 'quarter'; kind: QuarterCellKind; quarter: string }

type Extra = { required: number; gap: number; targetClosing: number } | undefined

export default function CashflowQuarterTable({ quarters, plan, saving, scenarioClosing, onCell }: {
  quarters: CfQuarter[]
  plan?: Map<string, NonNullable<Extra>> | null
  saving?: Map<string, number> | null
  scenarioClosing?: Map<string, number> | null
  onCell: (c: QuarterCellRef) => void
}) {
  const row = (label: string, kind: QuarterCellKind, value: (q: CfQuarter) => number, opts: { strong?: boolean; tone?: (v: number) => string | false; head?: string; showZero?: boolean } = {}) => (
    <tr data-testid={`cfq-row-${kind}`}>
      <th scope="row" className={cn('sticky right-0 z-10 border-b border-l border-border/60 bg-card px-3 py-1.5 text-right font-normal whitespace-nowrap', opts.strong && 'font-semibold', opts.head)}>{label}</th>
      {quarters.map((q) => {
        const v = value(q)
        const dash = v === 0 && !opts.showZero
        return (
          <td key={q.key} className="border-b border-border/60 p-0 text-left">
            <button type="button" dir="ltr" onClick={() => onCell({ row: 'quarter', kind, quarter: q.key })} data-testid={`cfq-${kind}-${q.key}`}
              className={cn('w-full px-3 py-1.5 text-left tabular-nums whitespace-nowrap hover:bg-muted cursor-pointer',
                dash && 'text-muted-foreground/60', v < 0 && 'text-red-600', opts.strong && 'font-semibold', !dash && opts.tone?.(v))}>
              {dash ? '—' : money(v)}
            </button>
          </td>
        )
      })}
    </tr>
  )
  return (
    <div className="overflow-x-auto rounded-md border" data-testid="cashflow-quarter-table-wrap">
      <table className="w-full border-separate border-spacing-0 text-sm" data-testid="cashflow-quarter-table">
        <thead>
          <tr>
            <th className="sticky right-0 z-10 border-b border-l bg-card px-3 py-2 text-right font-semibold">שורה</th>
            {quarters.map((q) => (
              <th key={q.key} scope="col" className="border-b bg-card px-3 py-2 text-left font-semibold whitespace-nowrap" data-testid={`cfq-col-${q.key}`}>
                {q.label}{q.partial && <span className="block text-[10px] font-normal text-muted-foreground">מהיום</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {row('יתרת פתיחה', 'opening', (q) => q.opening)}
          {row('כניסות (כולל מע״מ)', 'inflow', (q) => q.inflow)}
          {plan && row('הכנסה נדרשת (לפני מע״מ)', 'required', (q) => plan.get(q.key)?.required ?? 0, { tone: () => 'text-green-700', head: 'text-green-700' })}
          {plan && row('פער מול הצפי', 'gap', (q) => plan.get(q.key)?.gap ?? 0, { tone: () => 'text-amber-700' })}
          {row('יציאות', 'outflow', (q) => q.outflow)}
          {saving && row('חיסכון בתרחיש', 'saving', (q) => saving.get(q.key) ?? 0)}
          {row('יתרת סגירה', 'closing', (q) => q.closing, { strong: true })}
          {plan && row('יתרת סגירה עם היעד', 'targetClosing', (q) => plan.get(q.key)?.targetClosing ?? 0, { strong: true, tone: (v) => v >= 0 && 'text-green-700', head: 'text-green-700', showZero: true })}
          {scenarioClosing && row('יתרה בתרחיש', 'scenarioClosing', (q) => scenarioClosing.get(q.key) ?? 0, { strong: true })}
        </tbody>
      </table>
    </div>
  )
}
