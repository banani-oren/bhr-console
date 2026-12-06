// Repair 54 — the ONE real-user change (Oren 2026-12-06: "נדיה לא עובדת כבר… תנתק את היוזר שלה").
// Deactivates נדיה צימרמן through the SAME edge function the UI uses (set-user-active), no reassignment.
// The caller is a throwaway [TEST-R54] admin (never authenticate as a real user); it is deleted at the end.
// Gates (stop + report, change nothing): name must match exactly one profile; she must lead 0 OPEN deals.
import { svc, sql, saveState, signIn, check, done, fn, env, URL_, TAG } from './lib.mjs'
import { launch } from './cdp.mjs'
const NAME = 'נדיה צימרמן'
const q1 = async (q) => { const r = await sql(q); if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body }

const exact = await q1(`select id, full_name, email, role, status from profiles where bhr_norm_lead(full_name) = bhr_norm_lead('${NAME}')`)
const fuzzy = await q1(`select id, full_name from profiles where full_name ilike '%נדיה%'`)
if (exact.length !== 1 || fuzzy.length !== 1) { console.log('STOP — name match is not unique', JSON.stringify({ exact, fuzzy })); process.exit(2) }
const N = exact[0]
console.log('target', N.id, N.full_name, N.role, N.status)
if (N.status !== 'active') { console.log('STOP — already', N.status); process.exit(2) }

const sumCS = () => q1(`select
  (select count(*)||':'||coalesce(md5(string_agg(t::text, ',' order by id)),'-') from attendance_log t where profile_id='${N.id}') att,
  (select count(*)||':'||coalesce(md5(string_agg(t::text, ',' order by id)),'-') from attendance_edit_requests t where profile_id='${N.id}' or reviewed_by='${N.id}') req,
  (select count(*)||':'||coalesce(md5(string_agg(t::text, ',' order by id)),'-') from attendance_absences t where profile_id='${N.id}') abs,
  (select count(*)||':'||coalesce(md5(string_agg(t::text, ',' order by id)),'-') from attendance_month_approvals t where profile_id='${N.id}') appr,
  (select count(*)||':'||coalesce(md5(string_agg(t::text, ',' order by id)),'-') from hours_log t where profile_id='${N.id}') hrs,
  (select count(*)||':'||coalesce(md5(string_agg(t::text, ',' order by id)),'-') from transactions t where bhr_norm_lead(service_lead)=bhr_norm_lead('${NAME}') or created_by='${N.id}' or approved_by='${N.id}') deals,
  (select count(*)||':'||coalesce(md5(string_agg(e::text, ',' order by e.id)),'-') from billing_events e join transactions t on t.id=e.transaction_id where bhr_norm_lead(t.service_lead)=bhr_norm_lead('${NAME}')) events`).then((r) => r[0])

// throwaway admin
const email = 'test-r54-nadia-op@example.com'
const password = 'R54-' + Math.random().toString(36).slice(2) + 'Aa1!'
const { data: cu, error: ce } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} מפעיל`, role: 'admin' } })
if (ce) throw new Error(ce.message)
const OP = { id: cu.user.id, email, password, name: `${TAG} מפעיל`, role: 'admin' }
await q1(`insert into profiles (id, full_name, email, role, password_set, status) values ('${OP.id}', '${OP.name}', '${email}', 'admin', true, 'active') on conflict (id) do update set role='admin', status='active', password_set=true`)
saveState({ users: { admin: OP } })
const removeOp = async () => {
  await q1(`delete from profiles where id='${OP.id}'`)
  const r = await fetch(`${URL_}/auth/v1/admin/users/${OP.id}`, { method: 'DELETE', headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } })
  const [left] = await q1(`select (select count(*) from profiles where id='${OP.id}') p, (select count(*) from auth.users where id='${OP.id}') u`)
  console.log('throwaway admin removed', r.status, JSON.stringify(left))
}
try {
  const ad = await signIn('admin')
  const { data: sum, error } = await ad.client.rpc('user_offboarding_summary', { p_user_id: N.id })
  if (error) throw new Error('summary ' + error.message)
  console.log('summary', JSON.stringify({ open: sum.open_deals.length, unbilled: sum.unbilled_hours, pending: sum.pending_edit_requests, counts: sum.record_counts }))
  if (sum.open_deals.length) { console.log('STOP — she leads OPEN deals; Oren decides:', JSON.stringify(sum.open_deals)); await removeOp(); process.exit(3) }

  const before = await sumCS()
  console.log('before', JSON.stringify(before))
  const r = await fn('set-user-active', ad.token, { user_id: N.id, active: false })
  check('set-user-active (no reassign) → ok', r.status === 200 && r.json?.ok === true && r.json?.active === false, r)
  console.log('response', JSON.stringify(r.json))

  const [p] = await q1(`select status, deactivated_at, role from profiles where id='${N.id}'`)
  check("status='inactive', deactivated_at set, role unchanged", p.status === 'inactive' && !!p.deactivated_at && p.role === N.role, p)
  const [au] = await q1(`select banned_until, banned_until > now() + interval '50 years' banned, (select count(*) from auth.sessions where user_id='${N.id}') sessions, (select count(*) from auth.refresh_tokens where user_id='${N.id}' and not revoked) live_refresh from auth.users where id='${N.id}'`)
  check('banned (≈100 years), 0 sessions, 0 live refresh tokens', au.banned && Number(au.sessions) === 0 && Number(au.live_refresh) === 0, au)
  const after = await sumCS()
  console.log('after ', JSON.stringify(after))
  for (const k of Object.keys(before)) check(`unchanged: ${k} (${before[k].split(':')[0]} rows)`, before[k] === after[k], { before: before[k], after: after[k] })
  const { data: lp } = await ad.client.rpc('list_profiles_for_attendance')
  const me = (lp ?? []).find((x) => x.id === N.id)
  check('list_profiles_for_attendance: present, status inactive', me?.status === 'inactive', me)

  // live UI: the /attendance report picker
  const pg = await launch('admin', 1440)
  await pg.nav('https://app.banani-hr.com/attendance', 6000); await pg.closePopups(); await pg.sleep(600)
  const r0 = JSON.parse(await pg.ev(`(()=>{const e=document.querySelectorAll('[data-testid=report-filters] [role=combobox]')[0];const b=e.getBoundingClientRect();return JSON.stringify({x:b.x+b.width/2,y:b.y+b.height/2})})()`))
  for (const type of ['mousePressed', 'mouseReleased']) await pg.send('Input.dispatchMouseEvent', { type, x: r0.x, y: r0.y, button: 'left', clickCount: 1 })
  await pg.sleep(700)
  const opts = await pg.ev(`[...document.querySelectorAll('[role=option]')].map(x=>x.innerText.trim())`)
  check('attendance report picker shows "נדיה צימרמן (לא פעיל)"', opts.includes(`${NAME} (לא פעיל)`) && !opts.includes(NAME), opts.filter((o) => o.includes('נדיה')))
  await pg.shot('20-attendance-picker-nadia')
  pg.close()
} finally {
  await removeOp()
  const [nd] = await q1(`select status, deactivated_at, deactivated_by from profiles where id='${N.id}'`)
  console.log('after removing the throwaway admin:', JSON.stringify(nd))
}
done()
