// Repair 65 Part B.3 — engine parity on REAL data (read-only) vs commit d159f68 (Repair 64): every number not involving the
// open-recruitment remainders is identical; "ללא מועד" before = "ללא מועד" after + "בתהליך גיוס".
import { C, BASE, loadReal, inputOf } from './engine.mjs'
import { check, summary } from './lib.mjs'
const d = await loadReal()
const strip = (r) => { const { unplaced, pipeline, ...rest } = r; return JSON.stringify(rest) }
for (const ov of [true, false]) for (const pl of [true, false]) for (const pr of [true, false]) for (const H of [12, 13, 24]) {
  const inp = { ...inputOf(d, { includeOverdue: ov, includePlanned: pl, includePrivate: pr }), horizon: H }
  const a = C.buildCashflow(inp), b = BASE.buildCashflow(inp)
  const tag = `overdue=${ov} planned=${pl} private=${pr} H=${H}`
  check(`buildCashflow identical except ללא מועד/pipeline (${tag})`, strip(a) === strip(b))
  const after = [...a.unplaced.map((l) => l.id), ...a.pipeline.map((l) => l.id.replace('pipe:', 'rem:'))].sort()
  check(`ללא מועד before = after + pipeline (${tag})`, JSON.stringify(after) === JSON.stringify(b.unplaced.map((l) => l.id).sort()))
}
for (const N of [1, 3, 6, 12, 24]) {
  const inp = { ...inputOf(d), horizon: C.planHorizon(N) }
  const pa = C.requiredRevenuePlan(inp, { recoverByMonth: C.recoverByMonth(d.today, N) }), pb = BASE.requiredRevenuePlan(inp, { recoverByMonth: BASE.recoverByMonth(d.today, N) })
  check(`requiredRevenuePlan months identical N=${N}`, JSON.stringify(pa.months) === JSON.stringify(pb.months))
  const ta = C.currentMonthTarget(inputOf(d), pa, N), tb = BASE.currentMonthTarget(inputOf(d), pb, N)
  check(`currentMonthTarget identical N=${N}`, JSON.stringify(ta) === JSON.stringify(tb))
}
const ok = C.buildCashflow(inputOf(d))
check('contguard is in "בתהליך גיוס"', ok.pipeline.some((l) => l.label === 'contguard'))
summary()
