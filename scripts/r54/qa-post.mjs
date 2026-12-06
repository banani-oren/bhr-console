// Repair 54 QA, phase 2 (after the UI deactivated A): DB state, checksums, audit row, A's OLD token is useless,
// login refused, banned recovery link, impersonate / invite / delete refusals.
import { createClient } from '@supabase/supabase-js'
import { sql, state, saveState, signIn, check, done, fn, anon, svc, URL_, env } from './lib.mjs'
const s = state()
const { A, B, admin: AD } = s.users
const q1 = async (query) => (await sql(query)).body

const [p] = await q1(`select status, deactivated_at is not null has_at, deactivated_by from profiles where id='${A.id}'`)
check("A: status='inactive', deactivated_at set, deactivated_by = the admin", p.status === 'inactive' && p.has_at && p.deactivated_by === AD.id, p)
const [au] = await q1(`select banned_until > now() + interval '50 years' banned, (select count(*) from auth.sessions where user_id='${A.id}') sessions, (select count(*) from auth.refresh_tokens where user_id='${A.id}' and not revoked) live_refresh from auth.users where id='${A.id}'`)
check('A banned (≈100 years), 0 sessions, 0 live refresh tokens', au.banned && Number(au.sessions) === 0 && Number(au.live_refresh) === 0, au)
const tx = await q1(`select id, service_lead from transactions where id in ('${s.tx.P}','${s.tx.W}')`)
const lead = Object.fromEntries(tx.map((t) => [t.id, t.service_lead]))
check('only P moved to B; W still led by A', lead[s.tx.P] === B.name && lead[s.tx.W] === A.name, lead)
const cs = (await sql(`select
  (select md5(string_agg(t::text, ',' order by id)) from attendance_log t where profile_id='${A.id}') att,
  (select md5(string_agg(t::text, ',' order by id)) from attendance_edit_requests t where profile_id='${A.id}') req,
  (select md5(string_agg(t::text, ',' order by id)) from hours_log t where profile_id='${A.id}') hrs,
  (select md5(string_agg(t::text, ',' order by id)) from billing_events t where transaction_id in ('${s.tx.P}','${s.tx.W}')) ev,
  (select md5(string_agg(t::text, ',' order by id)) from transactions t where id='${s.tx.W}') w`)).body[0]
for (const k of ['att', 'req', 'hrs', 'ev', 'w']) check(`checksum unchanged: ${k}`, cs[k] === s.checksumsBefore[k], { before: s.checksumsBefore[k], after: cs[k] })
const aud = await q1(`select actor_id, changes from audit_log where table_name='transactions' and row_id='${s.tx.P}' and action='update' order by id desc limit 1`)
check('audit_log: service_lead A → B on P, by the admin', aud[0]?.actor_id === AD.id && aud[0]?.changes?.service_lead?.old === A.name && aud[0]?.changes?.service_lead?.new === B.name, aud[0])
const evAud = await q1(`select count(*) n from audit_log where table_name='billing_events' and parent_id in ('${s.tx.P}','${s.tx.W}') and occurred_at > now() - interval '30 minutes' and action <> 'insert'`)
check('no billing_events change logged for P/W', Number(evAud[0].n) === 0, evAud)

