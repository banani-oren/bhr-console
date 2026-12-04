// usage: node invoke.mjs <role|anon>   — calls paperless-clients {action:'sync'} as a throwaway user
import { env, REF } from '../paperless-probe/_env.mjs'
import { readFileSync } from 'node:fs'
const role = process.argv[2]
const U = `https://${REF}.supabase.co`
let token = env.VITE_SUPABASE_ANON_KEY
if (role !== 'anon') {
  const u = JSON.parse(readFileSync(new URL('./.users.json', import.meta.url), 'utf8'))[role]
  const r = await fetch(`${U}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: u.email, password: u.password }) })
  token = (await r.json()).access_token
}
const r = await fetch(`${U}/functions/v1/paperless-clients`, { method: 'POST', headers: { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'sync' }) })
const t = await r.text()
console.log(role, r.status, t.slice(0, 400))
