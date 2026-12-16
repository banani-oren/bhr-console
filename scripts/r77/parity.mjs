// Repair 77 parity on REAL data (read-only):
//  (1) code: the current engine == the Repair 76 engine (10653b5) on today's data, except the new info-only `taxes` key;
//  (2) data: today's data with the 3 changed rows put back to their before-values (scripts/r77/out/apply-data.json)
//      == the before result → the ONLY differences come from the deactivated / updated / added rows.
import { readFileSync } from 'node:fs'
import { C, BASE, loadReal, planBasis } from './engine.mjs'
import { check, summary } from '../r76/lib.mjs'
const d = await loadReal()
const strip = (r) => { const { taxes: _t, ...rest } = r; return JSON.stringify(rest) }
for (const [k, o] of Object.entries({ default: {}, noPrivate: { includePrivate: false }, noOverdue: { includeOverdue: false }, noPlanned: { includePlanned: false }, noCards: { cards: undefined } })) {
  const inp = { ...planBasis(C, d).input, ...o }
  check(`code parity vs 10653b5 (${k}, 12 months)`, strip(C.buildCashflow(inp)) === JSON.stringify(BASE.buildCashflow(inp)))
  check(`code parity vs 10653b5 (${k}, plan horizon)`, strip(C.buildCashflow({ ...inp, horizon: planBasis(C, d).H })) === JSON.stringify(BASE.buildCashflow({ ...inp, horizon: planBasis(C, d).H })))
}
const pc = planBasis(C, d), pb = planBasis(BASE, d)
check('code parity: month target identical', JSON.stringify(pc.target) === JSON.stringify(pb.target))
check('code parity: plan identical (minus the info-only taxes key)', JSON.stringify(pc.plan, (k, v) => (k === 'taxes' ? undefined : v)) === JSON.stringify(pb.plan))
// (2) data
const { before } = JSON.parse(readFileSync('scripts/r77/out/apply-data.json', 'utf8'))
const beforeById = new Map(before.map((e) => [e.id, e]))
const reverted = d.expenses.filter((e) => beforeById.has(e.id) || e.category !== 'taxes' || before.some((b) => b.id === e.id))
  .filter((e) => !(e.category === 'taxes' && !beforeById.has(e.id))) // the added row removed
  .map((e) => (beforeById.has(e.id) ? { ...e, ...beforeById.get(e.id) } : e))
const changed = d.expenses.filter((e) => JSON.stringify(e) !== JSON.stringify(reverted.find((r) => r.id === e.id)))
check('data: exactly 3 rows differ from before (2 updated + 1 added)', changed.length === 3, changed.map((e) => e.name).join(' · '))
const a = planBasis(C, d, reverted), rb = JSON.parse(readFileSync('scripts/r77/out/report-before.json', 'utf8'))
const sh = (ag) => Math.round(ag) / 100
const taxesOf = (base, ym) => sh(base.months.find((m) => m.key === ym).out.filter((l) => l.category === 'taxes').reduce((s, l) => s + l.amount, 0))
check('data parity: reverting the 3 rows reproduces the before month target', sh(a.target.targetCashIn) === rb.monthTarget, `${sh(a.target.targetCashIn)} vs ${rb.monthTarget}`)
check('data parity: … ייצא עוד החודש', sh(a.base.months[0].outflow) === rb.outRestOfMonth)
check('data parity: … צפי לסוף החודש', sh(a.base.months[0].closing) === rb.endOfMonth, `${sh(a.base.months[0].closing)} vs ${rb.endOfMonth}`)
for (const t of rb.taxesJanMar2027) check(`data parity: … taxes ${t.month}`, taxesOf(a.base, t.month) === t.taxesTotal, `${taxesOf(a.base, t.month)} vs ${t.taxesTotal}`)
// and the after result differs from the reverted one ONLY in lines of the 3 rows
const ids = new Set(changed.map((e) => e.id))
const lines = (base) => base.months.flatMap((m) => m.out.map((l) => ({ m: m.key, ...l })))
const own = (l) => ids.has(l.itemKey)
const other = (base) => JSON.stringify(lines(base).filter((l) => !own(l)))
const now = planBasis(C, d)
check('after vs reverted: every outflow line not of the 3 rows is identical', other(now.base) === other(a.base))
check('after vs reverted: inflows identical', JSON.stringify(now.base.months.map((m) => m.inflow)) === JSON.stringify(a.base.months.map((m) => m.inflow)))
check('after vs reverted: computed taxes identical', JSON.stringify(now.base.taxes) === JSON.stringify(a.base.taxes))
summary()
