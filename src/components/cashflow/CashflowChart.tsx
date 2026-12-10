// Repair 62 — small chart above the table: closing balance per month (line) + inflows / outflows (bars).
// Recharts (the app's chart library); X axis reversed so the current month sits on the right, like the table.
// Repair 63: optional series "יתרה עם יעד ההכנסות" (green, dashed) and "יתרה בתרחיש" (grey, dashed); `quarters` draws
// quarter points in the calm palette of the quarter view (red = negative, green = target / positive, grey = neutral).
// Without the new props the monthly chart is the Repair 62 chart, unchanged.
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { HE_MONTHS, cfMonthLabel, type CfMonth } from '@/lib/cashflow'
import type { CfQuarter } from '@/lib/cashflowPlan'

const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const NAMES: Record<string, string> = { inflow: 'כניסות', outflow: 'יציאות', closing: 'יתרת סגירה', target: 'יתרה עם יעד ההכנסות', scenario: 'יתרה בתרחיש' }
const COLORS = { inflow: '#059669', outflow: '#e11d48', closing: '#7c3aed' }
// the app's positive colour (green-600, as in the bonus / status chips) and neutral greys
const GREEN = '#16a34a', GREY = '#64748b', GREY_LIGHT = '#94a3b8'
const CALM = { inflow: '#bbf7d0', outflow: '#fecaca', closing: GREY }

type Row = { key: string; label: string; full: string; inflow: number; outflow: number; closing: number; target?: number; scenario?: number }

function ChartTooltip({ active, payload }: { active?: boolean; payload?: { dataKey: string; value: number; payload?: Row }[] }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-md" dir="rtl">
      <p className="mb-1 font-semibold">{payload[0]?.payload?.full}</p>
      {payload.map((p) => (
        <p key={p.dataKey} className="flex justify-between gap-4">
          <span>{NAMES[p.dataKey] ?? p.dataKey}</span>
          <span dir="ltr" className={p.value < 0 ? 'text-red-600 tabular-nums' : 'tabular-nums'}>{ILS0.format(p.value)}</span>
        </p>
      ))}
    </div>
  )
}

export default function CashflowChart({ months, quarters, target, scenario }: {
  months: CfMonth[]
  /** Repair 63: draw these quarter points instead of the months (quarter view) */
  quarters?: CfQuarter[]
  /** Repair 63: closing with the revenue target, by month or quarter key (agorot) */
  target?: Map<string, number> | null
  /** Repair 63: closing in the savings scenario, by month or quarter key (agorot) */
  scenario?: Map<string, number> | null
}) {
  const sh = (ag: number) => Math.round(ag / 100)
  const extra = (key: string): Partial<Row> => ({
    ...(target?.has(key) ? { target: sh(target.get(key)!) } : {}),
    ...(scenario?.has(key) ? { scenario: sh(scenario.get(key)!) } : {}),
  })
  const data: Row[] = quarters
    ? quarters.map((q) => ({
      key: q.key, label: q.label, full: q.partial ? `${q.label} (מהיום)` : q.label,
      inflow: sh(q.inflow), outflow: sh(q.outflow), closing: sh(q.closing), ...extra(q.key),
    }))
    : months.map((m) => ({
      // axis: the month name only (12 consecutive months are unique; a Hebrew name + year mis-orders inside the SVG); tooltip: full
      key: m.key, label: HE_MONTHS[Number(m.key.slice(5, 7)) - 1], full: cfMonthLabel(m.key),
      inflow: sh(m.inflow), outflow: sh(m.outflow), closing: sh(m.closing), ...extra(m.key),
    }))
  const hasNegative = data.some((d) => d.closing < 0 || (d.target ?? 0) < 0 || (d.scenario ?? 0) < 0)
  const calm = !!quarters
  const C = calm ? CALM : COLORS
  return (
    <div className={calm ? 'h-72 w-full' : 'h-56 w-full'} data-testid="cashflow-chart" data-view={calm ? 'quarter' : 'month'} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 6, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" vertical={false} />
          <XAxis dataKey="label" reversed tick={{ fontSize: 11 }} tickLine={false} axisLine={false} interval={0} />
          <YAxis orientation="right" width={52} tick={{ fontSize: 11 }} tickLine={false} axisLine={false}
            tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}K` : String(v))} />
          <Tooltip content={<ChartTooltip />} />
          <Legend formatter={(v: string) => NAMES[v] ?? v} wrapperStyle={{ fontSize: 12, direction: 'rtl' }} />
          {hasNegative && <ReferenceLine y={0} stroke="#dc2626" strokeDasharray="4 2" />}
          <Bar dataKey="inflow" fill={C.inflow} radius={[3, 3, 0, 0]} maxBarSize={calm ? 36 : 18} />
          <Bar dataKey="outflow" fill={C.outflow} radius={[3, 3, 0, 0]} maxBarSize={calm ? 36 : 18} />
          <Line dataKey="closing" type="monotone" stroke={C.closing} strokeWidth={2.5} dot={{ r: 3 }} />
          {target && <Line dataKey="target" type="monotone" stroke={GREEN} strokeWidth={2.5} strokeDasharray="6 4" dot={{ r: 3 }} />}
          {scenario && <Line dataKey="scenario" type="monotone" stroke={GREY_LIGHT} strokeWidth={2} strokeDasharray="3 3" dot={{ r: 2 }} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
