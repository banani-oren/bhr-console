import { sql } from '../paperless-probe/_env.mjs'
const q = async (s) => { const r = await sql(s); console.log(r.status, JSON.stringify(r.body)); }
await q("select column_name, data_type from information_schema.columns where table_name='clients' and column_name like 'paperless%' order by 1")
await q("select conname, pg_get_constraintdef(oid) d from pg_constraint where conname='clients_paperless_link_source_check'")
await q("select policyname, cmd, roles, qual from pg_policies where tablename='paperless_clients'")
await q("select grantee, privilege_type from information_schema.role_table_grants where table_name='paperless_clients' order by 1,2")
await q("select relrowsecurity from pg_class where relname='paperless_clients'")
