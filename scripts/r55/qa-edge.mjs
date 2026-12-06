// Repair 55 QA — DB + Edge Function against the REAL DB with [TEST-R55] data only.
// RLS of attendance_fill_links by REST for every role (incl. anon), create_attendance_fill_link rules, and the DEPLOYED
// attendance-fill function: load payload, confinement, validations, approve gate, used/expired/revoked/random tokens,
// deactivated profile. (The rate limit is exercised separately in qa-rate.mjs — it blocks this IP for a minute.)
import { randomBytes, createHash } from 'node:crypto'
import { svc, sql, state, saveState, signIn, anon, check, done, env, URL_, TAG } from './lib.mjs'
const s = state()
const { admin: A, R, M, N } = s.users
const tok = () => randomBytes(32).toString('base64url')
const hash = (t) => createHash('sha256').update(t).digest('hex')
const FN = `${URL_}/functions/v1/attendance-fill`
const call = async (action, token, changes) => {
  const r = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', apikey: env.VITE_SUPABASE_ANON_KEY }, body: JSON.stringify({ action, token, changes }) })
  return { status: r.status, j: await r.json().catch(() => null) }
}
const q1 = async (q) => (await sql(q)).body
const iso = (d, hm) => { const [h, m] = hm.split(':').map(Number); return new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), h - 2, m)).toISOString() } // Nov/Oct 2026 = UTC+2

const admin = await signIn('admin'); const rec = await signIn('R'); const adm2 = await signIn('M')
const create = (client, pid, month, h) => client.rpc('create_attendance_fill_link', { p_profile_id: pid, p_month: month, p_token_hash: h })

// ── 1. creation rules ──
const tR = tok()
let r = await create(admin.client, R.id, '2026-11-01', hash(tR))
check('admin creates a link for R / November', !r.error && !!r.data?.expires_at, r.error?.message)
const row = (await q1(`select * from attendance_fill_links where profile_id='${R.id}' and month='2026-11-01'`))[0]
check('expires_at = created_at + 7 days', new Date(row.expires_at) - new Date(row.created_at) === 7 * 86400000, row)
check('created_by = the admin', row.created_by === A.id)
check('stored token_hash = sha256(token), 64 hex', row.token_hash === hash(tR))
const raw = await q1(`select count(*)::int n from attendance_fill_links l where l::text like '%${tR}%'`)
check('raw token is NOT stored anywhere in the row', raw[0].n === 0)
const ap = (await q1(`select status, requested_by from attendance_month_approvals where profile_id='${R.id}' and month='2026-11-01'`))[0]
check('creating the link requested approval (status requested — strip "ממתין לאישור")', ap?.status === 'requested' && ap.requested_by === A.id, ap)
r = await create(rec.client, R.id, '2026-11-01', hash(tok()))
check('recruiter cannot create a link', !!r.error && /רק מנהל/.test(r.error.message), r.error?.message)
r = await create(adm2.client, R.id, '2026-11-01', hash(tok()))
check('מנהלה cannot create a link', !!r.error, r.error?.message)
r = await create(admin.client, R.id, '2026-12-01', hash(tok()))
check('current month refused (Repair 53 rule)', r.error?.message === 'ניתן לשלוח לאישור רק חודש שהסתיים', r.error?.message)
r = await anon().rpc('create_attendance_fill_link', { p_profile_id: R.id, p_month: '2026-11-01', p_token_hash: hash(tok()) })
check('anon cannot create a link', !!r.error, r.error)

// ── 2. RLS by REST ──
const sel = async (c) => c.from('attendance_fill_links').select('id').eq('profile_id', R.id)
check('admin SELECT sees the link', ((await sel(admin.client)).data ?? []).length === 1)
for (const [n, c] of [['recruiter (R herself)', rec.client], ['מנהלה', adm2.client], ['anon', anon()]]) {
  const x = await sel(c)
  check(`${n} SELECT → nothing`, (x.data ?? []).length === 0, x)
  const ins = await c.from('attendance_fill_links').insert({ profile_id: R.id, month: '2026-11-01', token_hash: hash(tok()) })
  check(`${n} INSERT refused`, !!ins.error, ins)
  const up = await c.from('attendance_fill_links').update({ revoked_at: new Date().toISOString() }).eq('id', row.id).select('id')
  check(`${n} UPDATE changes nothing`, !!up.error || (up.data ?? []).length === 0, up)
}
const del = await admin.client.from('attendance_fill_links').delete().eq('id', row.id).select('id')
check('admin DELETE refused (no grant)', !!del.error || (del.data ?? []).length === 0, del)
const tamper = await admin.client.from('attendance_fill_links').update({ expires_at: '2030-01-01T00:00:00Z' }).eq('id', row.id).select('id')
check('admin cannot extend / tamper (guard: only revoke)', !!tamper.error && /ניתן רק לבטל/.test(tamper.error.message), tamper)
check('rate table closed to clients', !!(await rec.client.from('attendance_fill_rate').select('*')).error || ((await rec.client.from('attendance_fill_rate').select('*')).data ?? []).length === 0)
const rpcDirect = await rec.client.rpc('bhr_fill_link_open', { p_hash: hash(tR) })
check('bhr_fill_link_* not callable by a signed-in user', !!rpcDirect.error, rpcDirect)
const rpcAnon = await anon().rpc('bhr_fill_link_write', { p_hash: hash(tR), p_op: { op: 'clear_absence', date: '2026-11-05' } })
check('bhr_fill_link_write not callable by anon', !!rpcAnon.error, rpcAnon)

