// Repair 80 — עידית's payslips in the cash flow (pure, agorot; `npm run test:payroll`).
// A salary row of "הוצאות קבועות" ("משכורת נועה", category payroll) belongs to the employee whose name holds the row's
// name ("נועה" ⊂ "נועה פולק"). For every current payslip of that employee (work month W) the engine pays its NET on the
// salary day of W+1 instead of the row's fixed amount; the employee's last payslip (final) ends the row; the payslip's
// bonus is inside the net. Oren's own row ("משכורת אורן") never matches — he has no payslip (self-employed).
import { addMonths, type CfExpense, type CfPayslip } from './cashflow'

export type SlipIn = { employee_key: string; display_name: string; employee_name: string; work_month: string; net: number; final_payslip: boolean; is_current: boolean; status: string }

const words = (s: string) => s.replace(/["'׳״`]/g, '').split(/\s+/).filter((w) => w.length >= 2)
/** "משכורת נועה" → "נועה"; anything else (פנסיה נועה, ביטוח …) → null */
export const salaryRowName = (e: Pick<CfExpense, 'name' | 'category'>) => {
  if (e.category !== 'payroll') return null
  const m = /^\s*(משכורת|שכר)\s+(.+?)\s*$/.exec(e.name)
  return m ? m[2] : null
}
/** the employee of a salary row: every word of the row's name is a word of the employee's name (console or printed) */
export function rowEmployee(rowName: string, slips: SlipIn[]): string | null {
  const rw = words(rowName)
  if (!rw.length) return null
  const keys = [...new Set(slips.filter((s) => { const w = new Set([...words(s.display_name), ...words(s.employee_name)]); return rw.every((x) => w.has(x)) }).map((s) => s.employee_key))]
  return keys.length === 1 ? keys[0] : null
}

/** the engine's payslip overrides for every salary row */
export function salaryPayslips(expenses: Pick<CfExpense, 'id' | 'name' | 'category'>[], slips: SlipIn[]): CfPayslip[] {
  const cur = slips.filter((s) => s.is_current && s.status === 'ok')
  const out: CfPayslip[] = []
  for (const e of expenses) {
    const n = salaryRowName(e)
    const key = n ? rowEmployee(n, cur) : null
    if (!key) continue
    for (const s of cur.filter((x) => x.employee_key === key)) {
      const wm = s.work_month.slice(0, 7)
      out.push({ expenseId: e.id, payYm: addMonths(wm, 1), workMonth: s.work_month.slice(0, 10), net: s.net, final: s.final_payslip, bonusEmployee: s.display_name })
    }
  }
  return out
}

/** "תלוש אחרון: ₪X נטו (MM/YYYY)" of a salary row — the newest current payslip of its employee */
export function lastPayslipOf(e: Pick<CfExpense, 'name' | 'category'>, slips: SlipIn[]): { net: number; workMonth: string; final: boolean } | null {
  const cur = slips.filter((s) => s.is_current && s.status === 'ok')
  const n = salaryRowName(e)
  const key = n ? rowEmployee(n, cur) : null
  if (!key) return null
  const last = cur.filter((s) => s.employee_key === key).sort((a, b) => b.work_month.localeCompare(a.work_month))[0]
  return last ? { net: last.net, workMonth: last.work_month.slice(0, 10), final: last.final_payslip } : null
}
