// Repair 87: READ-ONLY real run (DEPLOYED invoice-mail-search `contacts`, preview:true = nothing is stored, no draft) over every
// supplier with a missing invoice (all months, no proposal rows). node scripts/r87/run.mjs before|after → out/<name>.json
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { state, env, URL_ } from './lib.mjs'
const label = process.argv[2] ?? 'before', CH = Number(process.argv[3] ?? 6)
mkdirSync('scripts/r87/out', { recursive: true })
const LF = 'scripts/r87/out/suppliers.json'
let list
if (existsSync(LF)) list = JSON.parse(readFileSync(LF, 'utf8'))
else {
  const { load, NEW } = await import('../r82/audit-load.mjs')
  const d = await load()
  const r = NEW.reconcileExpenses({ ...d.base, categoryRules: d.categoryRules, approvals: d.approvals })
  const g = new Map()
  for (const x of r.movements.filter((x) => (x.status === 'missing' || x.status === 'pending_source') && !x.proposal)) { const o = g.get(x.m.merchant_norm) ?? { key: x.m.merchant_norm, name: x.m.description.trim(), n: 0, sum: 0, sources: [] }; o.n++; o.sum += x.m.amount; if (!o.sources.includes(x.m.source)) o.sources.push(x.m.source); g.set(o.key, o) }
  list = [...g.values()].sort((a, b) => b.sum - a.sum)
  writeFileSync(LF, JSON.stringify(list, null, 1))
}
console.log('suppliers', list.length, 'rows', list.reduce((s, x) => s + x.n, 0))
const c = createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
const u = state().users.admin
const { data: s, error } = await c.auth.signInWithPassword({ email: u.email, password: u.password }); if (error) throw error
const out = {}, F = `scripts/r87/out/${label}.json`
if (existsSync(F)) Object.assign(out, JSON.parse(readFileSync(F, 'utf8')))
let todo = list.map((x) => x.key).filter((k) => !out[k]), stuck = 0
while (todo.length && stuck < 4) {
  const keys = todo.slice(0, CH), t = Date.now()
  const res = await fetch(`${URL_}/functions/v1/invoice-mail-search`, { method: 'POST', headers: { Authorization: `Bearer ${s.session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'contacts', supplier_keys: keys, refresh: true, preview: true, web_budget: 0 }) })
  const j = await res.json().catch(() => ({ ok: false }))
  if (!j.ok) { console.log('failed', res.status, JSON.stringify(j).slice(0, 200)); stuck++; continue }
  for (const x of j.contacts) out[x.supplier_key] = x
  console.log(keys.length, '→', j.contacts.length, j.partial ? 'partial' : '', j.mail_error ?? '', JSON.stringify(j.stages ?? ''), Math.round((Date.now() - t) / 1000) + 's')
  stuck = j.contacts.length ? 0 : stuck + 1
  writeFileSync(F, JSON.stringify(out, null, 1))
  todo = list.map((x) => x.key).filter((k) => !out[k])
}
const v = Object.values(out), n = (ch) => v.filter((x) => x.channel === ch).length
console.log(`${label}: e-mail ${n('email')} · portal ${n('portal')} · none ${n('none')} · not checked ${todo.length}`)
