// Repair 67 — every dashboard number that may change, on REAL data (read-only), from the functions the page uses.
// usage: node scripts/r67/report.mjs <label>  → prints + writes scripts/r67/out/report-<label>.json
import { mkdirSync, writeFileSync } from 'node:fs'
import { C, loadReal, inputOf } from '../r66/engine.mjs'
import { svc } from '../r66/lib.mjs'
const label = process.argv[2] ?? 'now'
const d = await loadReal()
const today = d.today, [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
const [ev, tx, st, cl, hr, ph] = await Promise.all([
  svc.from('billing_events').select('*'), svc.from('transactions').select('*'), svc.from('service_types').select('id, name'),
  svc.from('clients').select('id, name, hourly_rate, payment_terms'), svc.from('hours_log').select('client_id, client_name, hours').eq('month', m).eq('year', y).is('billed_transaction_id', null),
  svc.from('hours_log').select('client_id, client_name, hours, month, year').is('billed_transaction_id', null),
])
const vat = d.settings.vat_rate_bp
const pic = C.buildPicture({ events: ev.data, deals: tx.data, serviceNameById: new Map(st.data.map((s) => [s.id, s.name])), clients: cl.data, hours: hr.data, today, pendingHoursRows: ph.data })
const N = C.clampRecover(d.settings.recover_months)
const inp = inputOf(d)
const H = C.planHorizon(N)
const plan = C.requiredRevenuePlan({ ...inp, horizon: H }, { recoverByMonth: C.recoverByMonth(today, N) })
const base = C.buildCashflow({ ...inp, horizon: H })
const t = C.currentMonthTarget(inp, plan, N)
const due = C.dueIncVat(pic, vat)
const bar = C.targetBar(t, due)
const targets = C.monthTargets(plan)
const ag = (x) => (x / 100).toFixed(2)
const sumG = (items) => C.grossItems(items, vat).reduce((s, i) => s + i.amount, 0)
// "מה נכנס" as the page shows it: Repair 67 → C.inIncVat (incl. VAT); before → before VAT (pic.row1)
const row1 = C.inIncVat ? C.inIncVat(pic, vat) : { P: pic.row1.P, ytd: pic.row1.ytd, C: pic.row1.C, T: pic.row1.T, pct: pic.row1.pct }
const cards = (C.monthCardsIncVat ? C.monthCardsIncVat(pic, vat) : pic.row5.months.map((mm) => ({ key: mm.key, total: mm.total, billed: mm.billed, planned: mm.planned, vsTotal: sumG(mm.items) })))
const out = {
  label, today, N,
  target: { target: ag(bar.target), collected: ag(bar.collected), upcoming: ag(bar.upcoming), late: ag(bar.late), missing: ag(bar.missing) },
  in: { P: ag(row1.P), ytd: ag(row1.ytd), C: ag(row1.C), T: ag(row1.T), pct: row1.pct },
  months: cards.map((c, k) => {
    const tg = targets.get(c.key)
    const exp = c.vsTotal ?? c.total
    const v = tg == null ? null : C.monthVsTarget(exp, tg)
    const em = base.months.find((x) => x.key === c.key)
    const engine = em ? [...em.invoiced, ...em.planned].reduce((s, l) => s + l.amount, 0) : null
    return { key: c.key, amountShown: ag(c.total), billed: ag(c.billed), planned: ag(c.planned), expectedIncVat: ag(exp), target: tg == null ? null : ag(tg), pct: v?.pct ?? null, gap: v ? ag(v.gap) : null, engineInflowIncVat: engine == null ? null : ag(engine), equalsEngine: engine === exp }
  }),
}
console.log(JSON.stringify(out, null, 1))
mkdirSync('scripts/r67/out', { recursive: true })
writeFileSync(`scripts/r67/out/report-${label}.json`, JSON.stringify(out, null, 1))
