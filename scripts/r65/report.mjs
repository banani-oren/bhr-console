// Repair 65 — today's dashboard numbers on REAL data (read-only), from the same functions the dashboard uses.
import { C, loadReal, inputOf } from './engine.mjs'
import { svc } from './lib.mjs'
const d = await loadReal()
const today = d.today, [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
const [ev, tx, st, cl, hr] = await Promise.all([
  svc.from('billing_events').select('*'), svc.from('transactions').select('*'), svc.from('service_types').select('id, name'),
  svc.from('clients').select('id, name, hourly_rate'), svc.from('hours_log').select('client_id, client_name, hours').eq('month', m).eq('year', y).is('billed_transaction_id', null),
])
const pic = C.buildPicture({ events: ev.data, deals: tx.data, serviceNameById: new Map(st.data.map((s) => [s.id, s.name])), clients: cl.data, hours: hr.data, today })
const N = C.clampRecover(d.settings.recover_months)
const inp = inputOf(d)
const plan = C.requiredRevenuePlan({ ...inp, horizon: C.planHorizon(N) }, { recoverByMonth: C.recoverByMonth(today, N) })
const t = C.currentMonthTarget(inp, plan, N)
const due = C.dueIncVat(pic, d.settings.vat_rate_bp)
const bar = C.targetBar(t, due)
const base = C.buildCashflow({ ...inp, horizon: C.planHorizon(N) })
const f = (ag) => '₪' + Math.round(ag / 100).toLocaleString('en-US')
const out = {
  today, N, target: f(bar.target), collected: f(bar.collected), upcoming: f(bar.upcoming), late: f(bar.late), missing: f(bar.missing), gap: bar.gap,
  dueTotal: f(due.total), pipeline: f(base.pipeline.reduce((s, l) => s + l.amount, 0)), pipelineCount: base.pipeline.length,
  unplaced: f(base.unplaced.reduce((s, l) => s + l.amount, 0)), unplacedCount: base.unplaced.length,
  engineUpcoming: f(base.months[0].invoiced.reduce((s, l) => s + l.amount, 0)), engineLate: f(base.overdueAll.reduce((s, l) => s + l.amount, 0)),
  row6open: pic.row6.open.map((i) => i.client + ' · ' + (i.desc ?? '')),
  nowIn: f(base.months[0].inflow), includeOverdue: d.settings.include_overdue_in_current_month,
}
console.log(JSON.stringify(out, null, 1))