// ── 3. load ──
let L = await call('load', tR)
check('load ok', L.j?.ok === true, L.j)
check('load keys = ok, first_name, month, days, totals, bonus, computed_at', JSON.stringify(Object.keys(L.j).sort()) === JSON.stringify(['bonus', 'computed_at', 'days', 'first_name', 'month', 'ok', 'totals']), Object.keys(L.j))
check('first name only', L.j.first_name === TAG, L.j.first_name)
check('month 2026-11, 30 days', L.j.month === '2026-11' && L.j.days.length === 30)
const txt = JSON.stringify(L.j)
check('no profile id / other ids in the payload', !txt.includes(R.id) && !txt.includes(A.id) && !txt.includes(s.tx) && !txt.includes(s.client))
check('no money fields besides the bonus', !/amount|net_invoice|salary|income|supplier|tier|min"/i.test(txt), txt.match(/amount|net_invoice|salary|income|supplier|tier/gi))
check('bonus block: 700, one deal (client · משרה 5501 · candidate), deal id replaced', L.j.bonus?.bonus === 700 && L.j.bonus.deals.length === 1 && L.j.bonus.deals[0].deal_id === 'd1' && L.j.bonus.deals[0].position_number === '5501', L.j.bonus)
const T = L.j.totals
// 04/11 (check-in only) is both missing and open — TS model and bhr_attendance_month_check agree
check('totals: missing 3 (03, 04-open, 10), open 1, vacation 1', T.missingDays === 3 && T.openPairs === 1 && T.vacation === 1, T)
const d4 = L.j.days.find((d) => d.date === '2026-11-04')
check('04/11 open pair, entry rows carry no profile id', d4.status === 'open_pair' && d4.pairs[0].inEntry.profile_id === '')
let oc = (await q1(`select open_count, last_opened_at from attendance_fill_links where id='${row.id}'`))[0]
check('open_count = 1, last_opened_at set', oc.open_count === 1 && !!oc.last_opened_at, oc)

// ── 4. save: validations + confinement ──
const save = (op) => call('save', tR, op)
let w = await save({ op: 'add_pair', date: '2026-11-03', in: iso('2026-11-03', '10:00'), out: iso('2026-11-03', '09:00'), note: null })
check('check-out before check-in refused', w.j?.ok === false && w.j.error === 'שעת היציאה חייבת להיות אחרי שעת הכניסה', w.j)
w = await save({ op: 'add_pair', date: '2026-11-03', in: new Date(Date.now() + 3600e3).toISOString(), out: new Date(Date.now() + 7200e3).toISOString(), note: null })
check('future time refused', w.j?.ok === false && w.j.error === 'לא ניתן לדווח שעה עתידית', w.j)
w = await save({ op: 'add_pair', date: '2026-10-01', in: iso('2026-10-01', '09:00'), out: iso('2026-10-01', '12:00'), note: null })
check('a day in another month refused', w.j?.ok === false && w.j.error === 'התאריך מחוץ לחודש הדוח', w.j)
w = await save({ op: 'set_absence', date: '2026-10-04', kind: 'sick', note: null })
check('absence in another month refused', w.j?.ok === false && w.j.error === 'התאריך מחוץ לחודש הדוח', w.j)
const nIds = await q1(`select id, action, work_date::text from attendance_log where profile_id='${N.id}' order by logged_at`)
const nOct = nIds.find((x) => x.work_date === '2026-10-01' && x.action === 'check_in')
const nNov = nIds.find((x) => x.work_date === '2026-11-01' && x.action === 'check_in')
w = await save({ op: 'delete_pair', in_id: nNov.id, out_id: null })
check("another profile's row refused (R's link → N's row)", w.j?.ok === false && w.j.error === 'הדיווח לא נמצא', w.j)
w = await save({ op: 'edit_pair', in_id: nOct.id, out_id: null, in: iso('2026-10-01', '08:00'), out: null, note: null })
check("another profile + month refused", w.j?.ok === false && w.j.error === 'הדיווח לא נמצא', w.j)
check("N's rows untouched", (await q1(`select count(*)::int n from attendance_log where profile_id='${N.id}'`))[0].n === nIds.length)
w = await save({ op: 'set_absence', date: '2026-11-08', kind: 'vacation', note: null })
check('absence on a Sunday with reports refused (has report)', w.j?.ok === false && /דיווח נוכחות/.test(w.j.error), w.j)
w = await save({ op: 'set_absence', date: '2026-11-06', kind: 'vacation', note: null })
check('absence on a Friday refused', w.j?.ok === false && /יום עבודה/.test(w.j.error), w.j)
w = await save({ op: 'set_absence', date: '2026-11-03', kind: 'sick', note: 'x'.repeat(251) })
check('note > 250 refused', w.j?.ok === false && /250/.test(w.j.error), w.j)
w = await save({ op: 'drop_table' })
check('unknown op refused', w.j?.ok === false && w.j.error === 'פעולה לא מוכרת', w.j)

// valid writes
w = await save({ op: 'set_absence', date: '2026-11-03', kind: 'sick', note: `${TAG} מחלה` })
check('set absence on a missing workday → fresh model, missing 2', w.j?.ok === true && w.j.totals.missingDays === 2 && w.j.totals.sick === 1, w.j?.totals ?? w.j)
w = await save({ op: 'set_absence', date: '2026-11-03', kind: 'vacation', note: null })
check('change absence kind', w.j?.ok === true && w.j.days.find((d) => d.date === '2026-11-03').absence.kind === 'vacation')
w = await save({ op: 'clear_absence', date: '2026-11-03' })
check('clear absence → missing 3 again', w.j?.ok === true && w.j.totals.missingDays === 3, w.j?.totals)
w = await save({ op: 'add_pair', date: '2026-11-10', in: iso('2026-11-10', '09:00'), out: iso('2026-11-10', '13:30'), note: `${TAG} added` })
check('add pair on 10/11 → present, 4.5h', w.j?.ok === true && w.j.days.find((d) => d.date === '2026-11-10').hours === 4.5, w.j?.days?.find((d) => d.date === '2026-11-10'))
const open = w.j.days.find((d) => d.date === '2026-11-04').pairs[0]
w = await save({ op: 'edit_pair', in_id: open.inEntry.id, out_id: null, in: iso('2026-11-04', '09:00'), out: iso('2026-11-04', '16:00'), note: `${TAG} fixed` })
check('fix the open pair (add check-out) → open 0', w.j?.ok === true && w.j.totals.openPairs === 0, w.j?.totals)
const added = w.j.days.find((d) => d.date === '2026-11-10').pairs[0]
w = await save({ op: 'delete_pair', in_id: added.inEntry.id, out_id: added.outEntry.id })
check('delete a pair → 10/11 missing again', w.j?.ok === true && w.j.days.find((d) => d.date === '2026-11-10').status === 'missing')
oc = (await q1(`select open_count from attendance_fill_links where id='${row.id}'`))[0]
check('saves do not count as opens (open_count still 1)', oc.open_count === 1, oc)

// ── 5. approve gate ──
let a = await call('approve', tR)
check('approve blocked while 03/11 + 10/11 missing', a.j?.ok === false && a.j.error === 'לא ניתן לאשר את הדוח — חסר דיווח בימים: 03/11, 10/11', a.j)
await save({ op: 'set_absence', date: '2026-11-03', kind: 'vacation', note: null })
w = await save({ op: 'set_absence', date: '2026-11-10', kind: 'unexcused', note: `${TAG}` })
check('month complete', w.j?.totals.missingDays === 0 && w.j.totals.openPairs === 0)
a = await call('approve', tR)
check('approve passes', a.j?.ok === true && !!a.j.approved_at, a.j)
const apr = (await q1(`select status, approved_at, approved_snapshot from attendance_month_approvals where profile_id='${R.id}' and month='2026-11-01'`))[0]
check('approval row approved, snapshot via fill_link + name', apr.status === 'approved' && apr.approved_snapshot.via === 'fill_link' && apr.approved_snapshot.approved_by_name === R.name, apr)
check('link used_at set', !!(await q1(`select used_at from attendance_fill_links where id='${row.id}'`))[0].used_at)
for (const act of ['load', 'save', 'approve']) {
  const x = await call(act, tR, act === 'save' ? { op: 'clear_absence', date: '2026-11-03' } : undefined)
  check(`after use: ${act} → "הקישור כבר שומש"`, x.j?.ok === false && x.j.error === 'הקישור כבר שומש', x.j)
}
// the approved month is locked to R in the console too (Repair 52 unchanged)
const lock = await rec.client.from('attendance_absences').delete().eq('profile_id', R.id).eq('work_date', '2026-11-03').select('id')
check('R cannot change the approved month in the console', (lock.data ?? []).length === 0)

// ── 6. audit ──
const aud = await q1(`select table_name, action, actor_name, row_label from audit_log where (parent_id='${R.id}') and occurred_at > now() - interval '30 minutes' order by id`)
const fillRows = aud.filter((x) => x.actor_name === `${R.name} (קישור מילוי)`)
check('audit: attendance_log rows written through the link carry "(קישור מילוי)"', fillRows.filter((x) => x.table_name === 'attendance_log').length === 3, aud)
check('audit: absences rows carry "(קישור מילוי)"', fillRows.filter((x) => x.table_name === 'attendance_absences').length >= 5)
check('audit: approval row update carries "(קישור מילוי)"', fillRows.some((x) => x.table_name === 'attendance_month_approvals' && x.action === 'update'))
check('audit: link create (request) by the admin, not the link', aud.some((x) => x.table_name === 'attendance_month_approvals' && x.action === 'insert' && x.actor_name === A.name))
check('audit rows contain no raw token', (await q1(`select count(*)::int n from audit_log where changes::text like '%${tR}%' or row_label like '%${tR}%'`))[0].n === 0)

// ── 7. deactivated profile N: works; expired; revoked ──
const tN1 = tok()
r = await create(admin.client, N.id, '2026-11-01', hash(tN1))
check('admin creates a link for deactivated N', !r.error, r.error)
L = await call('load', tN1)
check('deactivated N: load works', L.j?.ok === true && L.j.days.length === 30)
check('N has no bonus model → no bonus block', L.j.bonus === null)
w = await call('save', tN1, { op: 'set_absence', date: '2026-11-03', kind: 'vacation', note: null })
check('deactivated N: save works', w.j?.ok === true, w.j)
await sql(`update attendance_fill_links set expires_at = now() - interval '1 minute' where token_hash='${hash(tN1)}'`)
for (const act of ['load', 'save', 'approve']) {
  const x = await call(act, tN1, act === 'save' ? { op: 'clear_absence', date: '2026-11-03' } : undefined)
  check(`expired: ${act} → "הקישור פג תוקף — בקש קישור חדש"`, x.j?.ok === false && x.j.error === 'הקישור פג תוקף — בקש קישור חדש', x.j)
}
const tN2 = tok(); await create(admin.client, N.id, '2026-11-01', hash(tN2))
const tN3 = tok(); await create(admin.client, N.id, '2026-11-01', hash(tN3))
let x = await call('load', tN2)
check('a new link revokes the previous one → "הקישור בוטל"', x.j?.ok === false && x.j.error === 'הקישור בוטל', x.j)
check('one live link per profile+month', (await q1(`select count(*)::int n from attendance_fill_links where profile_id='${N.id}' and used_at is null and revoked_at is null`))[0].n === 1)
const live = (await admin.client.from('attendance_fill_links').select('id').eq('token_hash', hash(tN3)).single()).data
const rv = await admin.client.from('attendance_fill_links').update({ revoked_at: new Date().toISOString() }).eq('id', live.id).select('revoked_at')
check('admin "בטל קישור" (RLS update)', !rv.error && !!rv.data?.[0]?.revoked_at, rv)
x = await call('save', tN3, { op: 'clear_absence', date: '2026-11-03' })
check('revoked: save → "הקישור בוטל"', x.j?.ok === false && x.j.error === 'הקישור בוטל', x.j)

// ── 8. wrong tokens: one generic answer ──
const g = [await call('load', tok()), await call('load', 'abc'), await call('approve', tok()), await call('save', '', { op: 'x' }), await call('nope', tok())]
check('random / malformed / empty token / bad action → the same generic answer', g.every((y) => y.status === 200 && y.j?.ok === false && y.j.code === 'invalid' && y.j.error === 'הקישור אינו תקין'), g.map((y) => y.j))
const get = await fetch(FN); check('GET refused', get.status === 405 || get.status === 200 && (await get.json()).ok === false)

// ── 9. approved month: a link cannot be created until reopened ──
r = await create(admin.client, R.id, '2026-11-01', hash(tok()))
check('link for an approved month refused ("פתח מחדש לתיקון" first)', /כבר אושר/.test(r.error?.message ?? ''), r.error?.message)
s.links = { R: row.id }
saveState(s)
done()
