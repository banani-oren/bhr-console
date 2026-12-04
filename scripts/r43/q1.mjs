import { sql } from '../paperless-probe/_env.mjs'
const q = async (s) => { const r = await sql(s); console.log(r.status, JSON.stringify(r.body).slice(0, 3000)); }
await q("select count(*) total, count(*) filter (where nullif(regexp_replace(coalesce(company_id,''),'\D','','g'),'') is not null) with_cid, count(*) filter (where nullif(regexp_replace(coalesce(tax_id,''),'\D','','g'),'') is not null) with_tax, count(*) filter (where status='active') active from clients")
await q("select column_name from information_schema.columns where table_name='clients' and column_name like 'paperless%'")
await q("select to_regclass('public.paperless_clients') t")
await q("select tgname, tgenabled from pg_trigger where tgrelid='public.clients'::regclass and not tgisinternal")
await q("select policyname, cmd, roles, qual from pg_policies where tablename='clients'")
await q("select name, status, company_id, tax_id from clients where name ~ 'BSH|פתוחה|אלדר|דלויט|טנא|פז|הפניקס|שיבומי' order by name")
