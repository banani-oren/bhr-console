// Throwaway [TEST-R43] users. usage: node users.mjs create|delete
import { env, REF, sql } from '../paperless-probe/_env.mjs'
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
const URL_ = `https://${REF}.supabase.co`
const H = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' }
const F = new URL('./.users.json', import.meta.url)
const roles = ['admin', 'administration', 'recruiter']
if (process.argv[2] === 'create') {
  const out = {}
  for (const role of roles) {
    const email = `test-r43-${role}@example.com`
    const password = 'R43-' + Math.random().toString(36).slice(2) + 'Aa1!'
    const r = await fetch(`${URL_}/auth/v1/admin/users`, { method: 'POST', headers: H, body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: `[TEST-R43] ${role}` } }) })
    const j = await r.json()
    if (!r.ok) { console.log('create fail', role, r.status, j.msg || j.message); continue }
    out[role] = { id: j.id, email, password }
    const u = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${j.id}', '[TEST-R43] ${role}', '${email}', '${role}', true, 'active') on conflict (id) do update set role='${role}', full_name='[TEST-R43] ${role}', password_set=true`)
    console.log(role, j.id, 'profile', u.status, JSON.stringify(u.body).slice(0, 200))
  }
  writeFileSync(F, JSON.stringify(out))
} else if (process.argv[2] === 'delete') {
  const out = existsSync(F) ? JSON.parse(readFileSync(F, 'utf8')) : {}
  for (const [role, u] of Object.entries(out)) {
    await sql(`delete from profiles where id='${u.id}'`)
    const r = await fetch(`${URL_}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers: H })
    console.log('delete', role, r.status)
  }
  const left = await sql("select count(*) n from profiles where full_name like '[TEST-R43]%'")
  const left2 = await sql("select count(*) n from auth.users where email like 'test-r43-%'")
  console.log('remaining profiles', JSON.stringify(left.body), 'auth users', JSON.stringify(left2.body))
}
