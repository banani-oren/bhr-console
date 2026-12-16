// Repair 78 QA — schema + RLS matrix by REST with real JWTs (admin / recruiter / administration / anon) + the deployed
// pnl-sync gates. Writes nothing real: the write probes target a [TEST-R78] account and are expected to be refused
// (the admin map write is reverted).
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import { sql, state, check, summary, TAG } from './lib.mjs'
const env = Object.fromEntries(readFileSync('.env.local', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]))
const URL_ = env.VITE_SUPABASE_URL, ANON = env.VITE_SUPABASE_ANON_KEY
const T = ['idit_pnl_reports', 'idit_pnl_lines', 'paperless_income_docs', 'pnl_account_map', 'pnl_syncs']
const clients = { anon: createClient(URL_, ANON) }
const tokens = {}
for (const role of ['admin', 'recruiter', 'administration']) {
  const c = createClient(URL_, ANON); const u = state().users[role]
  const { data, error } = await c.auth.signInWithPassword({ email: u.email, password: u.password }); if (error) throw error
  clients[role] = c; tokens[role] = data.session.access_token
}
// schema
const cols = (await sql(`select table_name, count(*) n from information_schema.columns where table_name = any(array['${T.join("','")}']) group by 1 order by 1`)).body
check('5 tables exist', cols.length === 5, JSON.stringify(cols))
const rls = (await sql(`select relname, relrowsecurity from pg_class where relname = any(array['${T.join("','")}'])`)).body
check('RLS on all 5', rls.every((r) => r.relrowsecurity))
const anonPriv = (await sql(`select count(*) n from information_schema.role_table_grants where grantee='anon' and table_name = any(array['${T.join("','")}'])`)).body[0].n
check('anon: no privileges', Number(anonPriv) === 0, anonPriv)
const bucket = (await sql(`select public from storage.buckets where id='idit-reports'`)).body[0]
check('bucket idit-reports private', bucket && bucket.public === false)
// reads
for (const t of T) {
  const a = await clients.admin.from(t).select('*', { count: 'exact', head: true })
  const real = Number((await sql(`select count(*) n from ${t}`)).body[0].n)
  check(`admin reads ${t} (${real})`, !a.error && a.count === real, a.error?.message ?? `${a.count}`)
  for (const role of ['recruiter', 'administration']) {
    const r = await clients[role].from(t).select('*', { count: 'exact', head: true })
    check(`${role} sees nothing in ${t}`, !!r.error || r.count === 0, r.error?.message ?? `${r.count}`)
  }
  const n = await clients.anon.from(t).select('*', { count: 'exact', head: true })
  check(`anon refused ${t}`, !!n.error || n.count === 0)
}
// writes
const acct = `${TAG} חשבון`
for (const role of ['recruiter', 'administration']) {
  const w = await clients[role].from('pnl_account_map').insert({ account: acct, section: 'x' })
  check(`${role} cannot write the map`, !!w.error)
}
const w1 = await clients.admin.from('pnl_account_map').insert({ account: acct, section: 'הוצאות הנהלה וכלליות', source: 'manual' })
check('admin can write the map', !w1.error, w1.error?.message)
await sql(`delete from pnl_account_map where account like '${TAG}%'`)
for (const t of ['idit_pnl_reports', 'paperless_income_docs', 'pnl_syncs']) {
  const w = await clients.admin.from(t).insert({}).select()
  check(`admin cannot write ${t} (edge fn only)`, !!w.error)
}
const del = await clients.admin.from('idit_pnl_lines').delete().gt('id', 0).select()
check('admin cannot delete עידית lines', !!del.error || (del.data ?? []).length === 0)
// storage: admin can sign the PDF, recruiter cannot
const p = (await sql(`select pdf_path from idit_pnl_reports where status='ok' and pdf_path is not null limit 1`)).body[0]?.pdf_path
if (p) {
  const a = await clients.admin.storage.from('idit-reports').createSignedUrl(p, 30)
  check('admin can sign the stored PDF', !a.error && !!a.data?.signedUrl)
  const r = await clients.recruiter.storage.from('idit-reports').createSignedUrl(p, 30)
  check('recruiter cannot read the PDF', !!r.error)
}
// edge gates (status only — no outside call)
const call = (headers, body = { action: 'status' }) => fetch(`${URL_}/functions/v1/pnl-sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
check('no auth → 401', (await call({})).status === 401)
check('anon key → 401', (await call({ Authorization: `Bearer ${ANON}` })).status === 401)
for (const role of ['recruiter', 'administration']) check(`${role} → 403`, (await call({ Authorization: `Bearer ${tokens[role]}` })).status === 403)
const st = await call({ Authorization: `Bearer ${tokens.admin}` })
check('admin status → 200 ok', st.status === 200 && (await st.json()).ok === true)
check('admin cannot send "tick"', (await call({ Authorization: `Bearer ${tokens.admin}` }, { action: 'tick' })).status === 403)
check('wrong cron secret → 403', (await call({ Authorization: `Bearer ${ANON}`, 'x-bhr-cron': 'x'.repeat(40) }, { action: 'tick' })).status === 403)
check('unknown action → 400', (await call({ Authorization: `Bearer ${tokens.admin}` }, { action: 'nope' })).status === 400)
const job = (await sql(`select schedule, active from cron.job where jobname='r78-pnl-tick'`)).body[0]
check('cron job scheduled', job?.active === true && job.schedule === '20 5 * * 0-4')
// data integrity
const rep = (await sql(`select r.status, r.as_of, count(l.*) n, sum(case when l.kind='line' then 1 else 0 end) lines from idit_pnl_reports r left join idit_pnl_lines l on l.report_id=r.id where r.status='ok' group by 1,2`)).body
check('the real עידית report: ok, 14/12/2026, 51 rows (45 lines)', rep.length === 1 && rep[0].as_of === '2026-12-14' && Number(rep[0].n) === 51 && Number(rep[0].lines) === 45, JSON.stringify(rep))
const net = (await sql(`select total from idit_pnl_lines l join idit_pnl_reports r on r.id=l.report_id where r.status='ok' and l.kind='net'`)).body[0]
check('stored net = ₪120,363', Number(net?.total) === 120363)
const inc = (await sql(`select sum(amount_ex_vat) s from paperless_income_docs where removed_at is null and doc_type in ('InvoiceReceipt','Invoice','Refund') and doc_date between '2026-01-01' and '2026-12-31'`)).body[0]
check('Paperless income 2026 = עידית ₪476,391 (±₪1 rounding)', Math.abs(Number(inc.s) - 476391) <= 1, inc.s)
summary()
