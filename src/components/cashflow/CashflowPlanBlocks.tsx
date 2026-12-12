// Repair 64 — the top of /cashflow: three stacked blocks, one decision, one result (Oren 2026-12-10).
//   Block 1 "איפה אני עומד היום"   — four plain numbers of the current month (+ one short "ללא מועד" line when relevant)
//   Block 2 "התוכנית שלי"          — THE decision "בכמה חודשים לסגור את המינוס?" (cashflow_settings.recover_months) and its result
//   Block 3 "החודשים הקרובים"      — 3 months, then 3-month blocks (12 months); a table and a two-line chart, same columns, same order
// Every number is computed by the page from usePlanBasis() (the same plan the dashboard shows); this file only displays.
// Plain Hebrew; "לפני מע״מ" appears only in tooltips.
import { useEffect, useState } from 'react'
import { AlertTriangle, CalendarClock, Check, Hourglass, Landmark, Loader2, Target } from 'lucide-react'
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { HE_MONTHS, cfMonthLabel } from '@/lib/cashflow'
import { RECOVER_CHOICES, RECOVER_MAX, RECOVER_MIN, creditLine, type PlanColumn, type PlanSummary } from '@/lib/cashflowPlan'
import { cn } from '@/lib/utils'

const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const money = (ag: number) => ILS0.format(Math.round(ag / 100))
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const stamp = (ts: string) => new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(ts))

export type PlanCellKind = 'opening' | 'inflow' | 'inflowRest' | 'outflow' | 'target' | 'closing' | 'closingPlan' | 'outflowBank' | 'outflowCard'
export type PlanCellRef = { row: 'plan'; kind: PlanCellKind; col: number }

// ── Block 1 ────────────────────────────────────────────────────────────────
function Num({ label, value, sub, tone, onClick, testid, children }: {
  label: string; value: number | null; sub?: React.ReactNode; tone?: 'bad'; onClick?: () => void; testid: string; children?: React.ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border bg-background px-3 py-2.5" data-testid={testid} data-agorot={value ?? ''}>
      <span className="text-xs text-muted-foreground">{label}</span>
      {value == null ? (
        <span className="text-lg font-bold text-red-600" data-testid={`${testid}-value`}>לא הוזנה</span>
      ) : (
        <button type="button" onClick={onClick} disabled={!onClick} data-testid={`${testid}-value`} dir="ltr"
          className={cn('self-start rounded text-xl font-bold tabular-nums leading-tight', onClick && 'cursor-pointer hover:text-purple-700', tone === 'bad' && value < 0 && 'text-red-600')}>
          {money(value)}
        </button>
      )}
      {sub && <span className="text-[11px] leading-tight text-muted-foreground">{sub}</span>}
      {children}
    </div>
  )
}

