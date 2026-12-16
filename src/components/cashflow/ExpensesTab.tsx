// Repair 62 — tab "הוצאות קבועות": the editable list of cashflow_expenses (add · edit · duplicate · deactivate ·
// delete only when never used), category filter, the amber "לבדיקה" badge with the note as its tooltip, the monthly
// equivalent of every row and the per-category monthly totals.
// Repair 63: column "תרחיש" (the what-if draft of each row) + the scenario bar (saving, החל / נקה).
// Repair 77: the two computed tax rows (מע"מ · מקדמות, read-only, from the engine) at the top of category מסים — never in
// the totals / footer (they are not cashflow_expenses rows).
import { useMemo, useState } from 'react'
import { Copy, Pencil, Plus, Trash2, Power } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  CATEGORIES, CATEGORY_LABEL, FREQUENCY_LABEL, expenseUsed, fmtAg, monthlyEquivalent, type CfCategory, type CfExpense, type CfResult,
} from '@/lib/cashflow'
import { cfErrorText, deleteExpense, setExpenseActive, type CfSettingsRow } from '@/lib/cashflowData'
import { CashflowSettingsPopover, ExpenseDialog, type ExpenseDialogMode } from '@/components/cashflow/CashflowDialogs'
import { ComputedTaxTableRows } from '@/components/cashflow/ComputedTaxRows'
import { computedTaxRows, expenseListWithTaxes } from '@/lib/taxRows'
import { ScenarioBar, ScenarioDialog } from '@/components/cashflow/ScenarioControls'
import { scenarioText, type CfScenarioItem } from '@/lib/cashflowPlan'
import { cn } from '@/lib/utils'
import { lastPayslipOf, type SlipIn } from '@/lib/payroll'

