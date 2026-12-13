// Repair 75 — the DEPLOYED send-billing-email / send-payment-reminder: gates, client-mismatch refusal, and nothing saved when the
// send cannot happen. No e-mail can leave: the TEST admin's Outlook row is encrypted with a QA-only key the deployed function
// cannot decrypt, and every recipient is @example.com / @client-r75.com.
import { createClient } from '@supabase/supabase-js'
import { env, URL_, state, makeEvent, cardOf, setCard, svc } from './lib.mjs'
const s = state()
let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
async function token(role) {
  const c = createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
  const { data, error } = await c.auth.signInWithPassword({ email: s.users[role].email, password: s.users[role].password })
  if (error) throw new Error(error.message)
  return data.session.access_token
}
const call = async (fn, body, tok) => {
  const r = await fetch(`${URL_}/functions/v1/${fn}`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: env.VITE_SUPABASE_ANON_KEY, ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body) })
  let j = null; try { j = await r.json() } catch { /* */ }
  return { status: r.status, json: j }
}
await setCard(s.clientId, s.cardA)
const adm = await token('admin'), mgr = await token('administration')
const e = await makeEvent(s.clientId, 'invoice')
const er = await makeEvent(s.clientId, 'reminder')
const pdf = Buffer.from((() => { const b = new Uint8Array(1500); b.set([0x25, 0x50, 0x44, 0x46, 0x2d]); return b })()).toString('base64')
const inv = (o) => ({ event_id: e.id, to: ['new-r75@client-r75.com'], body: 'שלום [TEST-R75]', upsell_key: null, report_pdf_b64: pdf, save_to_client: ['new-r75@client-r75.com'], save_client_id: s.clientId, ...o })
const rem = (o) => ({ client_id: s.clientId, event_ids: [er.id], to: ['new-r75@client-r75.com'], body: 'שלום [TEST-R75]', level: 1, save_to_client: ['new-r75@client-r75.com'], save_client_id: s.clientId, ...o })

for (const fn of ['send-billing-email', 'send-payment-reminder']) {
  const b = fn === 'send-billing-email' ? inv({}) : rem({})
  check(`${fn}: no JWT → 401`, (await call(fn, b, null)).status === 401)
  check(`${fn}: מנהלה → 403`, (await call(fn, b, mgr)).status === 403)
}
let r = await call('send-billing-email', inv({ save_client_id: s.otherClientId }), adm)
check('invoice: client mismatch → wrong_client (deployed)', r.json?.code === 'wrong_client', JSON.stringify(r))
r = await call('send-billing-email', inv({ kind: 'receipt', save_client_id: s.otherClientId }), adm)
check('receipt kind: mismatch is checked after the event rules (no receipt yet → no_pdf), nothing saved', ['no_pdf', 'wrong_client'].includes(r.json?.code), JSON.stringify(r))
r = await call('send-payment-reminder', rem({ save_client_id: s.otherClientId }), adm)
check('reminder: client mismatch → wrong_client (deployed)', r.json?.code === 'wrong_client', JSON.stringify(r))
r = await call('send-billing-email', inv({}), adm)
check('invoice: send impossible (token) → send_failed', r.json?.ok === false && r.json?.code === 'send_failed', JSON.stringify(r))
r = await call('send-payment-reminder', rem({}), adm)
check('reminder: send impossible (token) → send_failed', r.json?.ok === false && r.json?.code === 'send_failed', JSON.stringify(r))
check('card unchanged after every refused / failed call', (await cardOf(s.clientId)) === s.cardA && (await cardOf(s.otherClientId)) === 'test-r75-other@example.com')
const { data: conn } = await svc.from('ms_mail_connections').select('last_error').eq('profile_id', s.users.admin.id).single()
console.log('   (TEST admin connection last_error:', conn?.last_error, ')')
console.log(`\n${n - fails}/${n} passed`)
