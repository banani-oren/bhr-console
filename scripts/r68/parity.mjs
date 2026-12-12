// Repair 68 parity: the engine + plan of the working tree vs commit 4353299 (Repair 67 HEAD); WITHOUT card data on the SAME real inputs
// (read-only). Without `cards` the Repair 68 engine must be byte-identical;
// 8 toggle combos × horizons 12/13/24 (with and without hours) and requiredRevenuePlan / currentMonthTarget × N.
import { C, BASE, loadReal, inputOf } from './engine.mjs'
import { check, summary } from '../r66/lib.mjs'
const d = await loadReal()
const J = (x) => JSON.stringify(x)
for (const hrs of [true, false]) for (const ov of [true, false]) for (const pl of [true, false]) for (const pr of [true, false]) for (const h of [12, 13, 24]) {
  const inp = inputOf(d, { noCards: true, includeOverdue: ov, includePlanned: pl, includePrivate: pr, horizon: h, ...(hrs ? {} : { hours: undefined }) })
  check(`buildCashflow hours=${hrs} ov=${ov} pl=${pl} pr=${pr} h=${h}`, J(C.buildCashflow(inp)) === J(BASE.buildCashflow(inp)))
}
for (const N of [1, 3, 6, 12, 24]) {
  const inp = inputOf(d, { noCards: true })
  const a = C.requiredRevenuePlan({ ...inp, horizon: C.planHorizon(N) }, { recoverByMonth: C.recoverByMonth(d.today, N) })
  const b = BASE.requiredRevenuePlan({ ...inp, horizon: BASE.planHorizon(N) }, { recoverByMonth: BASE.recoverByMonth(d.today, N) })
  check(`requiredRevenuePlan N=${N}`, J(a) === J(b))
  check(`currentMonthTarget N=${N}`, J(C.currentMonthTarget(inp, a, N)) === J(BASE.currentMonthTarget(inp, b, N)))
}
// WITH the card data: only the timing of card-paid outflows changes — every inflow and the opening are identical
{
  const a = C.buildCashflow(inputOf(d)), b = BASE.buildCashflow(inputOf(d, { noCards: true }))
  check('with cards: every month\'s inflow lines identical', J(a.months.map((m) => [m.invoiced, m.overdue, m.planned])) === J(b.months.map((m) => [m.invoiced, m.overdue, m.planned])))
  check('with cards: opening of month 1, balance, carried, unplaced, pipeline identical', J([a.months[0].opening, a.balance, a.carried, a.unplaced, a.pipeline]) === J([b.months[0].opening, b.balance, b.carried, b.unplaced, b.pipeline]))
  check('with cards: non-card outflow lines identical', J(a.months.map((m) => m.out.filter((l) => !l.card && l.category !== 'cards' && l.kind === 'expense'))) === J(b.months.map((m) => m.out.filter((l) => l.kind === 'expense' && !d.expenses.find((e) => e.id === l.itemKey && e.payment_method === 'card')))))
}
summary()
