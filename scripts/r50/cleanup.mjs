// node scripts/r50/cleanup.mjs [deals|all] — removes [TEST-R50] data and verifies 0 remain (deals = between runs; all = also clients + users).
import { svc, sql, state, TAG, URL_, env } from './lib.mjs'
const mode = process.argv[2] ?? 'deals'
const s = state()
await sql(`delete from billing_event_emails where client_id in (select id from clients where name like '${TAG}%') or body like '%${TAG}%' or subject like '%${TAG}%'`)
await sql(`update billing_events set paperless_issue_status = null where transaction_id in (select id from transactions where client_name like '${TAG}%')`)
for (const cid of [s.clientId, s.otherClientId].filter(Boolean)) {
  const { data } = await svc.storage.from('paperless-invoices').list(cid, { limit: 1000 })
  if (data?.length) await svc.storage.from('paperless-invoices').remove(data.map((o) => `${cid}/${o.name}`))
}
const r = await sql(`delete from transactions where client_name like '${TAG}%' returning id`)
console.log('deleted deals', Array.isArray(r.body) ? r.body.length : JSON.stringify(r.body))
await sql(`delete from ms_mail_connections where profile_id in (select id from profiles where full_name like '${TAG}%')`)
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
  (select count(*) from auth.users where email like 'test-r50-%') auth_users,
  (select count(*) from storage.objects where bucket_id='paperless-invoices' and name like any (array['${s.clientId ?? 'none'}/%','${s.otherClientId ?? 'none'}/%'])) pdfs,
  (select count(*) from billing_event_emails where body like '%${TAG}%' or subject like '%${TAG}%') emails,
  (select count(*) from ms_mail_connections where profile_id in (select id from profiles where full_name like '${TAG}%')) conns,
  (select count(*) from audit_log where changes::text like '%${TAG}%' or row_label like '%${TAG}%') audit_rows_append_only`)
console.log('remaining', JSON.stringify(left.body))
