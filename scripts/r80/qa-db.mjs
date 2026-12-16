// Repair 80 QA — schema, privacy and the RLS matrix of payroll_sources / payroll_months / payroll_pension by REST with
// real JWTs (admin / recruiter / administration / anon) + the deployed pnl-sync gates. Prints COUNTS only (no payslip
// content). Writes nothing: every write probe is expected to be refused.
import { createClient } from '@supabase/supabase-js'
import { sql, state, check, summary, env, URL_ } from './lib.mjs'
const ANON = env.VITE_SUPABASE_ANON_KEY
const T = ['payroll_sources', 'payroll_months', 'payroll_pension']
const clients = { anon: createClient(URL_, ANON, { auth: { persistSession: false } }) }
const tokens = {}
for (const role of ['admin', 'recruiter', 'administration']) {
  const c = createClient(URL_, ANON, { auth: { persistSession: false } }); const u = state().users[role]
  const { data, error } = await c.auth.signInWithPassword({ email: u.email, password: u.password }); if (error) throw error
  clients[role] = c; tokens[role] = data.session.access_token
}
const list = `array['${T.join("','")}']`
const rls = (await sql(`select relname, relrowsecurity from pg_class where relname = any(${list})`)).body
check('3 tables, RLS on', rls.length === 3 && rls.every((r) => r.relrowsecurity), JSON.stringify(rls))
const pol = (await sql(`select tablename, cmd, array_to_string(roles, ',') roles from pg_policies where tablename = any(${list})`)).body
check('one SELECT policy each, nothing else', pol.length === 3 && pol.every((p) => p.cmd === 'SELECT'), JSON.stringify(pol))
const anonPriv = (await sql(`select count(*) n from information_schema.role_table_grants where grantee='anon' and table_name = any(${list})`)).body[0].n
check('anon: no privileges', Number(anonPriv) === 0, anonPriv)
const authW = (await sql(`select count(*) n from information_schema.role_table_grants where grantee='authenticated' and table_name = any(${list}) and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE')`)).body[0].n
check('authenticated: no write privileges', Number(authW) === 0, authW)
// privacy: no column that could hold an ID number, bank account, address or the PDF
const cols = (await sql(`select table_name, column_name from information_schema.columns where table_name = any(${list})`)).body
const badCol = cols.filter((c) => /zehut|id_number|national|bank|account|branch|address|street|pdf|b64|content|raw/i.test(c.column_name))
check('PRIVACY: no ID / bank / address / PDF column', badCol.length === 0, JSON.stringify(badCol))
const nineDigits = (await sql(`select count(*) n from payroll_months where employee_name ~ '[0-9]{5,}' or coalesce(error,'') ~ '[0-9]{8,}'`)).body[0].n
check('PRIVACY: no long digit runs (ID / account) in names or errors', Number(nineDigits) === 0, nineDigits)
const empNo = (await sql(`select count(*) n from payroll_months where employee_no is not null and employee_no !~ '^[0-9]{1,6}$'`)).body[0].n
check('employee_no is the short payroll number only', Number(empNo) === 0)
const oneCurrent = (await sql(`select count(*) n from (select employee_key, work_month from payroll_months where is_current group by 1,2 having count(*) > 1) x`)).body[0].n
check('one current payslip per employee × month', Number(oneCurrent) === 0)
const owner = (await sql(`select count(*) n from payroll_months where employee_name like '%אורן%' and employee_name like '%בנני%'`)).body[0].n
check('Oren never stored as payroll', Number(owner) === 0)
const unmatched = (await sql(`select count(*) n from payroll_months where profile_id is null and is_current`)).body[0].n
check('every current payslip matched to a console person', Number(unmatched) === 0, unmatched)
for (const t of T) {
  const real = Number((await sql(`select count(*) n from ${t}`)).body[0].n)
  const a = await clients.admin.from(t).select('*', { count: 'exact', head: true })
  check(`admin reads ${t} (${real})`, !a.error && a.count === real && real > 0, a.error?.message ?? `${a.count}`)
  for (const role of ['recruiter', 'administration']) {
    const r = await clients[role].from(t).select('*', { count: 'exact', head: true })
    check(`${role} sees nothing in ${t}`, !!r.error || r.count === 0, r.error?.message ?? `${r.count}`)
  }
  const n = await clients.anon.from(t).select('*', { count: 'exact', head: true })
  check(`anon refused ${t}`, !!n.error || n.count === 0)
  for (const role of ['admin', 'recruiter', 'administration']) {
    const w = await clients[role].from(t).insert({}).select()
    check(`${role} cannot insert into ${t}`, !!w.error)
    const u = await clients[role].from(t).update({ received_at: '2000-01-01T00:00:00Z' }).neq('received_at', '1999-01-01T00:00:00Z').select()
    check(`${role} cannot update ${t}`, !!u.error || (u.data ?? []).length === 0)
    const d = await clients[role].from(t).delete().neq('received_at', '1999-01-01T00:00:00Z').select()
    check(`${role} cannot delete ${t}`, !!d.error || (d.data ?? []).length === 0)
  }
}
// the deployed function: load_payslips is admin only
for (const role of ['recruiter', 'administration']) {
  const r = await fetch(`${URL_}/functions/v1/pnl-sync`, { method: 'POST', headers: { Authorization: `Bearer ${tokens[role]}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'load_payslips' }) })
  check(`pnl-sync load_payslips refused for ${role}`, r.status === 403, String(r.status))
}
const na = await fetch(`${URL_}/functions/v1/pnl-sync`, { method: 'POST', headers: { Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'load_payslips' }) })
check('pnl-sync load_payslips refused for anon', na.status === 401 || na.status === 403, String(na.status))
summary()
