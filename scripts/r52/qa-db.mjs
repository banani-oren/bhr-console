// Repair 52 QA — DB + RLS matrix over REST with REAL JWTs of throwaway [TEST-R52] users (recruiter, מנהלה, admin) and anon.
// node scripts/r52/qa-db.mjs   (today must be in December 2026: November = past month, October 2026 has the 27/10 holiday)
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { build } from 'rolldown'
import { resolve } from 'node:path'
import { anon, at, check, done, signIn, sql, state, svc, todayJ } from './lib.mjs'

const s = state()
const R = await signIn('recruiter')
const A = await signIn('administration')
const ADM = await signIn('admin')
const AN = anon()
const today = todayJ()
check('QA runs in December 2026 (November is the past month)', today.startsWith('2026-12'), today)

const pairRows = (pid, date, a = '09:00', b = '17:00') => [
  { profile_id: pid, action: 'check_in', logged_at: at(date, a) },
  { profile_id: pid, action: 'check_out', logged_at: at(date, b) },
]
const ins = (c, rows) => c.from('attendance_log').insert(rows).select('id')
const insAbs = (c, pid, work_date, kind = 'vacation', note = null) => c.from('attendance_absences').insert({ profile_id: pid, work_date, kind, note }).select('id')
const refused = (r) => !!r.error || (Array.isArray(r.data) && r.data.length === 0)

// ── 1. DB objects ──
const obj = await sql(`select
  (select count(*) from information_schema.tables where table_name in ('attendance_absences','attendance_month_approvals')) tables,
  (select count(*) from information_schema.columns where table_name='attendance_month_approvals' and column_name='changed_after_approval') flag_col,
  (select string_agg(conname, ',' order by conname) from pg_constraint where conrelid='public.attendance_absences'::regclass) abs_cons,
  (select string_agg(conname, ',' order by conname) from pg_constraint where conrelid='public.attendance_month_approvals'::regclass) appr_cons,
  (select string_agg(tgname, ',' order by tgname) from pg_trigger where not tgisinternal and tgrelid in ('public.attendance_absences'::regclass,'public.attendance_month_approvals'::regclass,'public.attendance_log'::regclass)) triggers,
  (select string_agg(proname || ':' || prosecdef, ',' order by proname) from pg_proc where proname in ('request_attendance_approval','approve_attendance_month','reopen_attendance_month','bhr_attendance_month_open','bhr_attendance_month_check')) rpcs,
  (select count(*) from pg_policies where tablename='attendance_log' and policyname like 'attendance_recruiter_%') old_policies,
  (select has_function_privilege('anon','public.approve_attendance_month(date)','execute')) anon_exec,
  (select has_function_privilege('authenticated','public.bhr_attendance_month_check(uuid,date)','execute')) auth_exec_check,
  (select has_table_privilege('anon','public.attendance_absences','select')) anon_tbl`)
const o = obj.body[0]
console.log('   objects', JSON.stringify(o))
check('both tables exist + changed_after_approval column', o.tables === 2 && o.flag_col === 1)
check('absences: kind CHECK, note CHECK, unique(profile, work_date)', /attendance_absences_kind_check/.test(o.abs_cons) && /attendance_absences_note_check/.test(o.abs_cons) && /attendance_absences_unique/.test(o.abs_cons))
check('approvals: status CHECK, first-of-month CHECK, unique(profile, month)', /attendance_month_approvals_status_check/.test(o.appr_cons) && /attendance_month_approvals_month_check/.test(o.appr_cons) && /attendance_month_approvals_unique/.test(o.appr_cons))
check('triggers: workday guard, report-clears-absence, changed flag, audit', ['trg_attendance_absences_guard', 'trg_attendance_log_clears_absence', 'trg_attendance_log_flag_changed', 'trg_attendance_absences_flag_changed', 'trg_audit_attendance_absences', 'trg_audit_attendance_month_approvals'].every((t) => o.triggers.includes(t)), o.triggers)
check('RPCs exist and are SECURITY DEFINER', (o.rpcs.match(/:true/g) ?? []).length === 5, o.rpcs)
check('Repair 32 recruiter policies replaced (not stacked)', o.old_policies === 0)
check('anon cannot EXECUTE approve RPC; clients cannot EXECUTE the internal check', o.anon_exec === false && o.auth_exec_check === false)
check('anon has no table privilege on attendance_absences', o.anon_tbl === false)