// A's OLD access token (captured before deactivation)
const old = createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${s.aTokens.access}` } } })
for (const t of ['attendance_log', 'hours_log', 'attendance_edit_requests', 'client_time_log_permissions', 'attendance_absences', 'attendance_month_approvals', 'suppliers', 'service_types', 'team_members', 'il_non_working_days', 'transactions', 'billing_events', 'clients']) {
  const { data, error } = await old.from(t).select('*').limit(5)
  check(`old token: REST read ${t} → 0 rows`, !error ? (data ?? []).length === 0 : true, error?.message ?? (data ?? []).length)
}
const { data: md } = await old.rpc('my_deals'); check('old token: my_deals → 0 rows', (md ?? []).length === 0, md)
const { data: tl } = await old.rpc('my_time_log_clients'); check('old token: my_time_log_clients → 0 rows', (tl ?? []).length === 0, tl)
const { data: me } = await old.from('profiles').select('id, status')
check('old token: own profile still readable (by design) and says inactive', (me ?? []).length === 1 && me[0].status === 'inactive', me)
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const w1 = await old.from('attendance_log').insert({ profile_id: A.id, action: 'check_in', logged_at: new Date().toISOString() })
check('old token: attendance insert rejected', !!w1.error, w1.error?.message)
const w2 = await old.from('hours_log').insert({ profile_id: A.id, client_id: s.client, client_name: 'x', visit_date: today, hours: 1 })
check('old token: hours insert rejected', !!w2.error, w2.error?.message)
const w3 = await old.from('attendance_edit_requests').insert({ attendance_log_id: '00000000-0000-0000-0000-000000000000', profile_id: A.id, proposed_logged_at: new Date().toISOString(), reason: 'x' })
check('old token: edit-request insert rejected', !!w3.error, w3.error?.message)
const w4 = await old.rpc('save_transaction_with_events', { p_mode: 'update', p_id: s.tx.W, p_payload: { service_lead: A.name, notes: 'hack' }, p_events: [], p_flip_to_bill: false, p_work_end_date: null })
check('old token: save_transaction_with_events rejected (inactive-writer guard)', !!w4.error, w4.error?.message)
const w5 = await old.rpc('approve_attendance_month', { p_month: today.slice(0, 8) + '01' })
check('old token: approve_attendance_month rejected', !!w5.error, w5.error?.message)
const w6 = await old.from('profiles').update({ full_name: 'hack' }).eq('id', A.id).select('id')
check('old token: own profile update rejected / 0 rows', !!w6.error || (w6.data ?? []).length === 0, w6.error?.message)
const [wchk] = await q1(`select notes, service_lead from transactions where id='${s.tx.W}'`)
check('W untouched by the attempts', wchk.notes !== 'hack' && wchk.service_lead === A.name, wchk)
const e1 = await fn('recruiter-save-deal', s.aTokens.access, { mode: 'update', id: s.tx.W, payload: {} })
check('old token: recruiter-save-deal refused', e1.status === 401 || e1.status === 403, e1.status)
const e2 = await fn('my-bonus-overview', s.aTokens.access, {})
check('old token: my-bonus-overview refused', e2.status === 401 || e2.status === 403, e2.status)
const rf = await anon().auth.refreshSession({ refresh_token: s.aTokens.refresh })
check('old refresh token no longer works', !!rf.error && !rf.data?.session, rf.error?.message)

// login refused
const li = await anon().auth.signInWithPassword({ email: A.email, password: A.password })
check('A sign-in refused with user_banned', !!li.error && (li.error.code === 'user_banned' || /banned/i.test(li.error.message)), { code: li.error?.code, msg: li.error?.message })
// banned recovery link (throwaway user; no e-mail is sent by generateLink)
const gl = await svc.auth.admin.generateLink({ type: 'recovery', email: A.email, options: { redirectTo: 'https://app.banani-hr.com/set-password' } })
if (gl.error) check('recovery link for a banned user: generateLink refuses', true, gl.error.message)
else {
  const r = await fetch(gl.data.properties.action_link, { redirect: 'manual' })
  const loc = r.headers.get('location') ?? ''
  check('banned recovery link redirects with error_code=user_banned (→ /login message)', /user_banned/.test(loc) || /banned/i.test(loc), loc.replace(/access_token=[^&]+/, 'access_token=…'))
}

// refusals
const ad = await signIn('admin')
const i1 = await fn('impersonate-user', ad.token, { target_user_id: A.id })
check('impersonate A → refused "משתמש לא פעיל"', i1.status === 409 && i1.json?.error === 'משתמש לא פעיל', i1)
const i2 = await fn('invite-user', ad.token, { email: A.email, full_name: 'x', role: 'recruiter' })
check('invite A\'s e-mail → inactive_user_exists + Hebrew message', i2.status === 409 && i2.json?.code === 'inactive_user_exists' && i2.json?.error === 'קיים משתמש לא פעיל עם כתובת זו — ניתן להפעיל אותו מחדש מרשימת הלא פעילים.', i2)
const [cnt] = await q1(`select count(*) n from profiles where lower(email)=lower('${A.email}')`)
check('still exactly one profile for that e-mail', Number(cnt.n) === 1)
const d1 = await fn('delete-user', ad.token, { user_id: A.id })
check('delete A (inactive, has records) → 409', d1.status === 409, d1.status)
const again = await fn('set-user-active', ad.token, { user_id: A.id, active: false })
check('deactivating again is a no-op (unchanged)', again.status === 200 && again.json?.unchanged === true, again)
const { data: lp } = await ad.client.rpc('list_profiles_for_attendance')
const idxA = (lp ?? []).findIndex((x) => x.id === A.id), firstInactive = (lp ?? []).findIndex((x) => x.status === 'inactive')
check('list_profiles_for_attendance: A present with status inactive, after every active profile', idxA >= 0 && lp[idxA].status === 'inactive' && firstInactive === idxA && lp.slice(idxA).every((x) => x.status === 'inactive'), lp?.map((x) => x.status))
saveState(s)
done()
