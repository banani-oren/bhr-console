// node cleanup.mjs [deals|all] — removes [TEST-R57] data. "deals" = deals/events/storage only (between harness runs);
// "all" = also the TEST clients and the throwaway users/profiles. Verifies 0 remain.
// Deals are deleted with plain SQL (delete_transaction needs auth.uid() — not available via the service role).
import { svc, sql, state, TAG, URL_, env } from './lib.mjs'
const mode = process.argv[2] ?? 'deals'
const s = state()

// 0. e-mail log rows of the test clients + stored/moved PDFs
await sql(`delete from billing_event_emails where client_id in (select id from clients where name like '${TAG}%') or body like '%${TAG}%'`)
// 1. reset Paperless states so the delete guard lets the rows go (service role is allowed to).
await sql(`update billing_events set paperless_issue_status = null, paperless_receipt_status = null where transaction_id in (select id from transactions where client_name like '${TAG}%')`)
// 2. storage objects under the TEST client folders
for (const cid of [s.clientId, s.unlinkedClientId, s.fakeClientId].filter(Boolean)) {
  const { data } = await svc.storage.from('paperless-invoices').list(cid, { limit: 1000 })
  if (data?.length) await svc.storage.from('paperless-invoices').remove(data.map((o) => `${cid}/${o.name}`))
  for (const pre of ['receipts/', 'released/receipts/']) {
    const x = await svc.storage.from('paperless-invoices').list(pre + cid, { limit: 1000 })
    if (x.data?.length) await svc.storage.from('paperless-invoices').remove(x.data.map((o) => `${pre}${cid}/${o.name}`))
  }
  const rel = await svc.storage.from('paperless-invoices').list('released/' + cid, { limit: 1000 })
  if (rel.data?.length) await svc.storage.from('paperless-invoices').remove(rel.data.map((o) => `released/${cid}/${o.name}`))
}
// 3. deals (events cascade)
const r = await sql(`delete from transactions where client_name like '${TAG}%' returning id`)
console.log('deleted deals', Array.isArray(r.body) ? r.body.length : JSON.stringify(r.body))

if (mode === 'all') {
  await sql(`delete from clients where name like '${TAG}%'`)
  for (const u of Object.values(s.users ?? {})) {
    await sql(`delete from profiles where id='${u.id}'`)
    const x = await fetch(`${URL_}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } })
    console.log('delete user', u.email, x.status)
  }
}
const left = await sql(`select (select count(*) from transactions where client_name like '${TAG}%') deals,
  (select count(*) from billing_events where description like '${TAG}%') events,
  (select count(*) from clients where name like '${TAG}%') clients,
  (select count(*) from profiles where full_name like '${TAG}%') profiles,
  (select count(*) from auth.users where email like 'test-r57-%') auth_users,
  (select count(*) from storage.objects where bucket_id='paperless-invoices') pdfs,
  (select count(*) from billing_event_emails where body like '%${TAG}%') emails,
  (select count(*) from ms_mail_connections where ms_upn like '%test-r57%' or profile_id in (select id from profiles where full_name like '${TAG}%')) conns`)
console.log('remaining', JSON.stringify(left.body))
