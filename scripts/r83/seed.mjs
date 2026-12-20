// node scripts/r83/seed.mjs create|delete — throwaway [TEST-R83] users (admin, recruiter) + clients + גיוס deals whose
// events are built by THE engine (buildDealEvents, bundled from src). Paperless ids are FAKE ("TEST-R83-NOT-REAL") so
// the issue button is eligible; the QA browser can never reach an edge function (cdp.mjs guard).
//   A = split 30% / 15 days · 70% / 60 days, warranty 60       B = single entry 100% / 60 days, warranty 60
//   D1 (A) start 2026-12-15, warranty 2027-02-13, final salary 12,000 → 30% 2026-12-30 · 70% 2027-02-03
//   D2 (B) start 2026-12-01, warranty 2027-01-30, final 10,000       → 100% 2027-01-20 (guarantee-tied single entry)
//   D3 (A) start 2026-12-10, NO final salary, expected 9,000          → the "(משוער)" cell
//   D4 (A) start 2026-12-01, warranty typed 2026-12-20 (manual)       → 70% clamped to the first payment 2026-12-16
// delete = every [TEST-R83] deal/event/client/user, then proves 0 left.
import { writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
import { svc, sql, state, saveState, TAG } from './lib.mjs'
const cmd = process.argv[2]
const q = (s) => String(s).replace(/'/g, "''")
export const SPLIT_A = [{ percent: 30, days: 15 }, { percent: 70, days: 60 }]
export const SPLIT_B = [{ percent: 100, days: 60 }]
export const DEALS = {
  D1: { client: 'A', pos: `${TAG} מנהלת חשבונות`, cand: `${TAG} מועמדת אחת`, start: '2026-12-15', warranty: '2027-02-13', salary: 10000, final: 12000, posNo: '8301', candNo: '98301' },
  D2: { client: 'B', pos: `${TAG} חשבת שכר`, cand: `${TAG} מועמדת שתיים`, start: '2026-12-01', warranty: '2027-01-30', salary: 10000, final: 10000, posNo: '8302', candNo: '98302' },
  D3: { client: 'A', pos: `${TAG} רכזת גיוס`, cand: `${TAG} מועמדת שלוש`, start: '2026-12-10', warranty: '2027-02-08', salary: 9000, final: null, posNo: '8303', candNo: '98303' },
  D4: { client: 'A', pos: `${TAG} פקידת קבלה`, cand: `${TAG} מועמדת ארבע`, start: '2026-12-01', warranty: '2026-12-20', salary: 10000, final: 10000, posNo: '8304', candNo: '98304' },
}
export async function engine() {
  const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
  const stub = `${tmp}/r83s-supabase-stub.ts`
  writeFileSync(stub, 'export const supabase = null as unknown as never\n')
  const entry = resolve('src/lib/__r83s_entry.ts')
  writeFileSync(entry, "export { buildDealEvents } from './dealEvents'\n")
  const file = `${tmp}/r83s.bundle.mjs`
  const plug = { name: 'stub', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
  try { await build({ input: entry, resolve: { alias: { '@': resolve('src') } }, plugins: [plug], platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' }) } finally { unlinkSync(entry) }
  return import(pathToFileURL(file).href + '?t=' + Date.now())
}
if (cmd === 'create') {
  const s = { users: {}, deals: {} }
  for (const role of ['admin', 'recruiter']) {
    const email = `test-r83-${role}@example.com`
    const password = 'R83-' + Math.random().toString(36).slice(2) + 'Aa1!'
    let { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} ${role}` } })
    if (error && /already/.test(error.message)) {
      const u = (await svc.auth.admin.listUsers({ perPage: 1000 })).data.users.find((x) => x.email === email)
      await svc.auth.admin.updateUserById(u.id, { password }); data = { user: u }; error = null
    }
    if (error) throw new Error(error.message)
    s.users[role] = { id: data.user.id, email, password, name: `${TAG} ${role}` }
    const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${TAG} ${role}', '${email}', '${role}', true, 'active') on conflict (id) do update set role='${role}', full_name='${TAG} ${role}', password_set=true, status='active'`)
    console.log(role, data.user.id, r.status)
  }
  const r = await sql(`insert into clients (name, company_id, status, commission_percent, warranty_days, payment_terms, payment_split_json, paperless_client_id, paperless_client_name)
    values ('${q(TAG)} לקוח 30-70', '976000831', 'פעיל', 100, 60, 'שוטף+30', '${JSON.stringify(SPLIT_A)}', 'TEST-R83-NOT-REAL-A', '${q(TAG)} לא אמיתי א'),
           ('${q(TAG)} לקוח תשלום יחיד', '976000832', 'פעיל', 100, 60, 'שוטף+30', '${JSON.stringify(SPLIT_B)}', 'TEST-R83-NOT-REAL-B', '${q(TAG)} לא אמיתי ב')
    returning id, name`)
  if (r.status >= 300) throw new Error(JSON.stringify(r.body))
  s.clients = { A: { id: r.body[0].id, name: r.body[0].name }, B: { id: r.body[1].id, name: r.body[1].name } }
  const ST = (await svc.from('service_types').select('id').eq('name', 'גיוס').single()).data.id
  const M = await engine()
  for (const [k, d] of Object.entries(DEALS)) {
    const c = s.clients[d.client]
    const custom = { salary: d.salary, commission_percent: 100, position_number: d.posNo, candidate_number: d.candNo, candidate_name: d.cand, position_name: d.pos, ...(d.final ? { final_salary: d.final } : {}) }
    const fee = (d.final ?? d.salary)
    const ins = await svc.from('transactions').insert({ kind: 'service', client_id: c.id, client_name: c.name, service_type: 'גיוס', service_type_id: ST,
      service_lead: `${TAG} admin`, entry_date: '2026-11-20', billing_month: 12, billing_year: 2026, position_name: d.pos, candidate_name: d.cand,
      commission_percent: 100, salary: d.salary, net_invoice_amount: fee, work_start_date: d.start, warranty_end_date: d.warranty, close_date: '2026-11-25',
      custom_fields: custom, approved_at: new Date().toISOString(), needs_approval: false }).select('id').single()
    if (ins.error) throw new Error(ins.error.message)
    const id = ins.data.id
    const out = M.buildDealEvents({ editingId: id, kind: 'service', serviceTypeName: 'גיוס', entryDate: '2026-11-20', workStartDate: d.start, custom,
      supplierPercent: null, clientName: c.name, periodStart: null, periodEnd: null, hoursTotal: null, hourlyRate: null,
      paymentSplit: d.client === 'A' ? SPLIT_A : SPLIT_B, advanceType: '', advanceAmount: '', existingEvents: [], shouldReconcile: false,
      warrantyEndDate: d.warranty, warrantyDays: 60 })
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
    const rows = out.events.map((e) => ({ ...e, transaction_id: id, status: e.billing_date <= today ? 'to_bill' : 'pending' }))
    const ev = await svc.from('billing_events').insert(rows).select('event_index, billing_date, status, amount')
    if (ev.error) throw new Error(ev.error.message)
    s.deals[k] = { id, ...d }
    console.log(k, id.slice(0, 8), JSON.stringify(ev.data.map((e) => [e.event_index, e.billing_date, e.status, e.amount])))
  }
  saveState(s)
} else if (cmd === 'delete') {
  const s = state()
  const like = `'${q(TAG)}%'`
  const r = await sql(`begin;
    delete from billing_events where transaction_id in (select id from transactions where client_name like ${like} or position_name like ${like});
    delete from transactions where client_name like ${like} or position_name like ${like};
    delete from clients where name like ${like};
    commit;`)
  console.log('data', r.status, JSON.stringify(r.body).slice(0, 200))
  for (const u of Object.values(s.users ?? {})) {
    await sql(`delete from profiles where id='${u.id}'`)
    const { error } = await svc.auth.admin.deleteUser(u.id)
    console.log('deleted', u.email, error?.message ?? 'ok')
  }
  const left = await sql(`select (select count(*) from transactions where client_name like ${like} or position_name like ${like}) tx,
    (select count(*) from billing_events e join transactions t on t.id = e.transaction_id where t.client_name like ${like}) ev,
    (select count(*) from clients where name like ${like}) cl, (select count(*) from profiles where full_name like ${like}) pr,
    (select count(*) from auth.users where email like 'test-r83-%') au`)
  console.log('LEFT', JSON.stringify(left.body))
}
