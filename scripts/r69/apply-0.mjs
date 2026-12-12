// Repair 69.0 — apply the tax_card_ref migration (Management API, file read as UTF-8), then verify.
import { readFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(readFileSync('supabase/migrations/20261212_3_repair69_0_tax_card.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
console.log(JSON.stringify((await sql(`select column_name, data_type from information_schema.columns where table_name='cashflow_settings' and column_name='tax_card_ref'`)).body))
