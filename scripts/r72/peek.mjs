import { sql } from '../paperless-probe/_env.mjs'
const q = async (s) => { const r = await sql(s); console.log(JSON.stringify(r.body, null, 0)) }
await q(`select id, doc_date, supplier, supplier_ref, doc_number, account_name, amount_total, vat from paperless_expenses where supplier ilike '%שקנאי%'`)
await q(`select id, source, account_ref, txn_date, charge_date, description, merchant_norm, amount, kind, category_id from finance_movements where description ilike '%שקנאי%' order by txn_date`)
await q(`select column_name, data_type from information_schema.columns where table_name='paperless_expenses' order by ordinal_position`)
await q(`select tablename from pg_tables where schemaname='public' and tablename like '%movement%'`)
await q(`select pg_get_constraintdef(oid) from pg_constraint where conname like '%audit_log%' and contype='c'`)
