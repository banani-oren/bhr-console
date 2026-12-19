// Repair 82 Part B first run (READ-ONLY on the mailbox, NO drafts): for every supplier of a "חסרה חשבונית" row of 10–11/2026 →
// channel → address / URL → source (the DEPLOYED invoice-mail-search `contacts`, as the [TEST-R82] admin; the found contacts are
// cached in supplier_contacts for the console). Output: stdout table + out/first-run.json (git-ignored).
import { mkdirSync, writeFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { state, env, URL_ } from './lib.mjs'
const { load, NEW } = await import('./audit-load.mjs')
const d = await load()
const r = NEW.reconcileExpenses({ ...d.base, categoryRules: d.categoryRules, approvals: d.approvals })
const rows = r.movements.filter((x) => (x.status === 'missing' || x.status === 'pending_source') && !x.proposal && x.m.txn_date >= '2026-10-01' && x.m.txn_date <= '2026-11-30')
const groups = new Map()
for (const x of rows) { const g = groups.get(x.m.merchant_norm) ?? { key: x.m.merchant_norm, name: x.m.description.trim(), n: 0, sum: 0 }; g.n++; g.sum += x.m.amount; groups.set(g.key, g) }
const list = [...groups.values()].sort((a, b) => b.sum - a.sum)
console.log(`missing rows 10–11/2026 (no proposal): ${rows.length} · suppliers: ${list.length}`)
const c = createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
const u = state().users.admin
const { data: s, error } = await c.auth.signInWithPassword({ email: u.email, password: u.password })
if (error) throw error
const out = []
for (let i = 0; i < list.length; i += 8) {
  const keys = list.slice(i, i + 8).map((g) => g.key)
  const t = Date.now()
  const res = await fetch(`${URL_}/functions/v1/invoice-mail-search`, { method: 'POST', headers: { Authorization: `Bearer ${s.session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'contacts', supplier_keys: keys, refresh: process.argv.includes('--refresh') }) })
  const j = await res.json().catch(() => ({ ok: false, error: `http ${res.status}` }))
  if (!j.ok) { console.log('chunk failed', i, res.status, JSON.stringify(j).slice(0, 200)); continue }
  if (j.mail_error) console.log('mail_error:', j.mail_error)
  if (j.partial) console.log('partial chunk', i)
  out.push(...j.contacts)
  console.log(`chunk ${i / 8 + 1}: ${j.contacts.length} in ${Math.round((Date.now() - t) / 1000)}s`)
}
const ils = (ag) => `₪${(ag / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
const SRC = { mailbox: 'מייל (שולח חשבונית)', reply_to: 'מייל (Reply-To)', domain: 'מייל (כתובת של הספק)', web: 'אתר הספק', portal_list: 'רשימת אזור אישי', manual: '—', paperless: 'פייפרלס' }
console.log('\nספק → ערוץ → כתובת / URL → מקור')
for (const g of list) {
  const x = out.find((o) => o.supplier_key === g.key)
  if (!x) { console.log(`${g.name} (${g.n} · ${ils(g.sum)}) → לא נבדק`); continue }
  const where = x.channel === 'email' ? x.address : x.channel === 'portal' ? x.url : 'לא מצאתי כתובת — הוסף ידנית'
  console.log(`${g.name} (${g.n} · ${ils(g.sum)}) → ${x.channel} → ${where} → ${SRC[x.source] ?? x.source}${x.source_date ? ` ${x.source_date}` : ''}`)
}
const cnt = (ch) => out.filter((o) => o.channel === ch).length
const bySrc = Object.fromEntries(Object.keys(SRC).map((k) => [k, out.filter((o) => o.source === k && o.channel !== 'none').length]))
console.log(`\ncounts: suppliers ${list.length} · e-mail ${cnt('email')} · portal ${cnt('portal')} · none ${cnt('none')} · by source ${JSON.stringify(bySrc)}`)
mkdirSync('scripts/r82/out', { recursive: true })
writeFileSync('scripts/r82/out/first-run.json', JSON.stringify({ list, out }, null, 1))
