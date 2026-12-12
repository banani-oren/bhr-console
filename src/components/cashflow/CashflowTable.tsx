// Repair 62 — the 12-month cash-flow table. Months are columns (RTL: the current month first, on the right), rows are
// grouped (יתרת פתיחה · כניסות · יציאות by category · יתרת סגירה). EVERY cell is a button that opens the drill-down of
// the exact lines behind it (the host builds the DrillSpec). The first column is sticky; the table scrolls inside its card.
// Repair 63: optional rows when the revenue target / the savings scenario are shown (without them: Repair 62 as is).
import { Fragment, useState } from 'react'
import { ChevronDown, ChevronLeft, AlertTriangle } from 'lucide-react'
import { CARDS_CATEGORY, CATEGORIES, OUT_CATEGORY_LABEL, type CfOutCategory, type CfLine, type CfMonth, type CfResult } from '@/lib/cashflow'
import type { PlanMonth } from '@/lib/cashflowPlan'
import { cn } from '@/lib/utils'

const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
/** Table cells show whole shekels (the drill shows agorot). */
const cellMoney = (ag: number) => ILS0.format(Math.round(ag / 100))

export type CellRef =
  | { row: 'opening' | 'closing' | 'inflow' | 'outflow'; month: string }
  | { row: 'invoiced' | 'overdue' | 'planned'; month: string }
  | { row: 'category'; category: CfOutCategory; month: string }
  | { row: 'item'; category: CfOutCategory; itemKey: string; month: string }
  // Repair 63
  | { row: 'required' | 'gap' | 'targetClosing' | 'saving'; month: string }

const sum = (ls: CfLine[]) => ls.reduce((s, l) => s + l.amount, 0)

function Cell({ ag, onClick, testid, className, strong, tone, showZero }: { ag: number; onClick: () => void; testid: string; className?: string; strong?: boolean; tone?: string | false; showZero?: boolean }) {
  return (
  <td className={cn('border-b border-border/60 p-0 text-left', className)}>
    <button type="button" onClick={onClick} data-testid={testid}
      className={cn('w-full px-2 py-1.5 text-left tabular-nums whitespace-nowrap hover:bg-purple-50 focus-visible:bg-purple-50 focus-visible:outline-none cursor-pointer',
        ag === 0 && !showZero && 'text-muted-foreground/60', ag < 0 && 'text-red-600', strong && 'font-semibold', (ag !== 0 || showZero) && tone)}
      dir="ltr">
      {ag === 0 && !showZero ? '—' : cellMoney(ag)}
    </button>
  </td>
  )
}
function Head({ children, className, level = 0 }: { children: React.ReactNode; className?: string; level?: 0 | 1 | 2 }) {
  return (
  <th scope="row" className={cn('sticky right-0 z-10 border-b border-l border-border/60 bg-card px-3 py-1.5 text-right font-normal whitespace-nowrap',
    level === 1 && 'pr-6', level === 2 && 'pr-10 text-xs text-muted-foreground', className)}>
    {children}
  </th>
  )
}
function Section({ label, span }: { label: string; span: number }) {
  return (
  <tr className="bg-muted/40">
    <th scope="rowgroup" className="sticky right-0 z-10 bg-muted px-3 py-1 text-right text-xs font-semibold text-muted-foreground">{label}</th>
    <td colSpan={span} className="bg-muted/40" />
  </tr>
  )
}

