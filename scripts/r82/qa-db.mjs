// Repair 82 QA (3): RLS of the new tables by role (REST with real [TEST-R82] JWTs) + deployed fn gates + P&L tab loads (read-only).
import { createClient } from '@supabase/supabase-js'
import { launch } from './cdp.mjs'
import { state, env, URL_ } from './lib.mjs'
const S = state()
let pass = 0, fail = 0
const ok = (n, c, e = '') => { if (c) { pass++; console.log('PASS ', n) } else { fail++; console.log('FAIL ', n, e) } }
const as = async (role) => { const c = createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } }); const { data, error } = await c.auth.signInWithPassword({ email: S.users[role].email, password: S.users[role].password }); if (error) throw error; return { c, token: data.session.access_token } }
const A = await as('admin'), R = await as('recruiter'), M = await as('administration')
const anon = createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
for (const t of ['recon_rule_approvals', 'supplier_contacts', 'invoice_requests']) {
  ok(`admin reads ${t}`, !(await A.c.from(t).select('id').limit(1)).error)
  for (const [n, x] of [['recruiter', R.c], ['מנהלה', M.c], ['anon', anon]]) ok(`${n} reads nothing from ${t}`, ((await x.from(t).select('id').limit(5)).data ?? []).length === 0)
}
ok('recruiter cannot insert an approval', !!(await R.c.from('recon_rule_approvals').insert({ kind: 'payroll', label: 'x' })).error)
ok('admin cannot write invoice_requests (server only)', !!(await A.c.from('invoice_requests').insert({ supplier_key: '[test-r82] x', movement_ids: [], to_address: 'a@b.c', subject: 'x', lang: 'he', status: 'drafted' })).error)
for (const [n, x] of [['recruiter', R.c], ['מנהלה', M.c], ['anon', anon]]) ok(`${n} cannot read the business number (invoice_mail_settings)`, ((await x.from('invoice_mail_settings').select('business_tax_id').limit(1)).data ?? []).length === 0)
const call = async (tok, body) => (await fetch(`${URL_}/functions/v1/invoice-mail-search`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body) })).status
ok('fn contacts: recruiter 403', await call(R.token, { action: 'contacts', supplier_keys: ['x'] }) === 403)
ok('fn draft_request: מנהלה 403', await call(M.token, { action: 'draft_request', groups: [] }) === 403)
ok('fn delete_test_draft: no JWT 401', await call(null, { action: 'delete_test_draft', id: 'x' }) === 401)
for (const W of [1440, 1024]) {
  const p = await launch('admin', W)
  await p.nav('https://app.banani-hr.com/cashflow?tab=pnl&py=2026', 9000)
  const t = await p.ev(`document.body.innerText`)
  ok(`${W}: P&L tab loads on real data (no error)`, t.includes('רווח והפסד') && !/שגיאה בטעינ/.test(t), t.slice(0, 200))
  ok(`${W}: P&L no page horizontal scroll`, await p.hscroll())
  p.close()
}
console.log(`\n${pass} passed, ${fail} failed`)
