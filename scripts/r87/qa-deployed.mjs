// Repair 87 — the DEPLOYED function: role gates, bad requests, table RLS, one preview through the web step (no credit → silent).
import { createClient } from '@supabase/supabase-js'
import { state, URL_, env, check, summary, sql } from './lib.mjs'
const client = async (role) => { const u = state().users[role]; const c = createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } }); const r = await c.auth.signInWithPassword({ email: u.email, password: u.password }); return { c, t: r.data.session.access_token } }
const post = (t, body) => fetch(`${URL_}/functions/v1/invoice-mail-search`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: env.VITE_SUPABASE_ANON_KEY, ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: JSON.stringify(body) })
for (const role of ['recruiter', 'administration']) {
  const { c, t } = await client(role)
  check(`${role} → contacts refused (403)`, (await post(t, { action: 'contacts', supplier_keys: ['x'], stage: 'mail' })).status === 403)
  const r = await c.from('supplier_contacts').select('supplier_key, candidates, checked').limit(1); check(`${role}: supplier_contacts not readable`, !r.data?.length, JSON.stringify(r.data))
}
check('no JWT → 401', (await post(null, { action: 'contacts', supplier_keys: ['x'] })).status === 401)
const { t } = await client('admin')
check('two suppliers + stage → bad_request', (await (await post(t, { action: 'contacts', supplier_keys: ['a', 'b'], stage: 'mail' })).json()).code === 'bad_request')
const k = 'קפה לנדוור שרונה', n0 = (await sql("select count(*)::int n, max(updated_at) u from supplier_contacts")).body
const j = await (await post(t, { action: 'contacts', supplier_keys: [k], refresh: true, preview: true, web_budget: 1 })).json()
console.log(JSON.stringify(j).slice(0, 700))
check('web step on the deployed function: ok, silent, not claimed as searched while there is no credit', j.ok && (j.web_off ? !j.contacts[0].checked.web && !j.mail_error : true), j.contacts?.[0]?.trace?.web)
check('preview stored nothing', JSON.stringify(n0) === JSON.stringify((await sql("select count(*)::int n, max(updated_at) u from supplier_contacts")).body))
summary()
