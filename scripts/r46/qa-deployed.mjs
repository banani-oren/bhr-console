// Repair 46 QA — the DEPLOYED functions + REST/RPC access by role. No real e-mail is ever sent (the test admin has no Outlook connection).
import { svc, signIn, makeDeal, state, anon, URL_, env } from './lib.mjs'
let fails = 0
const check = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
const adm = await signIn('admin'), ad2 = await signIn('administration'), rec = await signIn('recruiter'), an = { client: anon() }
const fn = (name, token, body, method = 'POST') => fetch(`${URL_}/functions/v1/${name}`, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', apikey: env.VITE_SUPABASE_ANON_KEY, ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined })
const d = await makeDeal({ label: 'DEPLOYED', fake: true })
const evId = d.events[1].id

console.log('— functions: role gates —')
for (const name of ['ms-oauth-start', 'send-billing-email', 'release-paperless-issue']) {
  const out = []
  for (const [n, c] of [['administration', ad2], ['recruiter', rec]]) out.push(n + ':' + (await fn(name, c.token, { event_id: evId, confirmed: true, to: ['a@b.co'], body: 'x', report_pdf_b64: 'x' })).status)
  const un = await fn(name, null, {})
  check(`${name}: administration + recruiter → 403`, out.every((o) => o.endsWith(':403')), out.join(','))
  check(`${name}: no session → 401`, un.status === 401, String(un.status))
}
console.log('— ms-oauth-start (admin, deployed) —')
{
  const r = await fn('ms-oauth-start', adm.token, {})
  const j = await r.json()
  const u = new URL(j.url ?? 'https://x'), q = u.searchParams
  check('admin gets a Microsoft URL', r.status === 200 && j.ok === true && u.hostname === 'login.microsoftonline.com', JSON.stringify(j).slice(0, 80))
  check('tenant = BANANI HR tenant, client = "BHR Console - Mail" app', u.pathname === `/${env.MS_TENANT_ID}/oauth2/v2.0/authorize` && q.get('client_id') === env.MS_CLIENT_ID, 'tenant/client mismatch')
  check('redirect_uri = the ms-oauth-callback function', q.get('redirect_uri') === 'https://szunbwkmldepkwpxojma.supabase.co/functions/v1/ms-oauth-callback')
  check('scopes, PKCE S256, select_account, login_hint, state', q.get('scope') === 'offline_access Mail.Send User.Read' && q.get('code_challenge_method') === 'S256' && !!q.get('code_challenge') && q.get('prompt') === 'select_account' && q.get('login_hint') === 'oren@banani-hr.com' && (q.get('state') ?? '').length > 60)
  check('URL carries no client secret', !/secret/i.test(j.url ?? ''))
}
console.log('— ms-oauth-callback (public, deployed) —')
{
  const r = await fn('ms-oauth-callback?code=abc&state=tampered', null, null, 'GET')
  check('no JWT needed (verify_jwt=false); bad state → 302 to /profile?outlook=error&reason=state', r.status === 302 && r.headers.get('location') === 'https://app.banani-hr.com/profile?outlook=error&reason=state', r.status + ' ' + r.headers.get('location'))
  const r2 = await fn('ms-oauth-callback?error=access_denied', null, null, 'GET')
  check('Microsoft error with no state → still state error, nothing stored', r2.headers.get('location')?.includes('reason=state'))
}
console.log('— send-billing-email (admin, NOT connected → refused before any e-mail) —')
{
  const r = await fn('send-billing-email', adm.token, { event_id: evId, to: ['test-r46-client@example.com'], body: 'x [TEST-R46]', report_pdf_b64: Buffer.from('%PDF-1.4\n').toString('base64') })
  const j = await r.json()
  check('admin without an Outlook connection → not_connected (or no_pdf) — never sends', j.ok === false && ['not_connected', 'no_pdf'].includes(j.code), JSON.stringify(j))
}

console.log('— REST / RPC access by role —')
const roles = [['admin', adm], ['administration', ad2], ['recruiter', rec], ['anon', an]]
// make sure there is a connection row to try to read
await svc.from('ms_mail_connections').upsert({ profile_id: state().users.admin.id, ms_upn: 'oren@banani-hr.com', refresh_token_enc: 'ENCRYPTED-PLACEHOLDER-R46', last_error: null })
for (const [n, c] of roles) {
  const sel = await c.client.from('ms_mail_connections').select('*')
  check(`${n}: SELECT ms_mail_connections → no rows / denied (tokens unreadable)`, !!sel.error || (sel.data ?? []).length === 0, JSON.stringify(sel.data))
  const sel2 = await c.client.from('ms_mail_connections').select('refresh_token_enc').limit(1)
  check(`${n}: SELECT refresh_token_enc → none`, !!sel2.error || (sel2.data ?? []).length === 0)
  const ins = await c.client.from('ms_mail_connections').insert({ profile_id: state().users[n]?.id ?? '00000000-0000-0000-0000-000000000000', refresh_token_enc: 'x' })
  check(`${n}: INSERT ms_mail_connections → denied`, !!ins.error)
  const upd = await c.client.from('ms_mail_connections').update({ ms_upn: 'evil@x.y' }).eq('profile_id', state().users.admin.id).select()
  check(`${n}: UPDATE ms_mail_connections → denied / 0 rows`, !!upd.error || (upd.data ?? []).length === 0)
}
const row = (await svc.from('ms_mail_connections').select('ms_upn').eq('profile_id', state().users.admin.id).single()).data
check('  placeholder row was not modified by anyone', row.ms_upn === 'oren@banani-hr.com')
for (const [n, c] of roles) {
  const r = await c.client.rpc('get_my_mail_connection')
  if (n === 'admin') check('admin: get_my_mail_connection → ONLY {connected, ms_upn, connected_at, last_error}', !r.error && JSON.stringify(Object.keys(r.data).sort()) === JSON.stringify(['connected', 'connected_at', 'last_error', 'ms_upn']) && r.data.connected === true, JSON.stringify(r))
  else check(`${n}: get_my_mail_connection → denied`, !!r.error)
}
// billing_event_emails
await svc.from('billing_event_emails').insert({ billing_event_id: evId, client_id: d.clientId, to_emails: ['x@y.zz'], subject: 's', body: '[TEST-R46] b', graph_status: 'sent' })
for (const [n, c] of roles) {
  const r = await c.client.from('billing_event_emails').select('id')
  if (n === 'admin') check('admin: SELECT billing_event_emails works', !r.error && r.data.length >= 1)
  else check(`${n}: SELECT billing_event_emails → none / denied`, !!r.error || r.data.length === 0)
  const i = await c.client.from('billing_event_emails').insert({ billing_event_id: evId, to_emails: ['x@y.zz'], subject: 's', body: 'b', graph_status: 'sent' })
  check(`${n}: INSERT billing_event_emails → denied (service role only)`, !!i.error)
}
await svc.from('ms_mail_connections').delete().eq('profile_id', state().users.admin.id)
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exit(fails ? 1 : 0)
