// node deployed.mjs roles | preview   — calls the DEPLOYED paperless-invoice function as throwaway users.
// "preview" makes ONE real Paperless call (bIsPreview:true) — max 3 in the whole phase, spaced ≥ 7 min apart.
import { signIn, makeDeal, svc, URL_, env } from './lib.mjs'
const call = async (token, body) => {
  const r = await fetch(`${URL_}/functions/v1/paperless-invoice`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, json: await r.json().catch(() => null) }
}
const mode = process.argv[2]
if (mode === 'roles') {
  const d = await makeDeal()
  for (const role of ['recruiter', 'administration', 'admin']) {
    const u = await signIn(role)
    for (const action of ['preview', 'issue', 'reconcile', 'fetch_pdf']) {
      if (role === 'admin') continue // admin path is exercised by the real preview run only
      const r = await call(u.token, { action, event_id: d.events[1].id })
      console.log(role, action, r.status, JSON.stringify(r.json))
    }
  }
  const noauth = await fetch(`${URL_}/functions/v1/paperless-invoice`, { method: 'POST', headers: { apikey: env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: '{}' })
  console.log('no JWT →', noauth.status)
  const ev = (await svc.from('billing_events').select('paperless_issue_status').eq('id', d.events[1].id).single()).data
  console.log('event untouched:', JSON.stringify(ev))
} else if (mode === 'preview') {
  const d = await makeDeal()
  const u = await signIn('admin')
  const r = await call(u.token, { action: 'preview', event_id: d.events[Number(process.argv[3] ?? 1)].id })
  console.log(r.status, JSON.stringify(r.json))
  console.log('event after preview:', JSON.stringify((await svc.from('billing_events').select('paperless_issue_status,invoice_number').eq('id', d.events[Number(process.argv[3] ?? 1)].id).single()).data))
}
