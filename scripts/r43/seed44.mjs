import { sql } from '../paperless-probe/_env.mjs'
const a = process.argv[2]
if (a === 'create') {
  const q = `
with c1 as (insert into clients (name, company_id, status, payment_split_json) values ('[TEST-R44] לקוח א','888888888','פעיל','[{"percent":30,"days":0},{"percent":70,"days":60}]') returning id),
c2 as (insert into clients (name, company_id, status) values ('[TEST-R44] לקוח ב','777777777','פעיל') returning id),
d1 as (insert into transactions (kind, client_id, client_name, service_type, position_name, candidate_name, salary, commission_percent, net_invoice_amount, entry_date, work_start_date, service_lead, custom_fields)
  select 'service', id, '[TEST-R44] לקוח א','גיוס','מנהל/ת <פרויקטים> & "בדיקה"','[TEST-R44] מועמד ראשון',20000,10,2000,'2026-12-01','2026-12-15','[TEST-R44]','{"position_number":"1572","final_salary":22000}'::jsonb from c1 returning id),
d2 as (insert into transactions (kind, client_id, client_name, service_type, position_name, candidate_name, salary, commission_percent, net_invoice_amount, entry_date, service_lead, custom_fields)
  select 'service', id, '[TEST-R44] לקוח א','גיוס','[TEST-R44] משרה ללא נתונים','[TEST-R44] מועמד שני',15000,10,1500,'2026-12-02','[TEST-R44]','{}'::jsonb from c1 returning id),
d3 as (insert into transactions (kind, client_id, client_name, service_type, position_name, salary, commission_percent, net_invoice_amount, entry_date, service_lead, custom_fields)
  select 'service', id, '[TEST-R44] לקוח א','הדרכה','[TEST-R44] הדרכה',0,0,3000,'2026-12-03','[TEST-R44]','{}'::jsonb from c1 returning id),
d4 as (insert into transactions (kind, client_id, client_name, service_type, position_name, candidate_name, salary, commission_percent, net_invoice_amount, entry_date, service_lead, custom_fields)
  select 'service', id, '[TEST-R44] לקוח ב','גיוס','[TEST-R44] משרה לקוח ב','[TEST-R44] מועמד ג',10000,10,1000,'2026-12-03','[TEST-R44]','{}'::jsonb from c2 returning id)
insert into billing_events (transaction_id, event_index, amount, description, billing_date, status, invoice_number, invoice_date, advance_applied)
select id,1,500,'גיוס · [TEST-R44] מועמד ראשון · מקדמה','2026-12-01'::date,'pending',null,null::date,500 from d1
union all select id,2,450,'גיוס · [TEST-R44] מועמד ראשון · 30%','2026-12-15'::date,'pending',null,null::date,0 from d1
union all select id,3,1050,'גיוס · [TEST-R44] מועמד ראשון · 70%','2027-02-13'::date,'billed','R44-9001','2026-12-04'::date,0 from d1
union all select id,1,1500,'גיוס · [TEST-R44] מועמד שני · 100%','2026-12-20'::date,'pending',null,null::date,0 from d2
union all select id,1,3000,'הדרכה · [TEST-R44] הדרכה','2026-12-10'::date,'pending',null,null::date,0 from d3
union all select id,1,1000,'גיוס · [TEST-R44] מועמד ג · 100%','2026-12-20'::date,'pending',null,null::date,0 from d4
returning id`
  const r = await sql(q); console.log(r.status, JSON.stringify(r.body).slice(0, 300))
} else if (a === 'delete') {
  const t = await sql("select id from transactions where client_name like '[TEST-R44]%'")
  for (const row of t.body) { const r = await sql(`select delete_transaction('${row.id}'::uuid,'release',null)`); console.log('del', r.status) }
  console.log(JSON.stringify((await sql("delete from clients where name like '[TEST-R44]%' returning id")).body))
  console.log(JSON.stringify((await sql("select (select count(*) from transactions where client_name like '[TEST-R44]%') t,(select count(*) from clients where name like '[TEST-R44]%') c,(select count(*) from billing_events where description like '%[TEST-R44]%') e")).body))
}
