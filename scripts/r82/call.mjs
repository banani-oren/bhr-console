// node scripts/r82/call.mjs <action> [jsonExtra] [outFile] — calls a DEPLOYED edge fn (default invoice-mail-search; env R82_FN) as the [TEST-R82] admin.
// outFile (optional) receives the full JSON (keep it OUTSIDE the repo — payslip numbers); stdout gets a short summary.
import { createClient } from '@supabase/supabase-js'
import { writeFileSync } from 'node:fs'
import { state, env, URL_ } from './lib.mjs'
const c = createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
const u = state().users.admin
const { data, error } = await c.auth.signInWithPassword({ email: u.email, password: u.password })
if (error) throw error
const t = Date.now()
const body = { action: process.argv[2] ?? 'status', ...(process.argv[3] ? JSON.parse(process.argv[3]) : {}) }
const r = await fetch(`${URL_}/functions/v1/${process.env.R82_FN ?? "invoice-mail-search"}`, { method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const j = await r.json().catch(() => null)
if (process.argv[4]) { writeFileSync(process.argv[4], JSON.stringify(j, null, 1)); console.log(r.status, Math.round((Date.now() - t) / 1000) + 's', 'written') }
else console.log(r.status, Math.round((Date.now() - t) / 1000) + 's', JSON.stringify(j, null, 1).slice(0, 6000))
