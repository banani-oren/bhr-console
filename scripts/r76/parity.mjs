// Repair 76 parity on REAL data (read-only): the current engine + plan + תמונת מצב vs commit 71d4057 (Repair 75 HEAD).
// After Step 3 no "על העץ" event exists in the real data, so every number must be byte-identical (8 toggle combos ×
// horizons 12/13/24, plan × N, the dashboard picture + dueIncVat + targetBar).
import { C, BASE, loadReal, inputOf, dashboard } from './engine.mjs'
import { check, summary } from '../r74/lib.mjs'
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
const pa = C.buildPicture(d.pic), pb = BASE.buildPicture(d.pic)
for (const k of ['row1', 'row2', 'row3', 'row4', 'row5', 'row6', 'row7']) check(`buildPicture ${k}`, J(pa[k]) === J(pb[k]))
const da = dashboard(C, d), db = dashboard(BASE, d)
check('dashboard target bar (נכנס / בפירעון / באיחור / חסר / יעד)', J(da.target) === J(db.target), J(da.target))
check('בתהליך גיוס lines', J(da.pipeline) === J(db.pipeline), da.pipelineTotal)
summary()
