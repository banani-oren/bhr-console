// Appends to the Repair 69 migration the live bhr_audit_row() with three extra label branches; rest verbatim.
import { readFileSync, writeFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const f = 'supabase/migrations/20261212_4_repair69_expense_recon.sql'
const src = readFileSync(f, 'utf8')
if (src.includes('-- ── bhr_audit_row (Repair 69')) { console.log('already appended'); process.exit(0) }
const live = (await sql(`select pg_get_functiondef('public.bhr_audit_row'::regproc) d`)).body[0].d
const anchor = "    else\n      v_parent := null;\n      v_bkey   := v_row_id::text;\n      v_label  := v_base ->> 'name';"
if (live.split(anchor).length !== 2) throw new Error('anchor not found exactly once')
if (live.includes('expense_recon_decisions')) throw new Error('branch already live')
const branch = `    elsif TG_TABLE_NAME = 'expense_recon_decisions' then
      -- Repair 69
      v_parent := coalesce(nullif(v_base ->> 'movement_id', ''), nullif(v_base ->> 'paperless_expense_id', ''))::uuid;
      v_bkey   := v_row_id::text;
      select coalesce((select description || ' · ' || to_char(txn_date, 'DD/MM/YYYY') || ' · ₪' || amount::text from public.finance_movements where id = nullif(v_base ->> 'movement_id', '')::uuid), '')
          || coalesce(' ↔ ' || (select supplier || ' ' || coalesce(doc_number, '') from public.paperless_expenses where id = nullif(v_base ->> 'paperless_expense_id', '')::uuid), '')
        into v_parent_name;
      v_label  := 'התאמת הוצאות · ' || case v_base ->> 'decision'
          when 'confirm_match' then 'אושרה התאמה' when 'reject_match' then 'התאמה נדחתה' when 'private' then 'פרטי'
          when 'no_invoice' then 'לא דורש חשבונית' when 'invoice_requested' then 'בקשת חשבונית מהספק' when 'uploaded' then 'הועלה לפייפרלס'
          when 'paid_private' then 'שולם מהחשבון הפרטי' when 'cash' then 'מזומן' when 'duplicate' then 'כפילות' else v_base ->> 'decision' end
        || case when v_base ->> 'revoked_at' is not null then ' (בוטל)' else '' end || ' · ' || coalesce(v_parent_name, '');
    elsif TG_TABLE_NAME = 'expense_recon_months' then
      -- Repair 69
      v_parent := null;
      v_bkey   := v_base ->> 'month';
      v_label  := 'התאמת הוצאות · סגירת חודש ' || coalesce(substr(v_base ->> 'month', 6, 2) || '/' || substr(v_base ->> 'month', 1, 4), '');
    elsif TG_TABLE_NAME = 'supplier_aliases' then
      -- Repair 69
      v_parent := null;
      v_bkey   := v_row_id::text;
      v_label  := 'כינוי ספק · ' || coalesce(v_base ->> 'merchant_norm', '') || ' ↔ ' || coalesce(v_base ->> 'supplier_name', v_base ->> 'supplier_key', '');
`
writeFileSync(f, src + '\n-- ── bhr_audit_row (Repair 69): + label branches for expense_recon_decisions / expense_recon_months / supplier_aliases; rest verbatim ──\n' + live.replace(anchor, branch + anchor).trimEnd() + ';\n')
console.log('appended')