// ── 2. RLS matrix ──
// recruiter, past month, NO request
let r = await ins(R.client, pairRows(R.id, '2026-11-10'))
check('recruiter: insert in a past month with no request → refused', refused(r), r.error?.message)
r = await insAbs(R.client, R.id, '2026-11-10')
check('recruiter: absence in a past month with no request → refused', refused(r), r.error?.message)
r = await ins(A.client, pairRows(A.id, '2026-11-10'))
check('מנהלה employee: insert in a past month with no request → refused (D5 replacement covers מנהלה too)', refused(r), r.error?.message)
// current month
r = await ins(R.client, pairRows(R.id, '2026-12-01'))
check('recruiter: current month insert → allowed', !r.error && r.data.length === 2, r.error?.message)
// future
const fut = '2026-12-' + String(Math.min(28, +today.slice(8) + 3)).padStart(2, '0')
r = await ins(R.client, pairRows(R.id, fut))
check(`recruiter: future date ${fut} → refused`, refused(r), r.error?.message)
r = await insAbs(R.client, R.id, fut)
check('recruiter: absence on a future date → refused', refused(r), r.error?.message)
// recruiter can't request / reopen / forge
r = await R.client.rpc('request_attendance_approval', { p_profile_id: R.id, p_month: '2026-11-01' })
check('recruiter: request_attendance_approval → refused (Hebrew)', !!r.error && /מנהל/.test(r.error.message), r.error?.message)
r = await R.client.from('attendance_month_approvals').insert({ profile_id: R.id, month: '2026-11-01', status: 'requested' }).select('id')
check('recruiter: cannot forge an approval row directly', refused(r), r.error?.message)
r = await A.client.rpc('request_attendance_approval', { p_profile_id: R.id, p_month: '2026-11-01' })
check('מנהלה: request_attendance_approval → refused', !!r.error, r.error?.message)
r = await R.client.rpc('approve_attendance_month', { p_month: '2026-11-01' })
check('recruiter: approve without a request → refused (Hebrew)', !!r.error && /בקשה/.test(r.error.message), r.error?.message)
r = await ADM.client.rpc('request_attendance_approval', { p_profile_id: R.id, p_month: '2027-01-01' })
check('admin: request for a future month → refused', !!r.error, r.error?.message)
// admin requests November (and October, for the holiday case)
r = await ADM.client.rpc('request_attendance_approval', { p_profile_id: R.id, p_month: '2026-11-15' })
check('admin: request November → status requested, month normalised to 01/11', !r.error && r.data?.status === 'requested' && r.data?.month === '2026-11-01', r.error?.message ?? r.data)
r = await ADM.client.rpc('request_attendance_approval', { p_profile_id: R.id, p_month: '2026-10-01' })
check('admin: request October', !r.error)
// past month with a request
r = await ins(R.client, pairRows(R.id, '2026-11-10'))
check('recruiter: past month WITH a request → insert allowed', !r.error && r.data.length === 2, r.error?.message)
const novPairIds = r.data?.map((x) => x.id) ?? []
r = await R.client.from('attendance_log').update({ logged_at: at('2026-11-10', '09:30') }).eq('id', novPairIds[0]).select('id')
check('recruiter: update in a requested month → allowed', !r.error && r.data.length === 1, r.error?.message)
r = await insAbs(R.client, R.id, '2026-11-06')
check('absence on a FRIDAY (06/11) → refused with Hebrew reason', !!r.error && /יום עבודה/.test(r.error.message), r.error?.message)
r = await insAbs(R.client, R.id, '2026-10-27')
check('absence on a HOLIDAY (27/10, election day, il_non_working_days) → refused', !!r.error && /יום עבודה/.test(r.error.message), r.error?.message)
r = await insAbs(ADM.client, R.id, '2026-11-07')
check('admin too: absence on a Saturday → refused (trigger, not RLS)', !!r.error && /יום עבודה/.test(r.error.message), r.error?.message)
r = await insAbs(R.client, R.id, '2026-11-10')
check('absence on a day that has pairs (10/11) → refused with Hebrew reason', !!r.error && /דיווח נוכחות/.test(r.error.message), r.error?.message)
r = await insAbs(R.client, R.id, '2026-11-11', 'sick', 'x'.repeat(251))
check('absence note > 250 chars → refused', !!r.error, r.error?.message)
r = await insAbs(R.client, R.id, '2026-11-11', 'sick', 'חום')
check('recruiter: absence (מחלה) on a workday in a requested month → allowed', !r.error && r.data.length === 1, r.error?.message)
r = await insAbs(R.client, R.id, '2026-11-11', 'vacation')
check('second absence same day → refused (unique)', !!r.error, r.error?.message)
// a report on an absence day removes the absence
await insAbs(R.client, R.id, '2026-11-12', 'vacation')
r = await ins(R.client, pairRows(R.id, '2026-11-12'))
const left12 = await svc.from('attendance_absences').select('id').eq('profile_id', R.id).eq('work_date', '2026-11-12')
check('a report entered on an absence day removes the absence (report wins)', !r.error && left12.data.length === 0, r.error?.message)
// other users' rows
r = await R.client.from('attendance_absences').select('id').neq('profile_id', R.id)
check('recruiter sees only her own absences', !r.error && r.data.length === 0)
r = await insAbs(R.client, s.users.ui.id, '2026-12-01')
check('recruiter: absence for ANOTHER employee → refused', refused(r), r.error?.message)
r = await A.client.from('attendance_absences').select('id').eq('profile_id', R.id)
check('מנהלה: SELECT all absences (report access)', !r.error && r.data.length >= 1)
r = await A.client.from('attendance_month_approvals').select('id').eq('profile_id', R.id)
check('מנהלה: SELECT all approvals', !r.error && r.data.length === 2)
r = await A.client.from('attendance_absences').update({ kind: 'vacation' }).eq('profile_id', R.id).select('id')
check('מנהלה: cannot change another employee\'s absence', refused(r))
r = await AN.from('attendance_absences').select('id')
check('anon: attendance_absences → nothing', !!r.error || r.data.length === 0, r.error?.message)
r = await AN.from('attendance_month_approvals').select('id')
check('anon: attendance_month_approvals → nothing', !!r.error || r.data.length === 0, r.error?.message)
r = await AN.rpc('approve_attendance_month', { p_month: '2026-11-01' })
check('anon: approve RPC → refused', !!r.error)

