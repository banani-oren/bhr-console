// Repair 56 — the DEPLOYED functions: role gates + refusals that end before any Paperless / Microsoft call.
import { signIn, makeDeal, makeInvoicedDeal, URL_, env } from './lib.mjs'
let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
const call = async (fn, token, body) => {
  const r = await fetch(`${URL_}/functions/v1/${fn}`, { method: 'POST', headers: { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${token ?? env.VITE_SUPABASE_ANON_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  let j = null; try { j = await r.json() } catch {}
  return { status: r.status, j }
}
const d = await makeInvoicedDeal({ fake: true })
const noInv = await makeDeal({ fake: true })
for (const role of ['administration', 'recruiter']) {
  const u = await signIn(role)
  const r = await call('paperless-receipt', u.token, { action: 'preview', event_id: d.ev.id })
  check(`deployed paperless-receipt: ${role} → 403`, r.status === 403, JSON.stringify(r))
  const s = await call('send-billing-email', u.token, { kind: 'receipt', event_id: d.ev.id, to: ['a@example.com'], body: 'x' })
  check(`deployed send-billing-email (receipt): ${role} → 403`, s.status === 403, JSON.stringify(s))
}
const anon = await call('paperless-receipt', null, { action: 'preview', event_id: d.ev.id })
check('deployed paperless-receipt: anon → 401', anon.status === 401, JSON.stringify(anon))
const a = await signIn('admin')
const r1 = await call('paperless-receipt', a.token, { action: 'preview', event_id: noInv.events[1].id, payments: { main: { method: 2, amount_agorot: 70800 }, withholding_agorot: null } })
check('deployed admin preview on a row without an invoice → "יש להפיק חשבון עסקה תחילה" (no Paperless call)', r1.j?.ok === false && r1.j.error === 'יש להפיק חשבון עסקה תחילה', JSON.stringify(r1))
const r2 = await call('paperless-receipt', a.token, { action: 'preview', event_id: d.ev.id, payments: { main: { method: 2, amount_agorot: 1 }, withholding_agorot: null } })
check('deployed admin preview with bad payment lines → bad_payments (no Paperless call)', r2.j?.code === 'bad_payments', JSON.stringify(r2))
const r3 = await call('paperless-receipt', a.token, { action: 'bogus', event_id: d.ev.id })
check('deployed unknown action → 400', r3.status === 400)
const r4 = await call('send-billing-email', a.token, { kind: 'receipt', event_id: d.ev.id, to: ['a@example.com'], body: 'x' })
check('deployed send (receipt) on a row without a receipt → no_pdf (no Microsoft call)', r4.j?.code === 'no_pdf', JSON.stringify(r4))
console.log(`\n${n - fails}/${n} passed`)
process.exit(fails ? 1 : 0)
