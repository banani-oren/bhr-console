// Repair 66 — the numbers Oren asked for, on REAL data (read-only), from the same functions the pages use.
// usage: node scripts/r66/report.mjs <label>   → prints + writes scripts/r66/out/report-<label>.json
import { mkdirSync, writeFileSync } from 'node:fs'
import { C, loadReal, inputOf } from './engine.mjs'
import { svc } from './lib.mjs'
const label = process.argv[2] ?? 'now'
// --deployed = the input of the code live before E/F (no unbilled-hours input) — the 'before' of E/F/G
const DEPLOYED = process.argv.includes('--deployed')
const d = await loadReal()
const today = d.today, [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
const [ev, tx, st, cl, hr] = await Promise.all([
  svc.from('billing_events').select('*'), svc.from('transactions').select('*'), svc.from('service_types').select('id, name'),
  svc.from('clients').select('id, name, hourly_rate'), svc.from('hours_log').select('client_id, client_name, hours').eq('month', m).eq('year', y).is('billed_transaction_id', null),
])
const ph = (await svc.from('hours_log').select('client_id, client_name, hours, month, year').is('billed_transaction_id', null)).data
const pic = C.buildPicture({ events: ev.data, deals: tx.data, serviceNameById: new Map(st.data.map((s) => [s.id, s.name])), clients: cl.data, hours: hr.data, today, ...(DEPLOYED ? {} : { pendingHoursRows: ph }) })
const N = C.clampRecover(d.settings.recover_months)
const inp = inputOf(d, DEPLOYED ? { hours: undefined } : {})
const plan = C.requiredRevenuePlan({ ...inp, horizon: C.planHorizon(N) }, { recoverByMonth: C.recoverByMonth(today, N) })
const t = C.currentMonthTarget(inp, plan, N)
const due = C.dueIncVat(pic, d.settings.vat_rate_bp)
const bar = C.targetBar(t, due)
const base = C.buildCashflow({ ...inp, horizon: C.planHorizon(N) })
const sum = (ls) => ls.reduce((s, l) => s + l.amount, 0)
const ag = (x) => (x / 100).toFixed(2)
const summary = C.planSummary(plan, t, C.historicalAverages(d.events, today), C.placementAverage(d.deals, d.serviceName, today), d.settings.vat_rate_bp)
const out = {
  label, today, N, latestBalance: base.balance && { as_of: base.balance.as_of, amount: ag(Number(base.balance.amount_agorot)), note: base.balance.note },
  carried: ag(base.carriedNet), balanceToday: ag(base.months[0].opening),
  target: ag(bar.target), collected: ag(bar.collected), upcoming: ag(bar.upcoming), late: ag(bar.late), missing: ag(bar.missing), gap: ag(bar.gap),
  identity_target_minus_parts: ag(bar.target - bar.collected - bar.upcoming - bar.late - bar.missing),
  pipeline: ag(sum(base.pipeline)), pipelineLines: base.pipeline.map((l) => `${l.label} · ${l.desc} · ${ag(l.amount)} · ${l.flag}`),
  overdueLines: base.overdueAll.map((l) => `${l.label} · ${l.desc} · ${ag(l.amount)} · due ${l.date}`),
  unplaced: ag(sum(base.unplaced)), unplacedCount: base.unplaced.length,
  avgNeededPerMonth: ag(summary.perMonthGross),
  loanLines: base.months.flatMap((mm) => mm.out.filter((l) => /הלוואה/.test(l.label)).map((l) => `${l.date} ${ag(l.amount)} ${l.label} · ${l.flag ?? ''}`)),
  row6open: pic.row6.open.map((i) => i.client + ' · ' + (i.desc ?? '')),
  remainderDrill: { total: ag(pic.row4.remainderTotal), n: pic.row4.remainder.length, items: pic.row4.remainder.map((i) => `${i.client} · ${i.desc} · ${ag(i.amount)}`) },
  hoursLines: base.months.flatMap((mm) => [...mm.planned].filter((l) => l.id.startsWith('hours:')).map((l) => `${l.date} ${l.label} net ${ag(l.net)} gross ${ag(l.amount)} · ${l.desc}`)),
  forecastMonths: pic.row5.months.map((mm) => {
    const exp = C.grossItems(mm.items, d.settings.vat_rate_bp).reduce((s, i) => s + i.amount, 0)
    const tg = C.monthTargets(plan).get(mm.key)
    const v = tg == null ? null : C.monthVsTarget(exp, tg)
    return { m: mm.key, amountBeforeVat: ag(mm.total), billed: ag(mm.billed), planned: ag(mm.planned), hours: ag(mm.hours ?? 0), expectedIncVat: ag(exp), target: v && ag(v.target), pct: v?.pct, gap: v && ag(v.gap), above: v?.above }
  }),
  months: base.months.slice(0, 6).map((mm) => ({ m: mm.key, opening: ag(mm.opening), in: ag(mm.inflow), out: ag(mm.outflow), closing: ag(mm.closing) })),
}
mkdirSync('scripts/r66/out', { recursive: true })
writeFileSync(`scripts/r66/out/report-${label}.json`, JSON.stringify({ ...out, summaryRaw: summary }, null, 1))
console.log(JSON.stringify(out, null, 1))
if (summary) console.log('planSummary keys', Object.keys(summary))
