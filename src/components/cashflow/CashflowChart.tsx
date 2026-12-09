// Repair 62 — small chart above the table: closing balance per month (line) + inflows / outflows (bars).
// Recharts (the app's chart library); X axis reversed so the current month sits on the right, like the table.
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { HE_MONTHS, cfMonthLabel, type CfMonth } from '@/lib/cashflow'

const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const NAMES: Record<string, string> = { inflow: 'כניסות', outflow: 'יציאות', closing: 'יתרת סגירה' }
const COLORS = { inflow: '#059669', outflow: '#e11d48', closing: '#7c3aed' }

type Row = { key: string; label: string; full: string; inflow: number; outflow: number; closing: number }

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

export default function CashflowChart({ months }: { months: CfMonth[] }) {
  const data: Row[] = months.map((m) => ({
    // axis: the month name only (12 consecutive months are unique; a Hebrew name + year mis-orders inside the SVG); tooltip: full
    key: m.key, label: HE_MONTHS[Number(m.key.slice(5, 7)) - 1], full: cfMonthLabel(m.key),
    inflow: Math.round(m.inflow / 100), outflow: Math.round(m.outflow / 100), closing: Math.round(m.closing / 100),
  }))
  const hasNegative = data.some((d) => d.closing < 0)
  return (
    <div className="h-56 w-full" data-testid="cashflow-chart" dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 6, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" vertical={false} />
          <XAxis dataKey="label" reversed tick={{ fontSize: 11 }} tickLine={false} axisLine={false} interval={0} />
          <YAxis orientation="right" width={52} tick={{ fontSize: 11 }} tickLine={false} axisLine={false}
            tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}K` : String(v))} />
          <Tooltip content={<ChartTooltip />} />
          <Legend formatter={(v: string) => NAMES[v] ?? v} wrapperStyle={{ fontSize: 12, direction: 'rtl' }} />
          {hasNegative && <ReferenceLine y={0} stroke="#dc2626" strokeDasharray="4 2" />}
          <Bar dataKey="inflow" fill={COLORS.inflow} radius={[3, 3, 0, 0]} maxBarSize={18} />
          <Bar dataKey="outflow" fill={COLORS.outflow} radius={[3, 3, 0, 0]} maxBarSize={18} />
          <Line dataKey="closing" type="monotone" stroke={COLORS.closing} strokeWidth={2.5} dot={{ r: 3 }} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
