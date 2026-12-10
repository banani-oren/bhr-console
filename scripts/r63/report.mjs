// READ-ONLY: the Repair 63 numbers on the real data (Part D.4) + real-data parity with the Repair 62 engine.
import { C, R62, loadReal, inputOf } from './engine.mjs'
const d = await loadReal()
const ILS = (ag) => new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }).format(Math.round(ag / 100))
const base = inputOf(d)
let par = 0
for (const o of [{}, { includePrivate: false }, { includeOverdue: false }, { includePlanned: false }]) {
  const a = JSON.stringify(C.buildCashflow({ ...base, ...o })), b = JSON.stringify(R62.buildCashflow({ ...base, ...o }))
  console.log('parity', JSON.stringify(o), a === b ? 'IDENTICAL' : 'DIFFERENT'); if (a === b) par++
}
const r = C.buildCashflow(base)
console.log('today', d.today, 'opening', ILS(r.months[0].opening), 'closings', r.months.map((m) => `${m.key}:${ILS(m.closing)}`).join(' '))
const be = C.breakEvenRevenue(d.expenses, d.settings, true)
const beBiz = C.breakEvenRevenue(d.expenses, d.settings, false)
console.log('break-even (כולל פרטי)', ILS(be.revenue), 'fixed', ILS(be.fixed), 'inputVat', ILS(be.inputVat), 'fixed/0.89', ILS(Math.round(be.fixed / 0.89)))
console.log('break-even (ללא פרטי)', ILS(beBiz.revenue), 'fixed', ILS(beBiz.fixed))
const h = C.historicalAverages(d.events, d.today)
console.log('avg6', ILS(h.avg6), 'avg12', ILS(h.avg12), h.months.map((m) => `${m.key}:${ILS(m.net)}`).join(' '))
const pa = C.placementAverage(d.deals, d.serviceName, d.today)
console.log('placement avg', ILS(pa.avg), 'count', pa.count, pa.from, '→', pa.to)
const H = C.horizonToQuarter(d.today)
for (const k of [3, 6, 12]) {
  const p = C.requiredRevenuePlan({ ...base, horizon: H }, { recoverByMonth: C.addMonths(d.today.slice(0, 7), k) })
  console.log(`target +${k} (${p.recoverBy}): W=${ILS(p.avgRequiredToTarget)}/month · forecast avg ${ILS(p.avgForecastToTarget)} · gap vs avg6 ${ILS(p.avgRequiredToTarget - h.avg6)} · runs ${p.runs}`)
  console.log('   extra', p.months.map((m) => `${m.key}:${ILS(m.extraNet)}`).join(' '))
  console.log('   closing w/ target', p.months.map((m) => `${m.key}:${ILS(m.closingWithTarget)}`).join(' '))
}
for (const q of C.nextQuarters(d.today)) {
  const p = C.requiredRevenuePlan({ ...base, horizon: H }, { recoverByMonth: C.quarterEnd(q) })
  const X = p.avgRequiredToTarget * 3
  console.log(`hero ${C.quarterLabel(q)}: X=${ILS(X)}/quarter · N=${pa.avg ? Math.ceil(X / pa.avg) : '—'} placements · gap ${ILS(X - 3 * h.avg6)}/quarter`)
}
const ins = C.savingsInsights({ expenses: d.expenses, result: r, events: d.events, settings: d.settings, includePrivate: true, today: d.today, hist: h })
for (const g of ins) { console.log(`[${g.title}]${g.note ? ' — ' + g.note : ''}`); for (const l of g.lines) console.log(`   ${l.text} · ${l.monthly == null ? '' : ILS(l.monthly)}${l.amountKind === 'total' ? '' : ' לחודש · ' + ILS((l.monthly ?? 0) * 12) + ' לשנה'}${l.detail ? ' · ' + l.detail : ''}`) }
console.log('scenario items', d.scenario.length, '· parity', par, '/ 4')
