// Repair 68 — the numbers Part F may change, on REAL data (read-only), from the functions the page uses.
// usage: node scripts/r68/report.mjs <label>  → prints + writes scripts/r68/out/report-<label>.json
import { mkdirSync, writeFileSync } from 'node:fs'
import { C, loadReal, inputOf } from './engine.mjs'
const label = process.argv[2] ?? 'now'
const d = await loadReal()
const N = C.clampRecover(d.settings.recover_months)
const inp = inputOf(d, { noCards: process.argv.includes('--no-cards') })
const H = C.planHorizon(N)
const plan = C.requiredRevenuePlan({ ...inp, horizon: H }, { recoverByMonth: C.recoverByMonth(d.today, N) })
const base = C.buildCashflow({ ...inp, horizon: H })
const t = C.currentMonthTarget(inp, plan, N)
const ag = (x) => (x / 100).toFixed(2)
const m0 = base.months[0]
const card = (m) => m.out.filter((l) => l.card).reduce((s, l) => s + l.amount, 0)
const out = {
  label, today: d.today, N, balance: base.balance ? { as_of: base.balance.as_of, amount: ag(Number(base.balance.amount_agorot)) } : null,
  outRestOfMonth: ag(m0.outflow), outBank: ag(m0.outflow - card(m0)), outCard: ag(card(m0)), endOfMonth: ag(m0.closing),
  months: base.months.slice(1, 4).map((m) => ({ key: m.key, outflow: ag(m.outflow), card: ag(card(m)), closing: ag(m.closing) })),
  target: ag(t.targetCashIn), plan: plan.result.months.slice(0, 4).map((m) => ({ key: m.key, inflow: ag(m.inflow) })),
}
console.log(JSON.stringify(out, null, 1))
mkdirSync('scripts/r68/out', { recursive: true })
writeFileSync(`scripts/r68/out/report-${label}.json`, JSON.stringify(out, null, 1))