// approval refused while anything is missing / open
await ins(R.client, [{ profile_id: R.id, action: 'check_in', logged_at: at('2026-11-13', '09:00') }]) // Friday open check-in
r = await R.client.rpc('approve_attendance_month', { p_month: '2026-11-01' })
check('approve with missing days + an open pair → refused, message lists dates', !!r.error && /חסר דיווח בימים/.test(r.error.message) && /כניסה ללא יציאה בימים: 13\/11/.test(r.error.message), r.error?.message)
console.log('   ', r.error?.message?.slice(0, 160))

// SQL check == TS model (same day rules) on this exact data
const out = `${(process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')}/r52-qa-model.mjs`
await build({ input: resolve('src/lib/attendanceMonth.ts'), resolve: { alias: { '@': resolve('src') } }, platform: 'node', output: { file: out, format: 'esm' }, logLevel: 'silent' })
const Mm = await import(pathToFileURL(out).href + '?t=' + Date.now())
const parity = async () => {
  const [{ data: ent }, { data: abs }, chk] = await Promise.all([
    svc.from('attendance_log').select('*').eq('profile_id', R.id).gte('work_date', '2026-11-01').lte('work_date', '2026-11-30'),
    svc.from('attendance_absences').select('*').eq('profile_id', R.id).gte('work_date', '2026-11-01').lte('work_date', '2026-11-30'),
    sql(`select public.bhr_attendance_month_check('${R.id}', '2026-11-01') j`),
  ])
  const days = Mm.buildMonthDays('2026-11', ent, today, abs)
  const t = Mm.monthTotals(days); const b = Mm.approvalBlockers(days); const j = chk.body[0].j
  return { ts: { hours: Math.round(t.hours * 100) / 100, present: t.presentDays, wd: t.workdaysToDate, vac: t.vacation, sick: t.sick, unex: t.unexcused, missing: b.missing, open: b.open },
    sql: { hours: Number(j.hours), present: j.present_days, wd: j.workdays_to_date, vac: j.vacation, sick: j.sick, unex: j.unexcused, missing: j.missing_dates, open: j.open_pair_dates } }
}
let p = await parity()
check('SQL bhr_attendance_month_check == TS buildMonthDays/monthTotals (partial month)', JSON.stringify(p.ts) === JSON.stringify(p.sql), p)

