// Repair 61 — the DEPLOYED paperless-receipt function, only with requests refused BEFORE any Paperless call (never reaches the
// real API): issue / preview / reconcile → receipt_issue_disabled; link_confirm with a forged token; link_search on an event
// without a חשבון עסקה; role gates. [TEST-R56] users + data only.
import { URL_, env, signIn, makeDeal, makeInvoicedDeal, getEvent } from '../r56/lib.mjs'
let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
const call = async (token, body) => {
  const r = await fetch(`${URL_}/functions/v1/paperless-receipt`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, json: await r.json().catch(() => null) }
}
const adm = await signIn('admin')
const d = await makeInvoicedDeal({ fake: true })
const before = await getEvent(d.ev.id)
for (const action of ['issue', 'preview', 'reconcile']) {
  const r = await call(adm.token, { action, event_id: d.ev.id, payments: { main: { method: 2, amount_agorot: 70800 }, withholding_agorot: null } })
  check(`deployed ${action} → receipt_issue_disabled`, r.status === 200 && r.json?.code === 'receipt_issue_disabled' && r.json?.error === 'חשבונית מס/קבלה מופקת רק כמסמך המשך בפייפרלס', JSON.stringify(r))
}
check('row untouched (no claim)', JSON.stringify(await getEvent(d.ev.id)) === JSON.stringify(before))
const forged = await call(adm.token, { action: 'link_confirm', event_id: d.ev.id, token: 'eyJlIjoiYSJ9.AAAA' })
check('deployed link_confirm with a forged token → bad_token', forged.json?.code === 'bad_token', JSON.stringify(forged))
const nb = await makeDeal({ fake: true })
const ls = await call(adm.token, { action: 'link_search', event_id: nb.events[1].id })
check('deployed link_search without a חשבון עסקה → refused before Paperless', ls.json?.code === 'no_invoice', JSON.stringify(ls))
check('unknown action → 400', (await call(adm.token, { action: 'nope', event_id: d.ev.id })).status === 400)
for (const role of ['administration', 'recruiter']) {
  const u = await signIn(role)
  for (const action of ['link_search', 'link_confirm', 'issue']) check(`deployed ${role} ${action} → 403`, (await call(u.token, { action, event_id: d.ev.id })).status === 403)
}
check('no JWT → 401', (await fetch(`${URL_}/functions/v1/paperless-receipt`, { method: 'POST', body: '{}' })).status === 401)
console.log(`\n${n - fails}/${n} passed${fails ? ` — ${fails} FAILED` : ''}`)
process.exit(fails ? 1 : 0)
