// Repair 58 — the DEPLOYED functions answer and keep their gates. No request here can reach Paperless:
// anon (no JWT) / recruiter / מנהלה are refused before any action; admin gets an unknown event id (refused before Paperless).
import { URL_, env, signIn } from './lib.mjs'
let fails = 0
const check = (n, c, x = '') => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + x}`) }
const call = async (fn, token, body) => {
  const r = await fetch(`${URL_}/functions/v1/${fn}`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: env.VITE_SUPABASE_ANON_KEY, ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) })
  return { status: r.status, text: await r.text() }
}
const bogus = '00000000-0000-0000-0000-000000000058'
for (const fn of ['paperless-invoice', 'paperless-receipt']) {
  const a = await call(fn, null, { action: 'preview', event_id: bogus })
  check(`${fn}: no JWT → 401`, a.status === 401, a.status + a.text.slice(0, 80))
  for (const role of ['recruiter', 'administration']) {
    const u = await signIn(role)
    const r = await call(fn, u.token, { action: 'issue', event_id: bogus })
    check(`${fn}: ${role} → 403`, r.status === 403, r.status + r.text.slice(0, 80))
  }
  const ad = await signIn('admin')
  const r = await call(fn, ad.token, { action: 'fetch_pdf', event_id: bogus })
  check(`${fn}: admin + unknown event → refused without Paperless (${r.status})`, r.status >= 400 || /"ok":false/.test(r.text), r.status + r.text.slice(0, 120))
}
console.log(fails ? `${fails} FAILED` : 'deployed gates OK')
