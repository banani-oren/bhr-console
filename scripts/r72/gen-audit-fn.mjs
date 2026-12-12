// Appends to the Repair 72 migration the live bhr_audit_row() with three extra label branches; rest verbatim.
import { readFileSync, writeFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const f = 'supabase/migrations/20261212_7_repair72_recon_notes.sql'
const src = readFileSync(f, 'utf8')
if (src.includes('-- ── bhr_audit_row (Repair 72')) { console.log('already appended'); process.exit(0) }
const live = (await sql(`select pg_get_functiondef('public.bhr_audit_row'::regproc) d`)).body[0].d
const anchor = "    else\n      v_parent := null;\n      v_bkey   := v_row_id::text;\n      v_label  := v_base ->> 'name';"
if (live.split(anchor).length !== 2) throw new Error('anchor not found exactly once')
if (live.includes("'recon_notes'")) throw new Error('branch already live')
const mov = (col) => `(select description || ' · ' || to_char(txn_date, 'DD/MM/YYYY') || ' · ₪' || amount::text from public.finance_movements where id = nullif(v_base ->> '${col}', '')::uuid)`
const branch = `    elsif TG_TABLE_NAME = 'recon_notes' then
      -- Repair 72
      v_parent := nullif(v_base ->> 'movement_id', '')::uuid;
      v_bkey   := v_row_id::text;
      v_label  := 'התאמת הוצאות · הערה' || case when v_base ->> 'scope' = 'supplier' then ' (לכל הספק ' || coalesce(v_base ->> 'supplier_key', '') || ')' else '' end
        || ' · ' || left(coalesce(v_base ->> 'text', ''), 80) || coalesce(' · ' || ${mov('movement_id')}, '');
    elsif TG_TABLE_NAME = 'movement_document_links' then
      -- Repair 72
      v_parent := nullif(v_base ->> 'movement_id', '')::uuid;
      v_bkey   := v_row_id::text;
      v_label  := 'התאמת הוצאות · מכוסה בחשבונית מרוכזת ' || coalesce((select coalesce(doc_number, '') || ' ' || supplier from public.paperless_expenses where id = nullif(v_base ->> 'paperless_expense_id', '')::uuid), '')
        || case when v_base ->> 'revoked_at' is not null then ' (בוטל)' else '' end || coalesce(' · ' || ${mov('movement_id')}, '');
    elsif TG_TABLE_NAME = 'recon_series_rules' then
      -- Repair 72
      v_parent := nullif(v_base ->> 'paperless_expense_id', '')::uuid;
      v_bkey   := v_row_id::text;
      v_label  := 'התאמת הוצאות · כלל סדרת תשלומים · ' || coalesce(v_base ->> 'supplier_key', '') || ' ↔ ' || coalesce((select coalesce(doc_number, '') || ' ' || supplier from public.paperless_expenses where id = nullif(v_base ->> 'paperless_expense_id', '')::uuid), '')
        || case when v_base ->> 'revoked_at' is not null then ' (בוטל)' else '' end;
`
writeFileSync(f, src + '\n-- ── bhr_audit_row (Repair 72): + label branches for recon_notes / movement_document_links / recon_series_rules; rest verbatim ──\n' + live.replace(anchor, branch + anchor).trimEnd() + ';\n')
console.log('appended')