export default function CashflowTable({ result, includePrivate, includeOverdue, onCell, plan, saving }: {
  result: CfResult
  includePrivate: boolean
  includeOverdue: boolean
  onCell: (c: CellRef) => void
  /** Repair 63: the required-revenue plan by month ("הצג יעד") */
  plan?: Map<string, PlanMonth> | null
  /** Repair 63: monthly saving of the scenario by month ("הצג תרחיש חיסכון") */
  saving?: Map<string, number> | null
}) {
  const [open, setOpen] = useState<Set<CfOutCategory>>(new Set())
  const months = result.months
  // Repair 68: + "חיובי אשראי (בפועל)" (imported card settlements) when there are any — the categories keep their order
  const cats: CfOutCategory[] = [...CATEGORIES.filter((c) => includePrivate || c !== 'private'), ...(result.items.some((i) => i.category === CARDS_CATEGORY) ? [CARDS_CATEGORY] : [])]
  const toggle = (c: CfOutCategory) => setOpen((p) => { const n = new Set(p); if (n.has(c)) n.delete(c); else n.add(c); return n })

  const itemsOf = (c: CfOutCategory) => {
    // only rows that move money somewhere in the 12 months (inactive / zero rows add nothing)
    const keys = result.items.filter((i) => i.category === c)
    return keys.filter((i) => months.some((m) => m.out.some((l) => l.itemKey === i.itemKey)))
  }

  return (
    <div className="cashflow-table-wrap max-h-[max(24rem,calc(100dvh-16rem))] overflow-auto rounded-md border" data-testid="cashflow-table-wrap">
      <table className="w-max min-w-full border-separate border-spacing-0 text-sm" data-testid="cashflow-table">
        <thead>
          <tr>
            <th className="sticky top-0 right-0 z-30 border-b border-l bg-card px-3 py-2 text-right font-semibold">שורה</th>
            {months.map((m, k) => (
              <th key={m.key} scope="col" className={cn('sticky top-0 z-20 min-w-[6.75rem] border-b bg-card px-2 py-2 text-left font-semibold whitespace-nowrap', k === 0 && 'bg-purple-50')}
                data-testid={`cf-month-${m.key}`}>
                {m.label}{k === 0 && <span className="block text-[10px] font-normal text-muted-foreground">מהיום והלאה</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <Head className="font-medium">יתרת פתיחה</Head>
            {months.map((m) => <Cell key={m.key} ag={m.opening} testid={`cf-opening-${m.key}`} onClick={() => onCell({ row: 'opening', month: m.key })} />)}
          </tr>

          <Section label="כניסות (כולל מע״מ)" span={months.length} />
          <tr>
            <Head level={1}>חשבונות שהופקו</Head>
            {months.map((m) => <Cell key={m.key} ag={sum(m.invoiced)} testid={`cf-invoiced-${m.key}`} onClick={() => onCell({ row: 'invoiced', month: m.key })} />)}
          </tr>
          <tr>
            <Head level={1}>
              באיחור
              {!includeOverdue && result.overdueAll.length > 0 && <span className="mr-1 text-[11px] text-amber-700">(לא נכלל)</span>}
            </Head>
            {months.map((m, k) => (
              <Cell key={m.key} ag={k === 0 && !includeOverdue ? 0 : sum(m.overdue)} testid={`cf-overdue-${m.key}`}
                onClick={() => onCell({ row: 'overdue', month: m.key })} />
            ))}
          </tr>
          <tr>
            <Head level={1}>צפי שטרם הופק</Head>
            {months.map((m) => <Cell key={m.key} ag={sum(m.planned)} testid={`cf-planned-${m.key}`} onClick={() => onCell({ row: 'planned', month: m.key })} />)}
          </tr>
          <tr className="bg-emerald-50/40">
            <Head className="font-semibold">סה״כ כניסות</Head>
            {months.map((m) => <Cell key={m.key} ag={m.inflow} strong testid={`cf-inflow-${m.key}`} onClick={() => onCell({ row: 'inflow', month: m.key })} />)}
          </tr>
          {plan && (
            <>
              <tr data-testid="cf-row-required">
                <Head level={1} className="text-green-700">הכנסה נדרשת (לפני מע״מ)</Head>
                {months.map((m) => <Cell key={m.key} ag={plan.get(m.key)?.requiredNet ?? 0} tone="text-green-700" testid={`cf-required-${m.key}`} onClick={() => onCell({ row: 'required', month: m.key })} />)}
              </tr>
              <tr data-testid="cf-row-gap">
                <Head level={1}>פער מול הצפי</Head>
                {months.map((m) => <Cell key={m.key} ag={plan.get(m.key)?.extraNet ?? 0} tone="text-amber-700" testid={`cf-gap-${m.key}`} onClick={() => onCell({ row: 'gap', month: m.key })} />)}
              </tr>
            </>
          )}

          <Section label="יציאות" span={months.length} />
          {cats.map((c) => {
            const isOpen = open.has(c)
            const items = itemsOf(c)
            return (
              <Fragment key={c}>
                <tr>
                  <Head level={1}>
                    <button type="button" onClick={() => toggle(c)} className="inline-flex items-center gap-1 hover:text-purple-700 cursor-pointer"
                      aria-expanded={isOpen} data-testid={`cf-cat-toggle-${c}`}>
                      {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronLeft className="size-3.5" />}
                      {OUT_CATEGORY_LABEL[c]}
                      <span className="text-[11px] text-muted-foreground">({items.length})</span>
                    </button>
                  </Head>
                  {months.map((m) => (
                    <Cell key={m.key} ag={sum(m.out.filter((l) => l.category === c))} testid={`cf-cat-${c}-${m.key}`}
                      onClick={() => onCell({ row: 'category', category: c, month: m.key })} />
                  ))}
                </tr>
                {isOpen && items.map((i) => (
                  <tr key={i.itemKey} data-testid={`cf-item-row-${i.itemKey}`}>
                    <Head level={2}>
                      <span className="inline-flex max-w-[14rem] items-center gap-1 truncate" title={i.label}>
                        <span className="truncate">{i.label}</span>
                        {i.reviewNote && (
                          <span className="shrink-0 rounded border border-amber-300 bg-amber-50 px-1 text-[10px] text-amber-800" title={i.reviewNote}>לבדיקה</span>
                        )}
                      </span>
                    </Head>
                    {months.map((m) => (
                      <Cell key={m.key} ag={sum(m.out.filter((l) => l.itemKey === i.itemKey))} className="text-xs" testid={`cf-item-${i.itemKey}-${m.key}`}
                        onClick={() => onCell({ row: 'item', category: c, itemKey: i.itemKey, month: m.key })} />
                    ))}
                  </tr>
                ))}
              </Fragment>
            )
          })}
          <tr className="bg-rose-50/40">
            <Head className="font-semibold">סה״כ יציאות</Head>
            {months.map((m) => <Cell key={m.key} ag={m.outflow} strong testid={`cf-outflow-${m.key}`} onClick={() => onCell({ row: 'outflow', month: m.key })} />)}
          </tr>
          {saving && (
            <tr data-testid="cf-row-saving">
              <Head level={1}>חיסכון חודשי בתרחיש</Head>
              {months.map((m) => <Cell key={m.key} ag={saving.get(m.key) ?? 0} testid={`cf-saving-${m.key}`} onClick={() => onCell({ row: 'saving', month: m.key })} />)}
            </tr>
          )}

          <tr className="bg-purple-50/50">
            <Head className="font-bold">יתרת סגירה</Head>
            {months.map((m: CfMonth) => (
              <td key={m.key} className="border-b border-border/60 p-0 text-left">
                <button type="button" onClick={() => onCell({ row: 'closing', month: m.key })} data-testid={`cf-closing-${m.key}`}
                  data-negative={m.negative ? '1' : '0'} data-low={m.lowBalance ? '1' : '0'}
                  className={cn('flex w-full items-center justify-end gap-1 px-2 py-2 text-left font-bold tabular-nums whitespace-nowrap hover:bg-purple-100 cursor-pointer',
                    m.negative && 'text-red-600')}
                  title={m.lowBalance ? 'יתרה נמוכה: היתרה בסוף החודש נמוכה מהיציאות של החודש הבא' : undefined}
                  dir="ltr">
                  {m.lowBalance && <AlertTriangle className="size-3.5 shrink-0 text-amber-600" aria-label="יתרה נמוכה" />}
                  {cellMoney(m.closing)}
                </button>
              </td>
            ))}
          </tr>
          {plan && (
            <tr data-testid="cf-row-target-closing">
              <Head className="font-semibold text-green-700">יתרת סגירה עם היעד</Head>
              {months.map((m) => {
                const v = plan.get(m.key)?.closingWithTarget ?? 0
                return <Cell key={m.key} ag={v} strong showZero tone={v >= 0 && 'text-green-700'} testid={`cf-target-closing-${m.key}`} onClick={() => onCell({ row: 'targetClosing', month: m.key })} />
              })}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