// complete the month as the recruiter: close the Friday open pair, fill every missing workday
await ins(R.client, [{ profile_id: R.id, action: 'check_out', logged_at: at('2026-11-13', '13:00') }])
p = await parity()
for (const [i, d] of p.ts.missing.entries()) {
  r = i === 0 ? await insAbs(R.client, R.id, d, 'vacation') : i === 1 ? await insAbs(R.client, R.id, d, 'unexcused') : await ins(R.client, pairRows(R.id, d))
  if (r.error) console.log('   fill error', d, r.error.message)
}
p = await parity()
check('after completing: SQL == TS and nothing missing / open', JSON.stringify(p.ts) === JSON.stringify(p.sql) && p.ts.missing.length === 0 && p.ts.open.length === 0, p)
r = await R.client.rpc('approve_attendance_month', { p_month: '2026-11-01' })
check('recruiter: approve complete month → approved, snapshot stored', !r.error && r.data?.status === 'approved' && !!r.data?.approved_at && r.data?.approved_snapshot?.workdays_to_date === 22, r.error?.message ?? r.data)
// locked
r = await ins(R.client, pairRows(R.id, '2026-11-08', '18:00', '19:00'))
check('after approval: recruiter insert → refused', refused(r), r.error?.message)
r = await R.client.from('attendance_log').update({ logged_at: at('2026-11-10', '09:45') }).eq('id', novPairIds[0]).select('id')
check('after approval: recruiter update → 0 rows', refused(r))
r = await R.client.from('attendance_log').delete().eq('id', novPairIds[1]).select('id')
check('after approval: recruiter delete → 0 rows', refused(r))
r = await R.client.from('attendance_absences').delete().eq('profile_id', R.id).eq('work_date', '2026-11-11').select('id')
check('after approval: recruiter cannot clear an absence', refused(r))
r = await R.client.rpc('approve_attendance_month', { p_month: '2026-11-01' })
check('approve twice → refused', !!r.error)
r = await ADM.client.rpc('request_attendance_approval', { p_profile_id: R.id, p_month: '2026-11-01' })
check('admin: request an APPROVED month → refused (must reopen)', !!r.error, r.error?.message)
// admin edit inside the approved month → allowed, flagged
r = await ADM.client.from('attendance_absences').update({ kind: 'sick' }).eq('profile_id', R.id).eq('work_date', '2026-11-11').select('id')
check('admin: change an absence in an APPROVED month → allowed', !r.error && r.data.length === 1, r.error?.message)
let ap = (await svc.from('attendance_month_approvals').select('*').eq('profile_id', R.id).eq('month', '2026-11-01').single()).data
check('… and changed_after_approval = true (status stays approved)', ap.changed_after_approval === true && ap.status === 'approved' && !!ap.changed_at)
r = await ins(ADM.client, pairRows(R.id, '2026-11-08', '18:00', '19:00'))
check('admin: insert a pair for the employee in an approved month → allowed (admin insert policy)', !r.error && r.data.length === 2, r.error?.message)
// reopen
r = await R.client.rpc('reopen_attendance_month', { p_profile_id: R.id, p_month: '2026-11-01' })
check('recruiter: reopen → refused', !!r.error)
r = await ADM.client.rpc('reopen_attendance_month', { p_profile_id: R.id, p_month: '2026-11-01' })
ap = (await svc.from('attendance_month_approvals').select('*').eq('profile_id', R.id).eq('month', '2026-11-01').single()).data
check('admin: reopen → requested, approval cleared (approved_at, snapshot, flag)', !r.error && ap.status === 'requested' && ap.approved_at === null && ap.approved_snapshot === null && ap.changed_after_approval === false, r.error?.message ?? ap)
r = await ins(R.client, pairRows(R.id, '2026-11-15', '18:00', '19:00'))
check('after reopen: recruiter can change the month again', !r.error && r.data.length === 2, r.error?.message)
r = await ADM.client.rpc('reopen_attendance_month', { p_profile_id: R.id, p_month: '2026-11-01' })
check('reopen a month that is not approved → refused', !!r.error)

