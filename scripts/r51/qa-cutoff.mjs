import { launch } from './cdp.mjs'
import { sql } from './lib.mjs'
const p = await launch('admin', 1440)
await p.nav('https://app.banani-hr.com/billing-reports', 7000); await p.closePopups(); await p.sleep(800)
await p.ev(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes('דוח צפי גבייה'))?.click()`); await p.sleep(2500)
const t = (await p.ev(`document.querySelector('[role=dialog]').innerText`)).split(String.fromCharCode(10)).join(' ')
const db = await sql(`select coalesce(sum(e.amount),0) s from billing_events e where e.status='billed' and e.invoice_date is not null and e.due_date < (now() at time zone 'Asia/Jerusalem')::date and e.invoice_number is not null and e.payment_date is null`)
console.log(t.match(/באיחור: [^ ]+/)[0], '| dashboard-definition SQL:', JSON.stringify(db.body))
p.close()
