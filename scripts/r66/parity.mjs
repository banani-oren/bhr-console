// Repair 66 parity: the current engine + plan vs commit 542eeee (Repair 65 HEAD) on the SAME real inputs (read-only).
// Repair 66 changes no engine math → everything must be byte-identical (8 toggle combos × horizons 12/13/24; plan × N).
import { C, BASE, loadReal, inputOf } from './engine.mjs'
import { check, summary } from './lib.mjs'
const d = await loadReal()
const J = (x) => JSON.stringify(x)
for (const ov of [true, false]) for (const pl of [true, false]) for (const pr of [true, false]) for (const h of [12, 13, 24]) {
  const inp = inputOf(d, { includeOverdue: ov, includePlanned: pl, includePrivate: pr, horizon: h })
  check(`buildCashflow ov=${ov} pl=${pl} pr=${pr} h=${h}`, J(C.buildCashflow(inp)) === J(BASE.buildCashflow(inp)))
}
for (const N of [1, 3, 6, 12, 24]) {
  const inp = inputOf(d)
  const a = C.requiredRevenuePlan({ ...inp, horizon: C.planHorizon(N) }, { recoverByMonth: C.recoverByMonth(d.today, N) })
  const b = BASE.requiredRevenuePlan({ ...inp, horizon: BASE.planHorizon(N) }, { recoverByMonth: BASE.recoverByMonth(d.today, N) })
  check(`requiredRevenuePlan N=${N}`, J(a) === J(b))
  check(`currentMonthTarget N=${N}`, J(C.currentMonthTarget(inp, a, N)) === J(BASE.currentMonthTarget(inp, b, N)))
}
summary()
