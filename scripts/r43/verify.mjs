import { sql } from '../paperless-probe/_env.mjs'
const q = async (t, s) => { const r = await sql(s); console.log(t, r.status, JSON.stringify(r.body)) }
await q('counts', "select paperless_link_source src, count(*) n from clients where name not like '[TEST-R43]%' group by 1 order by 1")
await q('total', "select count(*) total, count(paperless_client_id) linked from clients where name not like '[TEST-R43]%'")
await q('D3', "select name, company_id, paperless_client_id, paperless_client_name, paperless_link_source from clients where name in ('BSH','האוניברסיטה הפתוחה') order by name")
await q('D2', "select name, paperless_client_id, paperless_client_name, paperless_link_source from clients where name ~ 'אקסלנס|גרואו|גינדי' order by name")
await q('must-be-unlinked', "select name, status, paperless_client_id from clients where name ~ 'שיבומי|דלויט|טנא|פז |הפניקס בית|אלדר מגורים' order by name")
await q('unlinked ALL', "select name, status, coalesce(company_id,'') cid from clients where paperless_client_id is null and name not like '[TEST-R43]%' order by status, name")
await q('dangling', "select count(*) n from clients c where paperless_client_id is not null and not exists (select 1 from paperless_clients p where p.sid=c.paperless_client_id)")
await q('name snapshot=cache', "select count(*) n from clients c join paperless_clients p on p.sid=c.paperless_client_id where c.paperless_client_name is distinct from p.name")
await q('taxid mismatch', "select c.name, c.company_id, p.tax_digits from clients c join paperless_clients p on p.sid=c.paperless_client_id where p.tax_digits is not null and regexp_replace(coalesce(c.company_id,''),'\D','','g') <> p.tax_digits")
await q('audit', "select count(*) n, min(occurred_at) from audit_log where table_name='clients' and changes ? 'paperless_client_id' and occurred_at > now() - interval '1 hour'")
