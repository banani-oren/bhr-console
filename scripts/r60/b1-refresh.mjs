// Repair 60 Part B1 — "רענן מספר הקצאה" for the REAL bill 10184 through the SAME deployed code path the button uses
// (paperless-invoice action refresh_allocation). A throwaway [TEST-R60] admin passes the role gate only (the writes run as
// the service role, like every finalizing write). ONE real Paperless documents.search; logged. The user is deleted after.
import { appendFileSync, writeFileSync } from 'node:fs'
import { svc, sql, anon, URL_, env, TAG } from './lib.mjs'
const EV = '23e09f9e-6468-48ac-a2ed-cc5de52c2f05'
const before = (await svc.from('billing_events').select('invoice_number, paperless_issue_status, paperless_document_id, paperless_tax_confirm, paperless_pdf_path').eq('id', EV).single()).data
console.log('before', JSON.stringify(before))
if (before.invoice_number !== '10184' || before.paperless_tax_confirm) throw new Error('unexpected state — stop')
const { data: old } = await svc.storage.from('paperless-invoices').download(before.paperless_pdf_path)
writeFileSync('scripts/r60/out/10184-before.pdf', Buffer.from(await old.arrayBuffer()))
const email = 'test-r60-b1@example.com', password = 'R60b1-' + Math.random().toString(36).slice(2) + 'Aa1!'
const { data: u, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} b1` } })
if (error) throw new Error(error.message)
try {
  await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${u.user.id}', '${TAG} b1', '${email}', 'admin', true, 'active') on conflict (id) do update set role='admin', full_name='${TAG} b1', password_set=true, status='active'`)
  const c = anon(); const { data: s } = await c.auth.signInWithPassword({ email, password })
  const t = new Date().toISOString()
  const r = await fetch(`${URL_}/functions/v1/paperless-invoice`, { method: 'POST', headers: { Authorization: `Bearer ${s.session.access_token}`, apikey: env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'refresh_allocation', event_id: EV }) })
  const j = await r.json()
  appendFileSync('scripts/r60/out/calls.log', `${t} deployed paperless-invoice refresh_allocation (bill 10184) → 1 PUT /api/documents/search {sClientID,sDocNumber:"10184",dtStart,dtEnd} -> HTTP ${r.status} ${JSON.stringify(j)}\n`)
  console.log('call', t, r.status, JSON.stringify(j))
} finally {
  await sql(`delete from profiles where id='${u.user.id}'`)
  const x = await fetch(`${URL_}/auth/v1/admin/users/${u.user.id}`, { method: 'DELETE', headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } })
  console.log('throwaway admin deleted', x.status)
}
const after = (await svc.from('billing_events').select('invoice_number, status, paperless_issue_status, paperless_tax_confirm, paperless_pdf_path').eq('id', EV).single()).data
console.log('after', JSON.stringify(after))
if (after.paperless_pdf_path) {
  const { data: nw } = await svc.storage.from('paperless-invoices').download(after.paperless_pdf_path)
  writeFileSync('scripts/r60/out/10184-after.pdf', Buffer.from(await nw.arrayBuffer()))
}
