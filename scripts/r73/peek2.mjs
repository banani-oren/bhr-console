import { sql } from '../paperless-probe/_env.mjs'
const q = async (s) => console.log(JSON.stringify((await sql(s)).body, null, 0))
await q(`select id, doc_date, supplier, doc_number, amount_total, vat, account_name, removed_at from paperless_expenses where amount_total between 150 and 170 or amount_total between 95 and 105 or amount_total between 30 and 36 or amount_total between 200 and 210 or amount_total between 330 and 340 order by doc_date desc limit 40`)
await q(`select id, doc_date, supplier, amount_total from paperless_expenses where supplier ilike '%סלקום%' or supplier ilike '%cellcom%' or supplier ilike '%bunny%' or supplier ilike '%anthropic%' order by doc_date`)
await q(`select column_name from information_schema.columns where table_name='paperless_expenses' order by ordinal_position`)
await q(`select txn_date, description, amount, source, account_ref from finance_movements where merchant_norm in ('hot') order by txn_date`)
