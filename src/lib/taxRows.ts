// Repair 77 (Oren 15/12/2026, after talking to עידית): "תכניס בהוצאות מיסים עם 18% מע"מ מההכנסה בפועל".
// The two COMPUTED tax rows of the "הוצאות קבועות" list (category מסים): מע"מ and מקדמות מס הכנסה. They are rendered
// from the engine's own breakdown (CfResult.taxes = the vat:/advance: lines) — they are NOT cashflow_expenses rows, so
// nothing is counted twice: the expense totals / footer / monthly equivalents stay sums of cashflow_expenses only.
// Pure (no React, no Supabase). `npm run test:tax-rows`.
import { CATEGORIES, addMonths, type CfCategory, type CfExpense, type CfResult, type CfTaxRow } from '@/lib/cashflow'

export type TaxKind = 'vat' | 'advance'
export const TAX_KINDS: TaxKind[] = ['vat', 'advance']

/** "18" / "11.5" from basis points. */
export const pctText = (bp: number) => String(Math.round(bp) / 100)

export const taxRowLabel = (kind: TaxKind, rateBp: number) =>
  kind === 'vat' ? `מע״מ — ${pctText(rateBp)}% מההכנסה בפועל` : `מקדמות מס הכנסה — ${pctText(rateBp)}% מההכנסה בפועל`

export type ComputedTaxRow = {
  kind: TaxKind
  label: string
  rateBp: number
  /** every payment of this kind the engine computed, by payment date (paid ones included) */
  rows: CfTaxRow[]
  /** the payment of the current month (work month = previous month), if any */
  current: CfTaxRow | null
  /** the next payments after the current month (at most `ahead`) */
  upcoming: CfTaxRow[]
}

/** The two computed rows from the engine result. `rateBp` = the current settings (the label follows "שנה אחוזים"). */
export function computedTaxRows(
  result: Pick<CfResult, 'taxes' | 'today'>,
  rates: { vat_rate_bp: number; advance_tax_rate_bp: number },
  ahead = 2,
): ComputedTaxRow[] {
  const ym0 = result.today.slice(0, 7)
  return TAX_KINDS.map((kind) => {
    const rows = result.taxes.filter((r) => r.kind === kind).sort((a, b) => a.payDate.localeCompare(b.payDate))
    const rateBp = kind === 'vat' ? rates.vat_rate_bp : rates.advance_tax_rate_bp
    return {
      kind, rateBp, label: taxRowLabel(kind, rateBp), rows,
      current: rows.find((r) => r.payDate.slice(0, 7) === ym0) ?? null,
      upcoming: rows.filter((r) => r.payDate.slice(0, 7) > ym0).slice(0, ahead),
    }
  })
}

/** The work month whose taxes are paid in `ym` (= ym − 1). */
export const taxWorkMonthOf = (ym: string) => addMonths(ym, -1)

export type ExpenseListItem = { type: 'expense'; expense: CfExpense } | { type: 'tax'; kind: TaxKind }

/**
 * The rows of the expenses table: the (already filtered + sorted) expense rows, with the two computed tax rows inserted
 * ONCE at the top of category מסים — when the filter shows that category (all / taxes) — even when it has no manual row.
 */
export function expenseListWithTaxes(rows: CfExpense[], cat: CfCategory | 'all'): ExpenseListItem[] {
  const out: ExpenseListItem[] = rows.map((expense) => ({ type: 'expense', expense }))
  if (cat !== 'all' && cat !== 'taxes') return out
  const taxIdx = CATEGORIES.indexOf('taxes')
  let at = out.findIndex((i) => i.type === 'expense' && CATEGORIES.indexOf(i.expense.category) >= taxIdx)
  if (at < 0) at = out.length
  out.splice(at, 0, ...TAX_KINDS.map((kind) => ({ type: 'tax' as const, kind })))
  return out
}
