// Repair 85b: after the team_members lock — logged-in staff still read it (REST with a real login), the live pages still load.
import { readFileSync } from 'node:fs'
import { env } from '../r76/lib.mjs'
import { launch, sleep } from './cdp.mjs'
const st = JSON.parse(readFileSync(`${process.env.TEMP}/r85-state.json`, 'utf8'))
let pass = 0, fail = 0; const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : ' ' + d}`) }
for (const role of ['admin', 'recruiter']) {
  const u = st.users[role]
  const t = await (await fetch(`${env.VITE_SUPABASE_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: u.email, password: u.password }) })).json()
  const r = await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/team_members?select=id`, { headers: { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${t.access_token}` } })
  const b = await r.json()
  ok(`${role} (logged in): team_members readable`, r.status === 200 && Array.isArray(b) && b.length >= 1, `${r.status} ${JSON.stringify(b).slice(0, 100)}`)
}
const p = await launch('admin', 1440)
for (const path of ['/', '/team', '/users', '/hours', '/transactions']) {
  await p.nav('https://app.banani-hr.com' + path, 6000)
  const s = JSON.parse(await p.ev(`JSON.stringify({ path: location.pathname, err: /שגיאה|error/i.test(document.querySelector('main')?.innerText ?? ''), text: (document.querySelector('main')?.innerText ?? '').length })`))
  ok(`live ${path}: loads for admin, no error text`, s.path === path && !s.err && s.text > 50, JSON.stringify(s))
}
p.close()
console.log(`\n${pass} passed, ${fail} failed`)
