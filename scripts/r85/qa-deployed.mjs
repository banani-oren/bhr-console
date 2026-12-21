// Repair 85 — the deployed invoice-mail-search refuses the new actions to everyone but admin (no Graph call is reached).
import { createClient } from '@supabase/supabase-js'
import { state, URL_, env, check, summary } from './lib.mjs'
const fn = `${URL_}/functions/v1/invoice-mail-search`
const jwt = async (role) => { const u = state().users[role]; const c = createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } }); const r = await c.auth.signInWithPassword({ email: u.email, password: u.password }); return r.data.session.access_token }
const post = (token, body, extra = {}) => fetch(fn, { method: 'POST', headers: { 'content-type': 'application/json', apikey: env.VITE_SUPABASE_ANON_KEY, ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra }, body: JSON.stringify(body) })
for (const role of ['recruiter', 'administration']) {
  const t = await jwt(role)
  for (const action of ['auto_search', 'inbox_scan', 'inbox_fix', 'inbox_done']) { const r = await post(t, { action }); check(`${role} → ${action} refused (403)`, r.status === 403, r.status) }
}
let r = await post(null, { action: 'auto_search' })
check('no JWT → 401', r.status === 401, r.status)
r = await post(env.VITE_SUPABASE_ANON_KEY, { action: 'tick' }, { 'x-bhr-cron': 'wrong' })
check('wrong cron secret → refused', r.status === 401 || r.status === 403, r.status)
const a = await jwt('admin')
r = await post(a, { action: 'inbox_fix', event_id: 'x', kind: 'forward_file' })
check('admin + bad request → bad_request (no mailbox call)', (await r.json()).code === 'bad_request')
r = await post(a, { action: 'inbox_done', event_id: '00000000-0000-0000-0000-000000000000', status: 'done' })
check('admin + unknown event → not_found', (await r.json()).code === 'not_found')
summary()
