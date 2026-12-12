// Repair 70 — the DEPLOYED functions: role gates, the cron secret path, RLS of the new tables by REST, the cron job.
// Read-only towards Microsoft: only 'status' (no Graph call) and a Saturday 'tick' (outside the working hours → does nothing).
import { sql, signIn, anon, env, URL_, check, summary } from './lib.mjs'
const fn = (name, body, headers = {}) => fetch(`${URL_}/functions/v1/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
const A = await signIn('admin'), M = await signIn('administration'), R = await signIn('recruiter')
const bearer = (t) => ({ Authorization: `Bearer ${t}` })
const AN = bearer(env.VITE_SUPABASE_ANON_KEY)

let r = await fn('invoice-mail-search', { action: 'status', month: '2025-03' })
check('no JWT → 401', r.status === 401, String(r.status))
for (const [lbl, u] of [['מנהלה', M], ['recruiter', R]]) {
  r = await fn('invoice-mail-search', { action: 'status', month: '2025-03' }, bearer(u.token))
  check(`${lbl} → 403`, r.status === 403, String(r.status))
}
r = await fn('invoice-mail-search', { action: 'status', month: '2025-03' }, bearer(A.token))
let j = await r.json()
check('admin status (03/2025) → ok, 5 missing', r.status === 200 && j.ok && j.summary.missing.count === 5, JSON.stringify(j).slice(0, 200))
r = await fn('invoice-mail-search', { action: 'tick' }, bearer(A.token))
check('admin cannot tick → 403', r.status === 403)
r = await fn('invoice-mail-search', { action: 'tick' }, { ...AN, 'x-bhr-cron': 'wrong-secret-wrong-secret-wrong-secret-xx' })
check('cron with a wrong secret → 403', r.status === 403)
r = await fn('invoice-mail-search', { action: 'tick' }, AN)
check('anon key without the cron secret → 401 (needs a user)', r.status === 401, String(r.status))
for (const name of ['finance-sync', 'paperless-expenses']) {
  r = await fn(name, { action: 'sync' }, { ...AN, 'x-bhr-cron': 'wrong-secret-wrong-secret-wrong-secret-xx' })
  check(`${name}: cron with a wrong secret → 403`, r.status === 403)
  r = await fn(name, { action: 'status' }, bearer(R.token))
  check(`${name}: recruiter still 403 (unchanged)`, r.status === 403)
  r = await fn(name, { action: 'status' }, bearer(A.token))
  check(`${name}: admin passes the gate (200; the TEST admin has no Microsoft connection)`, r.status === 200)
}
// the real cron path: exactly the job's command (Vault secret), on Saturday → nothing to do
const before = (await sql(`select (select count(*) from invoice_mail_outbox)::int o, (select count(*) from invoice_mail_runs)::int r`)).body[0]
const cmd = (await sql(`select command from cron.job where jobname = 'r70-invoice-mail-tick'`)).body[0].command
const req = await sql(cmd.trim().replace(/;$/, '') + ' as id')
const id = req.body[0]?.id
let resp = null
for (let k = 0; k < 30 && !resp; k++) { await new Promise((res) => setTimeout(res, 2000)); resp = (await sql(`select status_code, content from net._http_response where id = ${id}`)).body[0] ?? null }
check('the cron command (pg_net + Vault secret) reaches the function → 200', resp?.status_code === 200, JSON.stringify(resp))
const tj = JSON.parse(resp?.content ?? '{}')
check('… Saturday: queue untouched, no monthly run', tj.ok && tj.queue?.sent === 0 && tj.monthly?.started === false, resp?.content)
const after = (await sql(`select (select count(*) from invoice_mail_outbox)::int o, (select count(*) from invoice_mail_runs)::int r`)).body[0]
check('… nothing written', JSON.stringify(before) === JSON.stringify(after))
const job = (await sql(`select schedule, active from cron.job where jobname = 'r70-invoice-mail-tick'`)).body[0]
check('cron job: */10 5-15 * * 0-4, active', job.schedule === '*/10 5-15 * * 0-4' && job.active, JSON.stringify(job))

// RLS by REST
const tables = ['invoice_mail_settings', 'invoice_mail_runs', 'invoice_candidates', 'invoice_forwards', 'invoice_mail_outbox']
for (const t of tables) {
  const a = await A.client.from(t).select('*').limit(1)
  check(`${t}: admin can read`, !a.error, a.error?.message)
  for (const [lbl, u] of [['מנהלה', M], ['recruiter', R]]) {
    const x = await u.client.from(t).select('*').limit(5)
    check(`${t}: ${lbl} reads nothing`, !!x.error || x.data.length === 0)
  }
  const an = await anon().from(t).select('*').limit(1)
  check(`${t}: anon reads nothing`, !!an.error || an.data.length === 0)
}
const w1 = await A.client.from('invoice_mail_settings').update({ paperless_inbox: 'a@mail.paperless.tax' }).eq('singleton', true).select('id')
check('admin cannot write settings by REST (server only)', !!w1.error || w1.data.length === 0)
const w2 = await A.client.from('invoice_forwards').insert({ movement_id: '00000000-0000-0000-0000-000000000000', message_id: 'x', to_address: 'a@mail.paperless.tax', graph_status: 'sent' })
check('admin cannot insert a forward by REST', !!w2.error)
const w3 = await A.client.from('invoice_mail_outbox').insert({ kind: 'missing_list', month: '2025-03', trigger: 'manual', to_address: 'oren@banani-hr.com', subject: 'x', html: 'x', status: 'queued' })
check('admin cannot queue a message by REST', !!w3.error)
summary()
