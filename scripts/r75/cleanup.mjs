// node cleanup.mjs — removes ALL [TEST-R75] data (deals, events, e-mail log rows, PDFs, clients, mail connection, users) and proves 0 remain.
import { svc, sql, state, TAG, URL_, env } from './lib.mjs'
const s = state()
await sql(`delete from billing_event_emails where client_id in (select id from clients where name like '${TAG}%') or body like '%${TAG}%'`)
await sql(`update billing_events set paperless_issue_status = null, paperless_receipt_status = null where transaction_id in (select id from transactions where client_name like '${TAG}%')`)
for (const cid of [s.clientId, s.otherClientId].filter(Boolean)) {
  for (const pre of ['', 'receipts/']) {
    const x = await svc.storage.from('paperless-invoices').list(pre + cid, { limit: 1000 })
    if (x.data?.length) await svc.storage.from('paperless-invoices').remove(x.data.map((o) => `${pre}${cid}/${o.name}`))
  }
}
const r = await sql(`delete from transactions where client_name like '${TAG}%' returning id`)
console.log('deleted deals', Array.isArray(r.body) ? r.body.length : JSON.stringify(r.body))
await sql(`delete from clients where name like '${TAG}%'`)
for (const u of Object.values(s.users ?? {})) {
  await sql(`delete from ms_mail_connections where profile_id='${u.id}'`)
  await sql(`delete from profiles where id='${u.id}'`)
  const x = await fetch(`${URL_}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } })
  console.log('delete user', u.email, x.status)
}
const ids = [s.clientId, s.otherClientId].filter(Boolean).map((i) => `'${i}'`).join(',') || `'00000000-0000-0000-0000-000000000000'`
const left = await sql(`select (select count(*) from transactions where client_name like '${TAG}%') deals,
  (select count(*) from billing_events where description like '${TAG}%') events,
  (select count(*) from clients where name like '${TAG}%') clients,
  (select count(*) from billing_event_emails where client_id in (${ids}) or body like '%${TAG}%') email_log,
  (select count(*) from profiles where full_name like '${TAG}%') profiles,
  (select count(*) from auth.users where email like 'test-r75-%') auth_users,
  (select count(*) from ms_mail_connections m join auth.users u on u.id = m.profile_id where u.email like 'test-r75-%') mail_conns,
  (select count(*) from storage.objects where bucket_id='paperless-invoices' and (${[s.clientId, s.otherClientId].filter(Boolean).map((c) => `name like '%${c}%'`).join(' or ') || 'false'})) pdfs,
  (select count(*) from audit_log where row_label like '%${TAG}%' or actor_name like '${TAG}%') audit_rows_append_only`)
console.log('remaining:', JSON.stringify(left.body))
