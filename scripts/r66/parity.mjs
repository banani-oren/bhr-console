// Repair 66 parity: the current engine + plan vs commit 542eeee (Repair 65 HEAD) on the SAME real inputs (read-only).
// Without the unbilled-hours input (Repair 66 F) everything must be byte-identical (8 toggle combos × horizons 12/13/24; plan × N).
// With it, the ONLY difference allowed = the added 'hours:' planned lines (+ their VAT / מקדמות and the carried balances).
import { C, BASE, loadReal, inputOf } from './engine.mjs'
import { check, summary } from './lib.mjs'
const d = await loadReal()
const J = (x) => JSON.stringify(x)
for (const ov of [true, false]) for (const pl of [true, false]) for (const pr of [true, false]) for (const h of [12, 13, 24]) {
  const inp = inputOf(d, { includeOverdue: ov, includePlanned: pl, includePrivate: pr, horizon: h, hours: undefined })
  check(`buildCashflow ov=${ov} pl=${pl} pr=${pr} h=${h}`, J(C.buildCashflow(inp)) === J(BASE.buildCashflow(inp)))
}
for (const N of [1, 3, 6, 12, 24]) {
  const inp = inputOf(d, { hours: undefined })
  const a = C.requiredRevenuePlan({ ...inp, horizon: C.planHorizon(N) }, { recoverByMonth: C.recoverByMonth(d.today, N) })
  const b = BASE.requiredRevenuePlan({ ...inp, horizon: BASE.planHorizon(N) }, { recoverByMonth: BASE.recoverByMonth(d.today, N) })
  check(`requiredRevenuePlan N=${N}`, J(a) === J(b))
  check(`currentMonthTarget N=${N}`, J(C.currentMonthTarget(inp, a, N)) === J(BASE.currentMonthTarget(inp, b, N)))
}
// with hours: strip the hours lines → every line list identical to BASE (amounts of VAT / מקדמות / balances may differ)
for (const pl of [true, false]) {
  const inp = inputOf(d, { includePlanned: pl })
  const a = C.buildCashflow(inp), b = BASE.buildCashflow({ ...inp, hours: undefined })
  const strip = (r) => r.months.map((m) => ({ key: m.key, invoiced: m.invoiced, overdue: m.overdue, planned: m.planned.filter((l) => !l.id.startsWith('hours:')) }))
  check(`with hours pl=${pl}: inflow lines = BASE + hours lines only`, J(strip(a)) === J(strip(b)))
  const added = a.months.flatMap((m) => m.planned.filter((l) => l.id.startsWith('hours:')))
  check(`with hours pl=${pl}: ${added.length} hours line(s)`, pl ? added.length === 1 && added[0].amount === 1034152 : added.length === 0)
  check(`with hours pl=${pl}: unplaced + pipeline identical`, J([a.unplaced, a.pipeline]) === J([b.unplaced, b.pipeline]))
}
summary()
