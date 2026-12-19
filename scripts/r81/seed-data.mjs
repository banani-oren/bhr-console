// node scripts/r81/seed-data.mjs create | delete — [TEST-R81] QA data only:
//  * 3 [TEST-R81] clients (time_log_enabled; rates 350 / 420.5 / none) + permissions for the recruiter + מנהלה test users
//  * hours of 12/2026 for the admin (5.5h A + 1.25h B + 4h C), recruiter + מנהלה (3h A); 11/2026 admin: 2h C only (no rate)
//  * ONE synthetic Paperless expense doc dated 05/2025 (outside the checks' 2026 range) + 3 entry_checks rows on it
import { svc, sql, state, saveState, TAG } from './lib.mjs'
const cmd = process.argv[2]
const s = state()
if (cmd === 'create') {
  const mk = (name, rate) => ({ name: `${TAG} ${name}`, status: 'פעיל', time_log_enabled: true, hourly_rate: rate })
  const { data: cl, error } = await svc.from('clients').insert([mk('לקוח עם תעריף', 350), mk('לקוח שני', 420.5), mk('לקוח בלי תעריף', null)]).select('id, name')
  if (error) throw new Error(error.message)
  const [A, B, C] = cl.map((c) => c.id)
  for (const role of ['recruiter', 'administration']) for (const c of cl) await sql(`insert into client_time_log_permissions (client_id, profile_id) values ('${c.id}', '${s.users[role].id}') on conflict do nothing`)
  const h = (who, client, d, hrs, st, en) => ({ profile_id: s.users[who].id, client_id: client.id, client_name: client.name, visit_date: d, hours: hrs, start_time: st, end_time: en, month: Number(d.slice(5, 7)), year: Number(d.slice(0, 4)), description: `${TAG} QA` })
  const rows = [h('admin', cl[0], '2026-12-14', 5.5, '09:00', '14:30'), h('admin', cl[1], '2026-12-15', 1.25, '10:00', '11:15'), h('admin', cl[2], '2026-12-16', 4, '09:00', '13:00'),
    h('admin', cl[2], '2026-11-10', 2, '09:00', '11:00'), h('recruiter', cl[0], '2026-12-14', 3, '09:00', '12:00'), h('administration', cl[0], '2026-12-14', 3, '09:00', '12:00')]
  const r = await svc.from('hours_log').insert(rows); if (r.error) throw new Error(r.error.message)
  const e = await svc.from('paperless_expenses').insert({ source: 'api', paperless_doc_id: 'TEST-R81-e1', period: '2025-05', doc_date: '2025-05-12', supplier: `${TAG} ספק בדיקה`, supplier_ref: 'test-r81-e1', doc_number: 'T81-1', account_name: `${TAG} שכירות`, amount_total: '3217.00', vat: '490.73', amount_ex_vat: '2726.27', dedupe_key: 'api|TEST-R81-e1' }).select('id').single()
  if (e.error) throw new Error(e.error.message)
  const ec = (code, sev, msg, fix, extra = {}) => ({ paperless_expense_id: e.data.id, check_code: code, severity: sev, message: `${TAG} ${msg}`, fix, evidence: {}, status: 'open', dismissed_reason: null, ...extra })
  const r2 = await svc.from('entry_checks').insert([
    ec('duplicate', 'error', 'ייתכן שהוזן פעמיים — מסמך T81-1 ומסמך T81-1 באותו יום', 'תקן בפייפרלס: מחק את המסמך הכפול'),
    ec('amount_payment', 'warning', 'סכום המסמך ‏3,217.00 ‏₪ והתשלום ‏3,211.00 ‏₪ (הפרש ‏6.00 ‏₪)', 'תקן בפייפרלס: עדכן את הסכום'),
    ec('vat', 'warning', 'מע"מ לא תואם', 'תקן בפייפרלס: בדוק את המע"מ', { status: 'dismissed', dismissed_reason: `${TAG} סיבה קודמת` }),
  ]).select('id, check_code')
  if (r2.error) throw new Error(r2.error.message)
  saveState({ ...state(), clients: { A, B, C }, expenseId: e.data.id, checks: Object.fromEntries(r2.data.map((x) => [x.check_code, x.id])) })
  console.log('seeded', cl.length, 'clients,', rows.length, 'hours, 1 doc,', r2.data.length, 'checks')
} else if (cmd === 'delete') {
  await svc.from('hours_log').delete().like('description', `${TAG}%`)
  await sql(`delete from client_time_log_permissions where client_id in (select id from clients where name like '${TAG}%')`)
  await svc.from('clients').delete().like('name', `${TAG}%`)
  await svc.from('paperless_expenses').delete().eq('dedupe_key', 'api|TEST-R81-e1') // entry_checks cascade
  const left = await sql(`select (select count(*) from hours_log where description like '${TAG}%')::int h, (select count(*) from clients where name like '${TAG}%')::int c,
    (select count(*) from paperless_expenses where dedupe_key like '%TEST-R81%')::int e, (select count(*) from entry_checks where message like '${TAG}%')::int ec`)
  console.log('LEFT', JSON.stringify(left.body))
}
