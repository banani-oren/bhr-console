import { sql } from '../paperless-probe/_env.mjs'
const q = async (t, s) => { const r = await sql(s); console.log(t, JSON.stringify(r.body)) }
await q('link counts (real)', "select paperless_link_source src, count(*) n from clients group by 1 order by 1")
await q('total clients', "select count(*) n from clients")
await q('TEST leftovers', "select (select count(*) from clients where name like '[TEST-R43]%') clients, (select count(*) from profiles where full_name like '[TEST-R43]%') profiles, (select count(*) from auth.users where email like 'test-r43-%') auth_users")
await q('U+FFFD in clients/cache', "select (select count(*) from clients where paperless_client_name like '%'||chr(65533)||'%' or name like '%'||chr(65533)||'%') c, (select count(*) from paperless_clients where name like '%'||chr(65533)||'%') p")
await q('phones changed by QA on real clients (audit, last 2h, non-test, non-backfill fields)', "select count(*) n from audit_log where table_name='clients' and occurred_at > now() - interval '2 hours' and row_label not like '[TEST-R43]%' and (changes - 'paperless_client_id' - 'paperless_client_name' - 'paperless_linked_at' - 'paperless_link_source' - 'company_id') <> '{}'::jsonb and action='update'")
await q('real-client audit updates last 2h by field', "select row_label, jsonb_object_keys(changes) k from audit_log where table_name='clients' and action='update' and occurred_at > now() - interval '2 hours' and row_label not like '[TEST-R43]%' and (actor_id is not null) limit 10")
