// read-only: statuses of one month (default the [TEST-R69] month 2025-03)
import { loadRecon } from './first-run.mjs'
import { M } from './bundle.mjs'
const ym = process.argv[2] ?? '2025-03'
const { r, vatBp } = await loadRecon()
const mo = M.reconMonth(r, ym, vatBp)
for (const [k, v] of Object.entries(mo.rows)) for (const x of v) console.log(k.padEnd(13), x.m.description, x.how ?? '')
console.log('nopay', mo.noPayment.map((x) => x.e.supplier), 'resolved', mo.expenseResolved.map((x) => `${x.e.supplier}:${x.status}`))
console.log({ business: mo.business, documented: mo.documented, missing: mo.missing, vatAtRisk: mo.vatAtRisk, awaiting: mo.awaitingSource })
