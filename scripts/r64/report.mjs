// Repair 64 — today's numbers of the plan (read-only): the dashboard target at the persisted N and at N = 3/6/12/24.
import { C, loadReal, inputOf } from './engine.mjs'
const d = await loadReal()
const inp = inputOf(d)
const f = (ag) => new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }).format(Math.round(ag / 100))
console.log('today', d.today, 'persisted N', d.settings.recover_months)
for (const n of [3, 6, 9, 12, 24]) {
  const plan = C.requiredRevenuePlan({ ...inp, horizon: C.planHorizon(n) }, { recoverByMonth: C.recoverByMonth(d.today, n) })
  const t = C.currentMonthTarget(inp, plan, n)
  const s = C.planSummary(plan, t, C.historicalAverages(d.events, d.today), C.placementAverage(d.deals, d.serviceName, d.today), d.settings.vat_rate_bp)
  console.log(`N=${n}: target ${f(t.targetCashIn)} (before VAT ${f(t.targetRevenueBeforeVat)}) · collected ${f(t.collectedSoFar)} · expected ${f(t.expectedRestOfMonth)} · gap ${f(t.gap)} · avg/month ${f(s.perMonthGross)} ≈ ${s.placements} placements · last 6 ${f(s.recentGross)} · gap/month ${f(s.gapGross)}`)
}