const ym = (iso: string | null) => (iso ? `${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—')

export default function ExpensesTab({ expenses, today, onChanged, scenario, onScenarioChanged, taxResult, taxLoading = false, settings, onSettingsSaved, payslips = [] }: {
  expenses: CfExpense[]
  /** Repair 80: עידית's payslips — "תלוש אחרון: ₪X נטו (MM/YYYY)" next to each salary row */
  payslips?: SlipIn[]
  today: string
  onChanged: () => void
  /** Repair 63: the scenario draft rows */
  scenario: CfScenarioItem[]
  onScenarioChanged: () => void
  /** Repair 77: the engine result the computed tax rows read (CfResult.taxes); null while loading */
  taxResult?: Pick<CfResult, 'taxes' | 'today'> | null
  taxLoading?: boolean
  /** Repair 77: the settings row ("שנה אחוזים" + the rates in the labels) */
  settings?: CfSettingsRow | null
  onSettingsSaved?: () => void
}) {
  const [scnFor, setScnFor] = useState<CfExpense | null>(null)
  const scnById = useMemo(() => new Map(scenario.map((i) => [i.expense_id, i])), [scenario])
  const [cat, setCat] = useState<CfCategory | 'all'>('all')
  const [showInactive, setShowInactive] = useState(false)
  const [mode, setMode] = useState<ExpenseDialogMode | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const rows = useMemo(() => expenses
    .filter((e) => (cat === 'all' || e.category === cat) && (showInactive || e.active))
    .sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) || Number(b.amount_agorot) - Number(a.amount_agorot)),
  [expenses, cat, showInactive])

  const totals = useMemo(() => CATEGORIES.map((c) => ({
    c, monthly: expenses.filter((e) => e.active && e.category === c).reduce((s, e) => s + monthlyEquivalent(e), 0),
    n: expenses.filter((e) => e.active && e.category === c).length,
  })), [expenses])
  const taxRows = useMemo(() => (taxResult && settings ? computedTaxRows(taxResult, settings) : null), [taxResult, settings])
  const listItems = useMemo(() => expenseListWithTaxes(rows, cat), [rows, cat])
  const grand = totals.reduce((s, t) => s + t.monthly, 0)
  const grandBiz = totals.filter((t) => t.c !== 'private').reduce((s, t) => s + t.monthly, 0)
  const reviewCount = expenses.filter((e) => e.active && e.review_note).length

  const run = async (id: string, fn: () => Promise<void>) => {
    setBusy(id); setErr(null)
    try { await fn(); onChanged() } catch (e) { setErr(cfErrorText(e)) } finally { setBusy(null); setConfirmDelete(null) }
  }

  return (
    <div className="space-y-4" data-testid="expenses-tab">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8" data-testid="expense-category-totals">
        {totals.map((t) => (
          <button key={t.c} type="button" onClick={() => setCat(cat === t.c ? 'all' : t.c)} data-testid={`ex-total-${t.c}`}
            className={cn('rounded-lg border p-2 text-right transition-colors hover:bg-muted cursor-pointer', cat === t.c && 'border-purple-400 bg-purple-50')}>
            <p className="text-xs text-muted-foreground">{CATEGORY_LABEL[t.c]} · {t.n}</p>
            <p className="font-semibold tabular-nums" dir="ltr" style={{ textAlign: 'right' }}>{fmtAg(t.monthly)}</p>
            <p className="text-[10px] text-muted-foreground">לחודש</p>
          </button>
        ))}
        <div className="rounded-lg border bg-muted/40 p-2 text-right" data-testid="ex-total-all">
          <p className="text-xs text-muted-foreground">סה״כ לחודש</p>
          <p className="font-bold tabular-nums" dir="ltr" style={{ textAlign: 'right' }}>{fmtAg(grand)}</p>
          <p className="text-[10px] text-muted-foreground">מתוכם עסקי {fmtAg(grandBiz)}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">קטגוריה:</span>
        {(['all', ...CATEGORIES] as const).map((c) => (
          <button key={c} type="button" onClick={() => setCat(c)} data-testid={`ex-filter-${c}`}
            className={cn('rounded-full border px-2.5 py-0.5 text-xs cursor-pointer', cat === c ? 'border-purple-500 bg-purple-600 text-white' : 'hover:bg-muted')}>
            {c === 'all' ? 'הכל' : CATEGORY_LABEL[c]}
          </button>
        ))}
        <label className="mr-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} data-testid="ex-show-inactive" /> הצג לא פעילות
        </label>
        {reviewCount > 0 && <span className="rounded border border-amber-300 bg-amber-50 px-1.5 text-xs text-amber-800">{reviewCount} לבדיקה</span>}
        <Button size="sm" className="mr-auto" onClick={() => setMode({ kind: 'new' })} data-testid="ex-add"><Plus className="size-4" /> הוצאה חדשה</Button>
      </div>
      {err && <p className="text-sm text-destructive" role="alert" data-testid="ex-row-error">{err}</p>}
      <ScenarioBar items={scenario} expenses={expenses} onChanged={() => { onScenarioChanged(); onChanged() }} />

      <div className="overflow-x-auto rounded-md border">
        <Table className="text-sm" data-testid="expenses-table">
          <TableHeader>
            <TableRow>
              <TableHead className="text-right">שם</TableHead>
              <TableHead className="text-right">קטגוריה</TableHead>
              <TableHead className="text-left">סכום</TableHead>
              <TableHead className="text-right">תדירות</TableHead>
              <TableHead className="text-right">יום</TableHead>
              <TableHead className="text-right">מע״מ</TableHead>
              <TableHead className="text-right">מחודש</TableHead>
              <TableHead className="text-right">עד חודש</TableHead>
              <TableHead className="text-left">שווה ערך חודשי</TableHead>
              <TableHead className="text-right">תרחיש</TableHead>
              <TableHead className="text-right">פעולות</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow><TableCell colSpan={11} className="py-8 text-center text-muted-foreground" data-testid="ex-empty">
                {expenses.length === 0 ? 'עדיין אין הוצאות — הוסף את הראשונה' : 'אין הוצאות בסינון הזה'}
              </TableCell></TableRow>
            )}
            {listItems.map((item) => {
              if (item.type === 'tax') {
                return (
                  <ComputedTaxTableRows key={`tax:${item.kind}`} row={taxRows?.find((r) => r.kind === item.kind) ?? null} today={today}
                    loading={taxLoading || !settings}
                    settingsLink={settings ? <CashflowSettingsPopover settings={settings} onSaved={() => onSettingsSaved?.()} link={{ label: 'שנה אחוזים', testid: `ex-tax-rates-${item.kind}` }} /> : null} />
                )
              }
              const e = item.expense
              const used = expenseUsed(e, today)
              return (
                <TableRow key={e.id} className={cn(!e.active && 'opacity-50')} data-testid="ex-row" data-name={e.name}>
                  <TableCell className="max-w-[16rem]">
                    <span className="inline-flex max-w-full items-center gap-1">
                      <span className="truncate font-medium" title={e.name}>{e.name}</span>
                      {e.review_note && (
                        <span className="shrink-0 cursor-help rounded border border-amber-300 bg-amber-50 px-1 text-[10px] text-amber-800" title={e.review_note} data-testid="ex-review-badge">לבדיקה</span>
                      )}
                      {!e.active && <span className="shrink-0 rounded bg-muted px-1 text-[10px]">לא פעילה</span>}
                    </span>
                    {(() => {
                      const last = lastPayslipOf(e, payslips)
                      if (!last) return null
                      const stale = last.net !== Number(e.amount_agorot)
                      return (
                        <span className={cn('block text-[11px]', stale ? 'text-amber-800' : 'text-muted-foreground')} data-testid="ex-last-payslip"
                          title={stale ? 'הסכום הקבוע שונה מהנטו בתלוש האחרון — בחודשים עם תלוש התזרים משתמש בתלוש' : undefined}>
                          תלוש אחרון: {fmtAg(last.net)} נטו ({ym(last.workMonth)}){last.final ? ' · תלוש סופי' : ''}
                        </span>
                      )
                    })()}
                  </TableCell>
                  <TableCell className="text-xs">{CATEGORY_LABEL[e.category]}</TableCell>
                  <TableCell className="text-left tabular-nums whitespace-nowrap" dir="ltr">{fmtAg(Number(e.amount_agorot))}</TableCell>
                  <TableCell className="text-xs whitespace-nowrap">{FREQUENCY_LABEL[e.frequency]}{e.frequency === 'installments' ? ` ×${e.installments_count}` : ''}</TableCell>
                  <TableCell className="tabular-nums">{e.day_of_month}</TableCell>
                  <TableCell className="text-xs">{e.includes_vat ? 'כולל' : '—'}</TableCell>
                  <TableCell className="tabular-nums text-xs" dir="ltr" style={{ textAlign: 'right' }}>{ym(e.start_month)}</TableCell>
                  <TableCell className="tabular-nums text-xs" dir="ltr" style={{ textAlign: 'right' }}>{ym(e.end_month)}</TableCell>
                  <TableCell className="text-left tabular-nums whitespace-nowrap" dir="ltr">{e.frequency === 'one_time' ? '—' : fmtAg(monthlyEquivalent(e))}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <button type="button" onClick={() => setScnFor(e)} data-testid="ex-scenario" data-state={scnById.get(e.id)?.action ?? 'none'}
                      className={cn('rounded border px-1.5 py-0.5 text-xs cursor-pointer hover:bg-muted', scnById.has(e.id) ? 'border-green-400 bg-green-50 text-green-800' : 'text-muted-foreground')}>
                      {scenarioText(scnById.get(e.id))}
                    </button>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {confirmDelete === e.id ? (
                      <span className="inline-flex items-center gap-1 text-xs">
                        מחק?
                        <Button size="sm" variant="destructive" className="h-6 px-2 text-xs" disabled={busy === e.id} onClick={() => void run(e.id, () => deleteExpense(e.id))} data-testid="ex-delete-yes">כן</Button>
                        <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => setConfirmDelete(null)}>ביטול</Button>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5">
                        <Button size="icon" variant="ghost" className="size-7" title="עריכה" aria-label="עריכה" onClick={() => setMode({ kind: 'edit', expense: e })} data-testid="ex-edit"><Pencil className="size-3.5" /></Button>
                        <Button size="icon" variant="ghost" className="size-7" title="שכפול" aria-label="שכפול" onClick={() => setMode({ kind: 'duplicate', expense: e })} data-testid="ex-duplicate"><Copy className="size-3.5" /></Button>
                        <Button size="icon" variant="ghost" className="size-7" title={e.active ? 'השבת' : 'הפעל'} aria-label={e.active ? 'השבת' : 'הפעל'} disabled={busy === e.id}
                          onClick={() => void run(e.id, () => setExpenseActive(e.id, !e.active))} data-testid="ex-toggle-active"><Power className={cn('size-3.5', e.active ? 'text-emerald-600' : 'text-muted-foreground')} /></Button>
                        <Button size="icon" variant="ghost" className="size-7" disabled={used}
                          title={used ? 'ההוצאה כבר חויבה — אפשר רק להשבית' : 'מחיקה'} aria-label="מחיקה"
                          onClick={() => setConfirmDelete(e.id)} data-testid="ex-delete"><Trash2 className="size-3.5" /></Button>
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
          {rows.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={8} className="font-semibold">סה״כ ({rows.filter((r) => r.active).length} פעילות בתצוגה)</TableCell>
                <TableCell className="text-left font-semibold tabular-nums" dir="ltr" data-testid="ex-footer-monthly">{fmtAg(rows.filter((r) => r.active).reduce((s, r) => s + monthlyEquivalent(r), 0))}</TableCell>
                <TableCell />
                <TableCell />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>

      <ExpenseDialog mode={mode} onClose={() => setMode(null)} todayYm={today.slice(0, 7)} onSaved={onChanged} />
      <ScenarioDialog expense={scnFor} item={scnFor ? scnById.get(scnFor.id) : undefined} todayYm={today.slice(0, 7)} onClose={() => setScnFor(null)} onSaved={onScenarioChanged} />
    </div>
  )
}
