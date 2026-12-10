// Repair 64 QA — DB: recover_months / recover_months_set_at, CHECK, stamp trigger, RLS by REST per role, audit row.
// Writes only cashflow_settings.recover_months, and restores the value it found. [TEST-R64] users (seed.mjs create).
import { URL_, env, sql, signIn, check, summary } from './lib.mjs'

const one = async (s) => (await sql(s)).body
const orig = (await one(`select id, recover_months, recover_months_set_at from cashflow_settings`))[0]
console.log('found recover_months =', orig.recover_months)

// schema
const cols = await one(`select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name='cashflow_settings' and column_name like 'recover%' order by 1`)
check('recover_months int NOT NULL default 6', JSON.stringify(cols[0]) === JSON.stringify({ column_name: 'recover_months', data_type: 'integer', is_nullable: 'NO', column_default: '6' }))
check('recover_months_set_at timestamptz NULL', cols[1]?.data_type === 'timestamp with time zone' && cols[1]?.is_nullable === 'YES')
for (const bad of [0, 25, -3]) {
  const r = await sql(`update cashflow_settings set recover_months=${bad}`)
  check(`CHECK refuses recover_months=${bad}`, r.status >= 400 || /violates check/.test(JSON.stringify(r.body)), JSON.stringify(r.body).slice(0, 80))
}
check('policies on cashflow_settings unchanged (admin ALL only)', JSON.stringify(await one(`select policyname, cmd from pg_policies where tablename='cashflow_settings'`)) === JSON.stringify([{ policyname: 'cashflow_settings_admin_all', cmd: 'ALL' }]))
check('anon has no privilege on cashflow_settings', (await one(`select count(*)::int n from information_schema.role_table_grants where table_name='cashflow_settings' and grantee='anon'`))[0].n === 0)

// REST per role
const rest = async (token, method, body) => {
  const r = await fetch(`${URL_}/rest/v1/cashflow_settings?select=id,recover_months,recover_months_set_at${method === 'PATCH' ? `&id=eq.${orig.id}` : ''}`, {
    method, headers: { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${token ?? env.VITE_SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body ? JSON.stringify(body) : undefined,
  })
  let j; try { j = await r.json() } catch { j = null }
  return { status: r.status, body: j }
}
const admin = await signIn('admin'), adm = await signIn('administration'), rec = await signIn('recruiter')
const startAudit = (await one(`select coalesce(max(id),0)::bigint m from audit_log`))[0].m
const r1 = await rest(admin.token, 'GET')
check('admin reads recover_months', r1.status === 200 && r1.body?.[0]?.recover_months === orig.recover_months)
const newN = orig.recover_months === 12 ? 9 : 12
// the client tries to forge the stamp — the trigger replaces it
const r2 = await rest(admin.token, 'PATCH', { recover_months: newN, recover_months_set_at: '2000-01-01T00:00:00Z' })
check(`admin PATCH recover_months=${newN} → 1 row`, r2.status === 200 && r2.body?.[0]?.recover_months === newN, JSON.stringify(r2.body).slice(0, 120))
const setAt = r2.body?.[0]?.recover_months_set_at
check('recover_months_set_at stamped by the server (not the forged 2000 value, within a minute)', !!setAt && !setAt.startsWith('2000') && Math.abs(Date.parse(setAt) - Date.now()) < 120000, setAt)
const r2b = await rest(admin.token, 'PATCH', { recover_months: newN, recover_months_set_at: '2001-01-01T00:00:00Z' })
check('an update that does not change recover_months keeps the stamp', r2b.body?.[0]?.recover_months_set_at === setAt)
const r3 = await rest(admin.token, 'PATCH', { recover_months: 30 })
check('admin PATCH 30 → refused by the CHECK', r3.status >= 400)
for (const [name, u] of [['מנהלה', adm], ['recruiter', rec]]) {
  const g = await rest(u.token, 'GET')
  check(`${name}: GET → [] (RLS)`, g.status === 200 && Array.isArray(g.body) && g.body.length === 0)
  const p = await rest(u.token, 'PATCH', { recover_months: 3 })
  check(`${name}: PATCH → 0 rows`, p.status === 200 && Array.isArray(p.body) && p.body.length === 0)
}
const an = await rest(null, 'GET')
check('anon: GET refused', an.status === 401 || an.status === 403 || (Array.isArray(an.body) && an.body.length === 0), String(an.status))
check('value after the role checks = the admin value', (await one(`select recover_months from cashflow_settings`))[0].recover_months === newN)

// audit
const aud = await one(`select actor_id, action, row_label, changes from audit_log where id > ${startAudit} and table_name='cashflow_settings' order by id`)
const change = aud.find((a) => a.changes?.recover_months)
check('audit_log row for the change (actor = the TEST admin, label הגדרות תזרים, old → new)', !!change && change.actor_id === admin.id && change.row_label === 'הגדרות תזרים'
  && Number(change.changes.recover_months.old) === orig.recover_months && Number(change.changes.recover_months.new) === newN, JSON.stringify(change ?? aud).slice(0, 200))

// restore the value found (as the admin, so the audit trail stays honest)
const back = await rest(admin.token, 'PATCH', { recover_months: orig.recover_months })
check(`restored recover_months=${orig.recover_months}`, back.body?.[0]?.recover_months === orig.recover_months)
summary()
