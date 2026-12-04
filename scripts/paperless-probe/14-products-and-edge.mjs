import { call } from './_http.mjs'
import { env, mgmt, sql, REF } from './_env.mjs'
import { writeFileSync } from 'node:fs'
const out = (...a) => console.log(...a)
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000))
const keys = (await mgmt('/api-keys?reveal=true')).body
const svc = keys.find((k) => k.name === 'service_role')?.api_key, anon = keys.find((k) => k.name === 'anon')?.api_key
const base = `https://${REF}.supabase.co`
const email = `test-r42-${Date.now()}@example.com`, password = 'T!' + Math.random().toString(36).slice(2) + 'Zz9'
let uid
try {
  const cu = await fetch(`${base}/auth/v1/admin/users`, { method: 'POST', headers: { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: '[TEST-R42] probe' } }) })
  const cj = await cu.json(); uid = cj.id; out('throwaway user created', cu.status, !!uid)
  const ex = await sql(`select role from profiles where id='${uid}'`); out('profile row exists:', JSON.stringify(ex.body))
  if (!ex.body.length) await sql(`insert into profiles (id, full_name, email, role) values ('${uid}','[TEST-R42] probe','${email}','admin')`)
  else await sql(`update profiles set role='admin' where id='${uid}'`)
  const tok = await (await fetch(`${base}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json()
  out('signed in', !!tok.access_token)
  await wait(380)
  const p = await call('PUT', '/api/products/search', { sName: 'TEST-R42' })
  out('products.search TEST-R42 ->', p.status, p.json?.iCode ?? '', 'count', p.json?.products?.length)
  await wait(420)
  const e = await fetch(`${base}/functions/v1/paperless-probe`, { method: 'POST', headers: { apikey: anon, Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' }, body: '{}' })
  out('edge function ->', e.status, await e.text())
} catch (e) { out('ERROR', String(e).slice(0, 200)) }
finally {
  if (uid) {
    await sql(`delete from profiles where id='${uid}'`)
    const d = await fetch(`${base}/auth/v1/admin/users/${uid}`, { method: 'DELETE', headers: { apikey: svc, Authorization: `Bearer ${svc}` } })
    out('throwaway delete', d.status)
    const chk = await sql(`select (select count(*) from auth.users where id='${uid}') u, (select count(*) from profiles where id='${uid}') p`); out('remaining', JSON.stringify(chk.body))
  }
}
