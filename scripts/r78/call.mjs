// node scripts/r78/call.mjs <action> — calls the DEPLOYED pnl-sync as the [TEST-R78] admin (load_idit is READ-ONLY on the
// mailbox; sync_income = ONE read-only Paperless search). Prints the JSON answer.
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import { state } from './lib.mjs'
const env = Object.fromEntries(readFileSync('.env.local', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]))
const url = env.VITE_SUPABASE_URL
const c = createClient(url, env.VITE_SUPABASE_ANON_KEY)
const u = state().users.admin
const { data, error } = await c.auth.signInWithPassword({ email: u.email, password: u.password })
if (error) throw error
const t = Date.now()
const r = await fetch(`${url}/functions/v1/pnl-sync`, { method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: process.argv[2] ?? 'status' }) })
console.log(r.status, Math.round((Date.now() - t) / 1000) + 's', JSON.stringify(await r.json().catch(() => null), null, 1).slice(0, 4000))