// audit
const au = await sql(`select table_name, action, row_label, changes from audit_log where table_name in ('attendance_absences','attendance_month_approvals') and parent_id='${R.id}' order by id`)
const ar = au.body
const statusMoves = ar.filter((x) => x.table_name === 'attendance_month_approvals').map((x) => x.action === 'insert' ? 'insert:' + x.changes.status : 'update:' + (x.changes.status ? x.changes.status.old + '→' + x.changes.status.new : Object.keys(x.changes).join('+')))
console.log('   approval audit rows:', JSON.stringify(statusMoves))
check('audit_log: request (insert), approve (requested→approved), change flag, reopen (approved→requested) all recorded',
  statusMoves.includes('insert:requested') && statusMoves.includes('update:requested→approved') && statusMoves.includes('update:approved→requested') && statusMoves.some((x) => x.includes('changed_after_approval')), statusMoves)
check('audit_log: absence rows logged with a Hebrew label', ar.some((x) => x.table_name === 'attendance_absences' && /היעדרות/.test(x.row_label)), ar.slice(0, 2))
const gal = await sql(`select count(*) n from audit_log where table_name in ('attendance_absences','attendance_month_approvals') and row_label like '%' || chr(65533) || '%'`)
check('no U+FFFD in the new audit labels', gal.body[0].n === 0)

// administration as an EMPLOYEE in a requested month
r = await ADM.client.rpc('request_attendance_approval', { p_profile_id: A.id, p_month: '2026-11-01' })
r = await ins(A.client, pairRows(A.id, '2026-11-10'))
check('מנהלה employee: past month WITH a request → insert allowed', !r.error && r.data?.length === 2, r.error?.message)
r = await A.client.from('attendance_log').delete().eq('profile_id', A.id).eq('work_date', '2026-11-10').select('id')
check('מנהלה employee: delete own row in requested month → allowed (new policy)', !r.error && r.data.length === 2, r.error?.message)

// U+FFFD scan of every function this phase created
const fd = await sql(`select proname from pg_proc where proname in ('request_attendance_approval','approve_attendance_month','reopen_attendance_month','bhr_attendance_absence_guard','bhr_audit_row','bhr_attendance_month_check') and (pg_get_functiondef(oid) like '%'||chr(65533)||'%' or pg_get_functiondef(oid) like '%???%')`)
check('no U+FFFD / ??? in the new functions', fd.body.length === 0, fd.body)
done()
