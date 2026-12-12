// Repair 72 — the DEPLOYED recon-note-check + invoice-mail-search gates. Never reaches Claude or Microsoft: every call is refused
// before (anon / non-admin / bad action / bad id). Read-only.
import { URL_, env, signIn, check, summary } from './lib.mjs'
const call = (fn, token, body) => fetch(`${URL_}/functions/v1/${fn}`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: env.VITE_SUPABASE_ANON_KEY, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
const a = await call('recon-note-check', null, { action: 'check', note_id: '00000000-0000-0000-0000-000000000000' })
check('anon → 401', a.status === 401, String(a.status))
for (const role of ['recruiter', 'administration']) {
  const u = await signIn(role)
  const r = await call('recon-note-check', u.token, { action: 'check', note_id: '00000000-0000-0000-0000-000000000000' })
  check(`${role} → 403`, r.status === 403, String(r.status))
  const m = await call('invoice-mail-search', u.token, { action: 'search_one', movement_id: '00000000-0000-0000-0000-000000000000' })
  check(`${role} search_one → 403`, m.status === 403, String(m.status))
}
const ad = await signIn('admin')
const b = await (await call('recon-note-check', ad.token, { action: 'nope' })).json()
check('admin unknown action → bad_request (no Claude call)', b.ok === false && b.code === 'bad_request')
const c = await (await call('recon-note-check', ad.token, { action: 'check', note_id: '00000000-0000-0000-0000-000000000000' })).json()
check('admin unknown note → not_found (no Claude call)', c.ok === false && c.code === 'not_found', JSON.stringify(c))
const d = await (await call('invoice-mail-search', ad.token, { action: 'search_one', movement_id: 'x' })).json()
check('admin search_one bad id → bad_request (no Microsoft call)', d.ok === false && d.code === 'bad_request', JSON.stringify(d))
const e = await (await call('invoice-mail-search', ad.token, { action: 'search_one', movement_id: '00000000-0000-0000-0000-000000000000' })).json()
check('admin search_one unknown movement → not_found', e.ok === false && e.code === 'not_found', JSON.stringify(e))
const s = await (await call('invoice-mail-search', ad.token, { action: 'status', month: '2026-11' })).json()
check('invoice-mail-search status still works (loadRecon + links/rules)', s.ok === true, JSON.stringify(s).slice(0, 200))
summary()
