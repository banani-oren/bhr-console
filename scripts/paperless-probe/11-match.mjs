import { readFileSync, writeFileSync } from 'node:fs'
import { sql } from './_env.mjs'
const pl = JSON.parse(readFileSync('scripts/paperless-probe/out/clients-list-try.json', 'utf8')).clients
const q = await sql('select id, name, company_id, tax_id, email, status from clients order by name')
if (q.status >= 300) { console.log('sql failed', q.status); process.exit(1) }
const cc = q.body
const dg = (s) => String(s ?? '').replace(/\D/g, '')
const byTax = new Map()
for (const p of pl) { const k = dg(p.sNumber); if (!k) continue; (byTax.get(k) ?? byTax.set(k, []).get(k)).push(p) }
const rows = []; const cnt = { a: 0, b: 0, c: 0, d: 0 }
const usedPl = new Set()
for (const c of cc) {
  const k = dg(c.company_id) || dg(c.tax_id)
  let cat, m = []
  if (!k) cat = 'b_no_tax_id'
  else { m = byTax.get(k) ?? []; cat = m.length === 0 ? 'c_no_paperless_match' : m.length === 1 ? 'a_exact' : 'a_exact_multi(d)'; m.forEach((x) => usedPl.add(x.sID)) }
  rows.push([cat, c.id, c.name, c.status, k, m.map((x) => x.sID).join('|'), m.map((x) => x.sBusinessName).join('|')])
}
for (const [k, v] of byTax) if (v.length > 1) rows.push(['d_paperless_dup_taxid', '', '', '', k, v.map((x) => x.sID).join('|'), v.map((x) => x.sBusinessName).join('|')])
const plOnly = pl.filter((p) => !usedPl.has(p.sID))
for (const p of plOnly) rows.push(['e_paperless_only', '', '', '', dg(p.sNumber), p.sID, p.sBusinessName])
const tally = {}; rows.forEach((r) => (tally[r[0]] = (tally[r[0]] || 0) + 1))
console.log('console clients', cc.length, 'paperless clients', pl.length, tally)
const esc = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"'
const head = ['category', 'console_client_id', 'console_name', 'console_status', 'tax_digits', 'paperless_sID', 'paperless_name']
writeFileSync('C:/Users/Oren/BHR Console/plans/paperless-client-matching-R42.csv', '\uFEFF' + [head, ...rows].map((r) => r.map(esc).join(',')).join('\r\n'))
console.log('csv rows', rows.length)
