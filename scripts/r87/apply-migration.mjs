// Repair 87: applies the migration via the Management API (UTF-8 file body) and verifies the columns.
import { readFileSync } from 'node:fs'
import { sql } from './lib.mjs'
const r = await sql(readFileSync('supabase/migrations/20261226_repair87_supplier_contact_search.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
console.log(JSON.stringify((await sql("select column_name, data_type, is_nullable from information_schema.columns where table_name='supplier_contacts' and column_name in ('automatic','candidates','checked','personal_area_url','contact_page_url') order by 1")).body))
console.log(JSON.stringify((await sql("select channel, count(*)::int n, count(checked)::int with_checked from supplier_contacts group by 1")).body))
