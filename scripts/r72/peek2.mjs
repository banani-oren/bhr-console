import { sql } from '../paperless-probe/_env.mjs'
const q = async (s) => { const r = await sql(s); console.log(JSON.stringify(r.body, null, 0)) }
await q(`select id, source, account_ref, txn_date, charge_date, description, amount, kind, category_id, original_currency from finance_movements where amount = 3249.72 order by txn_date`)
await q(`select name from finance_categories where id='b9d1e3fa-ae05-42a3-bddf-6d02c6eab398'`)
await q(`select source, account_ref, count(*), min(txn_date), max(txn_date) from finance_movements group by 1,2 order by 1,2`)
