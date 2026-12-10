// Repair 64 — engine parity on REAL data (read-only): the Repair 62/63 engine + plan of commit 49d1466 (BASE) vs the
// working tree (C). Every buildCashflow / requiredRevenuePlan output must be byte-identical. Also writes a snapshot so
// the live numbers before and after the phase can be compared.
import { writeFileSync } from 'node:fs'
import { C, BASE, loadReal, inputOf } from './engine.mjs'
import { check, summary } from './lib.mjs'

const d = await loadReal()
const ym0 = d.today.slice(0, 7)
const combos = []
for (const includePrivate of [true, false]) for (const includeOverdue of [true, false]) for (const includePlanned of [true, false]) combos.push({ includePrivate, includeOverdue, includePlanned })
const snap = {}
for (const o of combos) {
  const inp = inputOf(d, o)
  const k = JSON.stringify(o)
  for (const horizon of [12, 13, 24]) {
    const a = JSON.stringify(BASE.buildCashflow({ ...inp, horizon })), b = JSON.stringify(C.buildCashflow({ ...inp, horizon }))
    check(`buildCashflow ${k} h=${horizon}`, a === b)
    snap[`cf ${k} ${horizon}`] = a.length
  }
  for (const n of [1, 3, 6, 12, 24]) {
    const recoverByMonth = C.addMonths(ym0, n - 1)
    const a = JSON.stringify(BASE.requiredRevenuePlan({ ...inp, horizon: 13 }, { recoverByMonth }))
    const b = JSON.stringify(C.requiredRevenuePlan({ ...inp, horizon: 13 }, { recoverByMonth }))
    check(`requiredRevenuePlan ${k} N=${n}`, a === b)
  }
}
// the Repair 63 helpers too
check('historicalAverages', JSON.stringify(BASE.historicalAverages(d.events, d.today)) === JSON.stringify(C.historicalAverages(d.events, d.today)))
check('placementAverage', JSON.stringify(BASE.placementAverage(d.deals, d.serviceName, d.today)) === JSON.stringify(C.placementAverage(d.deals, d.serviceName, d.today)))
check('breakEvenRevenue', JSON.stringify(BASE.breakEvenRevenue(d.expenses, d.settings, true)) === JSON.stringify(C.breakEvenRevenue(d.expenses, d.settings, true)))
const base = C.buildCashflow(inputOf(d))
writeFileSync(`scripts/r64/out/parity-${process.argv[2] ?? 'run'}.json`, JSON.stringify({ today: d.today, opening: base.months[0].opening, closings: base.months.map((m) => m.closing) }, null, 1))
summary()
