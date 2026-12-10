// Repair 63 — "איפה אפשר לחסוך": a collapsible, read-only, rule-based card (no AI). Every line shows its monthly and
// annual amount (or the total, for money owed to you) and "הוסף לתרחיש" when it is about an expense. The lines are
// computed by savingsInsights() (cashflowPlan.ts); this component only displays them.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronDown, ChevronLeft, Lightbulb, Plus } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import type { InsightGroup, InsightLine } from '@/lib/cashflowPlan'

const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const money = (ag: number) => ILS0.format(Math.round(ag / 100))

export default function CashflowInsights({ groups, inScenario, onAdd, onOpen, busy, error }: {
  groups: InsightGroup[]
  /** expense ids already in the scenario */
  inScenario: Set<string>
  onAdd: (line: InsightLine) => void
  /** collections lines: open their drill ('unplaced' / 'overdue') */
  onOpen: (what: 'unplaced' | 'overdue') => void
  busy: string | null
  error: string | null
}) {
  const [open, setOpen] = useState(false)
  const count = groups.reduce((s, g) => s + g.lines.length, 0)
  return (
    <Card data-testid="cf-insights">
      <CardContent className="py-3">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="cf-insights-toggle"
          className="flex w-full items-center gap-2 text-right font-semibold cursor-pointer">
          {open ? <ChevronDown className="size-4" /> : <ChevronLeft className="size-4" />}
          <Lightbulb className="size-4 text-muted-foreground" /> איפה אפשר לחסוך
          <span className="text-xs font-normal text-muted-foreground">({count})</span>
        </button>
        {open && (
          <div className="mt-3 space-y-4" data-testid="cf-insights-body">
            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
            {groups.length === 0 && <p className="text-sm text-muted-foreground" data-testid="cf-insights-empty">אין כרגע הצעות לחיסכון</p>}
            {groups.map((g) => (
              <section key={g.key} data-testid={`cf-insight-${g.key}`}>
                <h3 className="text-sm font-semibold">{g.title}</h3>
                {g.note && <p className="text-xs text-muted-foreground">{g.note}</p>}
                <ul className="mt-1 divide-y rounded-md border">
                  {g.lines.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-sm" data-testid="cf-insight-line" data-id={l.id}>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium" title={l.text}>{l.text}</p>
                        {l.detail && <p className="truncate text-xs text-muted-foreground" title={l.detail}>{l.detail}</p>}
                      </div>
                      {l.monthly != null && (
                        l.amountKind === 'total' ? (
                          <span className="tabular-nums" dir="ltr">{money(l.monthly)}</span>
                        ) : (
                          <span className="text-xs text-muted-foreground whitespace-nowrap">
                            <span dir="ltr" className="font-semibold tabular-nums text-foreground">{money(l.monthly)}</span> לחודש ·{' '}
                            <span dir="ltr" className="tabular-nums">{money(l.monthly * 12)}</span> לשנה
                          </span>
                        )
                      )}
                      {l.expenseId ? (
                        inScenario.has(l.expenseId) ? (
                          <span className="inline-flex items-center gap-1 text-xs text-green-700" data-testid="cf-insight-in-scenario"><Check className="size-3.5" /> בתרחיש</span>
                        ) : (
                          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy === l.id} onClick={() => onAdd(l)} data-testid="cf-insight-add">
                            <Plus className="size-3.5" /> הוסף לתרחיש
                          </Button>
                        )
                      ) : l.id === 'col:unsent' ? (
                        <Link to="/billing-reports?unsent=1" className="text-xs text-primary underline" data-testid="cf-insight-link">לדוחות חיוב</Link>
                      ) : l.id === 'col:unplaced' || l.id === 'col:overdue' ? (
                        <button type="button" className="text-xs text-primary underline cursor-pointer" onClick={() => onOpen(l.id === 'col:unplaced' ? 'unplaced' : 'overdue')} data-testid="cf-insight-link">לפירוט</button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            <p className="text-xs text-muted-foreground">"הוסף לתרחיש" משהה את ההוצאה מהחודש הבא (במקדמות: מוריד אותן ל-11% מההכנסות) בתרחיש בלבד — ההוצאה עצמה לא משתנה עד "החל את התרחיש על ההוצאות".</p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