export function NowBlock({ balanceToday, balanceAsOf, carried, inRest, outRest, endOfMonth, unplaced, onBalance, onCell, onUnplaced, inRestIncludesOverdue = true, pipeline, onPipeline, creditLimit, outSplit }: {
  /** null = no bank balance was ever entered */
  balanceToday: number | null
  balanceAsOf: string | null
  carried: boolean
  inRest: number
  outRest: number
  endOfMonth: number
  unplaced: { count: number; total: number }
  onBalance: () => void
  onCell: (k: PlanCellKind) => void
  onUnplaced: () => void
  /** Repair 65: the persisted "כולל באיחור" setting — "ייכנס עוד החודש" says explicitly whether באיחור is in it */
  inRestIncludesOverdue?: boolean
  /** Repair 65: "בתהליך גיוס — ייכנס רק באיוש" (open-recruitment remainders, incl. VAT) — information only, never summed */
  pipeline?: { count: number; total: number }
  onPipeline?: () => void
  /** Repair 66: cashflow_settings.credit_limit_agorot — one quiet line "מסגרת · נותרו" under the balance */
  creditLimit?: number | string | null
  /** Repair 68: "ייצא עוד החודש" = straight from the bank + card charges (each card + its charge date) */
  outSplit?: { bank: number; card: number; cards: { label: string; date: string; amount: number }[] } | null
}) {
  const credit = balanceToday == null ? null : creditLine(creditLimit, balanceToday)
  return (
    <Card data-testid="cf-block-now">
      <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base font-semibold"><Landmark className="size-4 text-purple-600" /> איפה אני עומד היום</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Num label="יתרה בבנק היום" value={balanceToday} testid="cf-now-balance" onClick={balanceToday == null ? undefined : () => onCell('opening')}
            sub={balanceAsOf ? <>לפי היתרה שהוזנה ב-{dmy(balanceAsOf)}{carried ? ' ועוד התנועות מאז' : ''}</> : 'התחזית מתחילה מ-₪0'}>
            {credit && (
              <span data-testid="cf-now-credit" data-limit={credit.limit} data-remaining={credit.remaining} data-low={credit.low ? '1' : '0'}
                className={cn('text-[11px] leading-tight', credit.low ? 'font-medium text-red-600' : 'text-muted-foreground')}>
                מסגרת: <span dir="ltr" className="tabular-nums">{money(credit.limit)}</span> · נותרו <span dir="ltr" className="tabular-nums">{money(credit.remaining)}</span>
              </span>
            )}
            <Button size="sm" variant={balanceToday == null ? 'default' : 'outline'} className="mt-1 h-7 self-start px-2 text-xs" onClick={onBalance} data-testid="cf-balance-btn">עדכן</Button>
          </Num>
          <Num label={inRestIncludesOverdue ? "ייכנס עוד החודש (כולל באיחור)" : "ייכנס עוד החודש (לא כולל באיחור)"} value={inRest} testid="cf-now-in" onClick={() => onCell('inflowRest')}
            sub={inRestIncludesOverdue ? "בפירעון עד סוף החודש, באיחור וצפוי · כולל מע״מ" : "בפירעון עד סוף החודש וצפוי · כולל מע״מ"} />
          <Num label="ייצא עוד החודש" value={outRest} testid="cf-now-out" onClick={() => onCell('outflow')} sub="מהיום ועד סוף החודש">
            {outSplit && (
              <span className="text-[11px] leading-tight text-muted-foreground" data-testid="cf-now-out-split" data-bank={outSplit.bank} data-card={outSplit.card}>
                <button type="button" onClick={() => onCell('outflowBank')} data-testid="cf-now-out-bank" className="hover:text-purple-700 hover:underline cursor-pointer">
                  מהבנק ישירות <span dir="ltr" className="tabular-nums">{money(outSplit.bank)}</span>
                </button>
                {' · '}
                <button type="button" onClick={() => onCell('outflowCard')} data-testid="cf-now-out-card" className="text-right hover:text-purple-700 hover:underline cursor-pointer">
                  חיובי אשראי <span dir="ltr" className="tabular-nums">{money(outSplit.card)}</span>
                  {' '}({outSplit.cards.map((c) => `${c.label} ${dmy(c.date).slice(0, 5)} ${money(c.amount)}`).join(' · ')})
                </button>
              </span>
            )}
          </Num>
          <Num label="צפי לסוף החודש" value={endOfMonth} tone="bad" testid="cf-now-end" onClick={() => onCell('closing')} sub="לפי הצפי, בלי כסף חדש" />
        </div>
        {unplaced.count > 0 && (
          <button type="button" onClick={onUnplaced} data-testid="cf-notice-unplaced"
            className="flex w-full items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-right text-sm text-amber-800 hover:bg-amber-100 cursor-pointer">
            <AlertTriangle className="size-4 shrink-0" />
            <span>{unplaced.count} חיובים (<span dir="ltr" className="tabular-nums">{money(unplaced.total)}</span>) בלי מועד — לא נכללים בצפי · <span className="underline">לקבוע מועד</span></span>
          </button>
        )}
        {pipeline && pipeline.count > 0 && (
          <button type="button" onClick={onPipeline} data-testid="cf-now-pipeline" data-agorot={pipeline.total}
            className="flex w-full items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-right text-sm text-slate-700 hover:bg-slate-100 cursor-pointer">
            <Hourglass className="size-4 shrink-0 text-slate-500" />
            <span>בתהליך גיוס — ייכנס רק באיוש: <span dir="ltr" className="tabular-nums font-medium">{money(pipeline.total)}</span> · {pipeline.count} משרות <span className="text-xs text-muted-foreground">(לא נכלל בצפי ובסכומים)</span></span>
          </button>
        )}
      </CardContent>
    </Card>
  )
}

