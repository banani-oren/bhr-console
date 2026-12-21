// Repair 85b: apply the handle_new_user migration (UTF-8 file body) and turn public sign-up off (Auth config); verify both.
import { readFileSync } from 'node:fs'
import { sql, env } from '../r76/lib.mjs'
const r = await sql(readFileSync('supabase/migrations/20261221_2_repair85b_no_open_signup.sql', 'utf8'))
console.log('migration', r.status)
const def = (await sql(`select pg_get_functiondef('public.handle_new_user'::regproc) d`)).body[0].d
console.log('trigger ignores metadata role:', !/raw_user_meta_data->>'role'/.test(def) && /'inactive'/.test(def))
const H = { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' }
const U = 'https://api.supabase.com/v1/projects/szunbwkmldepkwpxojma/config/auth'
const p = await fetch(U, { method: 'PATCH', headers: H, body: JSON.stringify({ disable_signup: true }) })
console.log('auth config PATCH', p.status)
const c = await (await fetch(U, { headers: H })).json()
console.log('disable_signup =', c.disable_signup)
