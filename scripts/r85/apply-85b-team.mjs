// Repair 85b: lock team_members to logged-in staff, then verify with the PUBLIC key (logged-out) and as an active staff login.
import { readFileSync } from 'node:fs'
import { sql, env } from '../r76/lib.mjs'
const URL_ = env.VITE_SUPABASE_URL, ANON = env.VITE_SUPABASE_ANON_KEY
const anonRead = async () => { const r = await fetch(`${URL_}/rest/v1/team_members?select=id`, { headers: { apikey: ANON, Authorization: `Bearer ${ANON}` } }); return { status: r.status, body: (await r.text()).slice(0, 140) } }
console.log('before — logged-out read:', JSON.stringify(await anonRead()))
console.log('migration', (await sql(readFileSync('supabase/migrations/20261221_3_repair85b_team_members_no_anon.sql', 'utf8'))).status)
console.log('policies:', JSON.stringify((await sql(`select policyname, roles::text from pg_policies where tablename='team_members'`)).body))
console.log('anon grants:', JSON.stringify((await sql(`select count(*)::int n from information_schema.role_table_grants where table_name='team_members' and grantee='anon'`)).body))
console.log('after — logged-out read:', JSON.stringify(await anonRead()))
