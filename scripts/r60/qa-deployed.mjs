// Repair 60 — the DEPLOYED functions accept the new action and keep the gates. No call reaches Paperless:
// מנהלה/recruiter → 403 before anything; admin on a TEST hand-typed row → not_issued (refused before any Paperless call).
import { signIn, makeInvoicedDeal, URL_, env } from './lib.mjs'
let n = 0, f = 0
const check = (name, c, x = '') => { n++; if (!c) f++; console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : '  ' + x}`) }
const d = await makeInvoicedDeal({ fake: true, events: [{ amount: 10080, status: 'to_bill' }], eventIndex: 0, invoiceNumber: '89999' })
for (const fn of ['paperless-invoice', 'paperless-receipt']) {
  for (const role of ['administration', 'recruiter', 'admin']) {
    const s = await signIn(role)
    const r = await fetch(`${URL_}/functions/v1/${fn}`, { method: 'POST', headers: { Authorization: `Bearer ${s.token}`, apikey: env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'refresh_allocation', event_id: d.ev.id }) })
    const j = await r.json().catch(() => ({}))
    if (role === 'admin') check(`${fn} admin, hand-typed TEST row → 200 not_issued (no Paperless call)`, r.status === 200 && j.ok === false && j.code === 'not_issued', r.status + ' ' + JSON.stringify(j))
    else check(`${fn} ${role} → 403`, r.status === 403, String(r.status))
  }
}
console.log(`${n - f}/${n} passed`); process.exit(f ? 1 : 0)
