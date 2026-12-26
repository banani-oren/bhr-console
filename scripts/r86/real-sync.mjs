// node scripts/r86/real-sync.mjs — ONE real, read-only Paperless check through the live button, as the TEST admin. Refuses when any
// Paperless run started less than 7.5 minutes ago or [TEST-R86] rows are still stored. Only paperless-expenses (sync) and
// entry-checks reach the server; mail and everything else stays blocked.
import { launch } from './cdp.mjs'
import { sql } from './lib.mjs'
const q = async (s) => (await sql(s)).body
const g = (await q(`select extract(epoch from now() - greatest((select max(started_at) from paperless_expense_syncs), (select max(started_at) from pnl_syncs where kind='income')))::int age,
  (select count(*) from paperless_expenses where dedupe_key like '%TEST-R86%')::int test, (select finished_at from paperless_expense_syncs where status='ok' order by started_at desc limit 1) prev`))[0]
console.log('before', JSON.stringify(g))
if (g.age < 450 || g.test) { console.log('REFUSED'); process.exit(1) }
const p = await launch('admin', 1440, { real: ['paperless-expenses', 'entry-checks'] })
await p.nav('https://app.banani-hr.com/cashflow', 5000)
await p.wait(`document.querySelector('[data-testid=paperless-check-btn]')?.disabled===false`, 20000)
await p.closePopups()
await p.clickTid('paperless-check-btn')
await p.wait(`!!document.querySelector('[data-testid=paperless-check-result]')`, 45000)
await p.wait(`![...document.querySelectorAll('[data-testid=paperless-check-status]')].some(e=>e.innerText==='מחשב…')`, 25000)
console.log(await p.text('[data-testid=paperless-check-result]'))
await p.shot('real-result')
console.log('wait text:', await p.text('[data-testid=paperless-check-wait]'))
await p.sleep(6000)
const reqs = await p.reqs()
const a = reqs.find((r) => r.fn === 'paperless-expenses' && r.answer)?.answer
console.log('calls', JSON.stringify(reqs.map((r) => r.fn + ':' + (r.body?.action ?? 'answer'))))
console.log('answer', JSON.stringify(a && { ...a, new_documents: a.new_documents?.length }))
console.log('last runs', JSON.stringify(await q(`select started_at, status, fetched, inserted, updated, removed, error from paperless_expense_syncs order by started_at desc limit 2`)))
p.close(); process.exit()