// ── Block 2 ────────────────────────────────────────────────────────────────
export function PlanBlock({ months, recoverBy, setAt, canSave, onSave, summary, positiveNow, placementBasis }: {
  months: number
  recoverBy: string
  setAt: string | null
  canSave: boolean
  /** persists recover_months; resolves on success, throws a Hebrew message on failure */
  onSave: (n: number) => Promise<void>
  summary: PlanSummary
  /** the account is not overdrawn today */
  positiveNow: boolean
  placementBasis: string
}) {
  const [pending, setPending] = useState<number | null>(null)
  const [saved, setSaved] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [otherOpen, setOtherOpen] = useState(false)
  const [otherText, setOtherText] = useState('')
  const shown = pending ?? months
  const isChoice = (RECOVER_CHOICES as readonly number[]).includes(shown)
  useEffect(() => { if (!saved) return; const t = setTimeout(() => setSaved(false), 4000); return () => clearTimeout(t) }, [saved])

  const save = async (n: number) => {
    if (!Number.isInteger(n) || n < RECOVER_MIN || n > RECOVER_MAX) { setErr(`יש לבחור מספר חודשים בין ${RECOVER_MIN} ל-${RECOVER_MAX}`); return }
    setErr(null)
    if (n === months) { setOtherOpen(false); return }
    setPending(n); setSaved(false)
    try { await onSave(n); setSaved(true); setOtherOpen(false) } catch (e) { setErr(e instanceof Error ? e.message : 'השמירה נכשלה — נסה שוב') } finally { setPending(null) }
  }
  const commitOther = () => { const v = Number(otherText.trim()); if (otherText.trim() === '') return; void save(v) }
  const busy = pending != null
  const inPace = summary.gapGross <= 0
  return (
    <Card className="border-green-200" data-testid="cf-block-plan" data-months={months}>
      <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base font-semibold"><Target className="size-4 text-green-700" /> התוכנית שלי</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-sm font-medium" id="cf-recover-label">בכמה חודשים לסגור את המינוס?</span>
          <div className="flex rounded-lg border p-0.5" role="radiogroup" aria-labelledby="cf-recover-label" data-testid="cf-recover">
            {RECOVER_CHOICES.map((n) => (
              <button key={n} type="button" role="radio" aria-checked={shown === n && !otherOpen} disabled={!canSave || busy} onClick={() => { setOtherOpen(false); void save(n) }}
                data-testid={`cf-recover-${n}`}
                className={cn('min-w-10 rounded-md px-3 py-1 text-sm tabular-nums cursor-pointer disabled:cursor-not-allowed', shown === n && !otherOpen ? 'bg-green-600 text-white' : 'hover:bg-muted')}>
                {n}
              </button>
            ))}
            <button type="button" role="radio" aria-checked={!isChoice || otherOpen} disabled={!canSave || busy} data-testid="cf-recover-other"
              onClick={() => { setOtherOpen(true); setOtherText(String(shown)) }}
              className={cn('rounded-md px-3 py-1 text-sm cursor-pointer disabled:cursor-not-allowed', !isChoice || otherOpen ? 'bg-green-600 text-white' : 'hover:bg-muted')}>
              {!isChoice && !otherOpen ? `אחר: ${shown}` : 'אחר'}
            </button>
          </div>
          {otherOpen && (
            <span className="inline-flex items-center gap-1.5">
              <input type="number" min={RECOVER_MIN} max={RECOVER_MAX} step={1} value={otherText} autoFocus disabled={busy}
                onChange={(e) => setOtherText(e.target.value)} onBlur={commitOther} onKeyDown={(e) => { if (e.key === 'Enter') commitOther(); if (e.key === 'Escape') setOtherOpen(false) }}
                className="h-8 w-16 rounded-md border bg-background px-2 text-sm tabular-nums" aria-label="מספר חודשים (1–24)" data-testid="cf-recover-input" />
              <span className="text-xs text-muted-foreground">חודשים (1–24)</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1 text-xs" aria-live="polite" data-testid="cf-recover-state">
            {busy && <><Loader2 className="size-3.5 animate-spin" /> שומר…</>}
            {!busy && saved && <span className="inline-flex items-center gap-1 text-green-700" data-testid="cf-recover-saved"><Check className="size-3.5" /> נשמר</span>}
          </span>
        </div>
        {err && <p className="text-sm text-destructive" role="alert" data-testid="cf-recover-error">{err}</p>}
        {setAt && <p className="text-[11px] text-muted-foreground" data-testid="cf-recover-audit">נקבע לאחרונה: {stamp(setAt)} · משמש גם את יעד החודש בדשבורד</p>}

        <p className="text-base leading-relaxed" data-testid="cf-plan-sentence" data-agorot={summary.perMonthGross}>
          {positiveNow ? `כדי להישאר בפלוס ב-${months} החודשים הקרובים (עד סוף ${cfMonthLabel(recoverBy)})` : `כדי לחזור לפלוס תוך ${months} חודשים (עד סוף ${cfMonthLabel(recoverBy)})`} צריך להכניס בממוצע{' '}
          <strong className="text-green-700" title={`לפני מע״מ: ${money(summary.perMonthNet)} בחודש`}><span dir="ltr" className="tabular-nums">{money(summary.perMonthGross)}</span> בחודש</strong>{' '}
          (כולל מע״מ)
          {summary.placements != null && <> — <span title={placementBasis} className="cursor-help underline decoration-dotted" data-testid="cf-plan-placements">כ-{summary.placements} השמות בחודש</span></>}.
        </p>
        <p className="flex flex-wrap items-center gap-x-2 text-sm" data-testid="cf-plan-compare" data-gap={summary.gapGross}>
          <span>בחצי השנה האחרונה נכנסו בממוצע <span dir="ltr" className="font-semibold tabular-nums">{money(summary.recentGross)}</span> בחודש</span>
          <span aria-hidden>←</span>
          {inPace
            ? <span className="rounded-full bg-green-50 px-2 py-0.5 font-semibold text-green-700" data-testid="cf-plan-inpace">אתם בקצב</span>
            : <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-700" data-testid="cf-plan-gap">פער של <span dir="ltr" className="tabular-nums">{money(summary.gapGross)}</span> בחודש</span>}
        </p>
      </CardContent>
    </Card>
  )
}

// ── Block 3 ────────────────────────────────────────────────────────────────
type RowDef = { kind: PlanCellKind; label: string; value: (c: PlanColumn) => number; tone?: 'green' | 'closing' | 'closingPlan'; strong?: boolean; tip?: string }
const ROWS: RowDef[] = [
  { kind: 'opening', label: 'יתרת פתיחה', value: (c) => c.opening, tip: 'בחודש הנוכחי: היתרה היום' },
  { kind: 'inflow', label: 'נכנס/צפוי להיכנס', value: (c) => c.inflow, tip: 'בחודש הנוכחי: כולל מה שכבר נכנס החודש' },
  { kind: 'outflow', label: 'יוצא', value: (c) => c.outflow, tip: 'בחודש הנוכחי: מהיום ועד סוף החודש' },
  { kind: 'target', label: 'יעד הכנסה לפי התוכנית', value: (c) => c.target, tone: 'green', strong: true, tip: 'כולל מע״מ · בחודש הנוכחי כולל מה שכבר נכנס = יעד החודש בדשבורד' },
  { kind: 'closing', label: 'יתרת סגירה לפי הצפי', value: (c) => c.closing, tone: 'closing', strong: true },
  { kind: 'closingPlan', label: 'יתרת סגירה אם עומדים ביעד', value: (c) => c.closingPlan, tone: 'closingPlan', strong: true },
]
const shortLabel = (c: PlanColumn) => c.months.length === 1 ? HE_MONTHS[Number(c.months[0].slice(5, 7)) - 1]
  : `${HE_MONTHS[Number(c.months[0].slice(5, 7)) - 1]}–${HE_MONTHS[Number(c.months[c.months.length - 1].slice(5, 7)) - 1]}`

function ChartTip({ active, payload }: { active?: boolean; payload?: { dataKey: string; value: number; payload?: { full: string } }[] }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-md" dir="rtl">
      <p className="mb-1 font-semibold">{payload[0]?.payload?.full}</p>
      {payload.map((p) => (
        <p key={p.dataKey} className="flex justify-between gap-4">
          <span>{p.dataKey === 'plan' ? 'לפי התוכנית' : 'לפי הצפי'}</span>
          <span dir="ltr" className={cn('tabular-nums', p.value < 0 && 'text-red-600')}>{ILS0.format(p.value)}</span>
        </p>
      ))}
    </div>
  )
}

export function MonthsBlock({ columns, onCell }: { columns: PlanColumn[]; onCell: (c: PlanCellRef) => void }) {
  const data = columns.map((c) => ({ key: c.key, label: shortLabel(c), full: c.label, forecast: Math.round(c.closing / 100), plan: Math.round(c.closingPlan / 100) }))
  return (
    <Card className="min-w-0" data-testid="cf-block-months">
      <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base font-semibold"><CalendarClock className="size-4 text-purple-600" /> החודשים הקרובים</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="overflow-x-auto rounded-md border" data-testid="cf-plan-table-wrap">
          <table className="w-full border-separate border-spacing-0 text-sm" data-testid="cf-plan-table">
            <thead>
              <tr>
                <th className="sticky right-0 z-10 border-b border-l bg-card px-3 py-2 text-right font-semibold" />
                {columns.map((c, i) => (
                  <th key={c.key} scope="col" data-testid={`cf-plan-col-${i}`} data-months={c.months.join(',')}
                    className={cn('border-b bg-card px-3 py-2 text-left font-semibold whitespace-nowrap', i === 3 && 'border-r-2 border-r-border')}>
                    {c.label}{c.current && <span className="block text-[10px] font-normal text-muted-foreground">החודש</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.map((r) => (
                <tr key={r.kind} data-testid={`cf-plan-row-${r.kind}`}>
                  <th scope="row" title={r.tip}
                    className={cn('sticky right-0 z-10 border-b border-l border-border/60 bg-card px-3 py-1.5 text-right font-normal whitespace-nowrap', r.strong && 'font-semibold', r.tone === 'green' && 'text-green-700', r.tone === 'closingPlan' && 'text-green-700')}>
                    {r.label}
                  </th>
                  {columns.map((c, i) => {
                    const v = r.value(c)
                    return (
                      <td key={c.key} className={cn('border-b border-border/60 p-0', i === 3 && 'border-r-2 border-r-border')}>
                        <button type="button" dir="ltr" onClick={() => onCell({ row: 'plan', kind: r.kind, col: i })} data-testid={`cf-plan-${r.kind}-${i}`} data-agorot={v}
                          className={cn('w-full px-3 py-1.5 text-left tabular-nums whitespace-nowrap hover:bg-muted cursor-pointer', r.strong && 'font-semibold',
                            r.tone === 'green' && 'text-green-700', (r.tone === 'closing' || r.kind === 'opening') && v < 0 && 'text-red-600',
                            r.tone === 'closingPlan' && (v < 0 ? 'text-red-600' : 'text-green-700'))}>
                          {money(v)}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">כל הסכומים כוללים מע״מ. לחיצה על סכום פותחת את הפירוט. "יעד הכנסה" = הצפי הקיים ועוד ההכנסה החדשה שהתוכנית דורשת (לא כולל בונוס על הכנסה חדשה).</p>
        <div className="h-60 w-full" data-testid="cf-plan-chart" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 6, right: 8, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" vertical={false} />
              <XAxis dataKey="label" reversed tick={{ fontSize: 11 }} tickLine={false} axisLine={false} interval={0} padding={{ left: 48, right: 36 }} />
              <YAxis orientation="right" width={52} tick={{ fontSize: 11 }} tickLine={false} axisLine={false}
                tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}K` : String(v))} />
              <Tooltip content={<ChartTip />} />
              <Legend formatter={(v: string) => (v === 'plan' ? 'לפי התוכנית' : 'לפי הצפי')} wrapperStyle={{ fontSize: 12, direction: 'rtl' }} />
              <ReferenceLine y={0} stroke="#94a3b8" strokeWidth={1.5} />
              <Line dataKey="forecast" type="monotone" stroke="#64748b" strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
              <Line dataKey="plan" type="monotone" stroke="#16a34a" strokeWidth={2.5} strokeDasharray="6 4" dot={{ r: 3 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  )
}
