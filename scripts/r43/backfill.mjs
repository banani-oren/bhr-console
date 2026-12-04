// R43 backfill: D1 (exact ח.פ), D2 (latest doc among duplicate cards), D3 (BSH + האוניברסיטה הפתוחה). Never overwrites an existing link.
// usage: node backfill.mjs [--apply]   (default: dry run, prints counts)
import { sql } from '../paperless-probe/_env.mjs'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
const APPLY = process.argv.includes('--apply')
const dg = (s) => String(s ?? '').replace(/\D/g, '')
const cl = (await sql('select id, name, company_id, tax_id, paperless_client_id, paperless_client_name, paperless_linked_at, paperless_link_source from clients order by name')).body
const pl = (await sql('select sid, name, tax_digits from paperless_clients')).body
const plBy = new Map(pl.map((p) => [p.sid, p]))
if (APPLY) { mkdirSync('backups', { recursive: true }); writeFileSync('backups/R43-clients-before.json', JSON.stringify(cl, null, 1)); console.log('backup written', cl.length) }
const byTax = new Map(); for (const p of pl) if (p.tax_digits) (byTax.get(p.tax_digits) ?? byTax.set(p.tax_digits, []).get(p.tax_digits)).push(p)
const d2 = existsSync('scripts/r43/out/d2.json') ? JSON.parse(readFileSync('scripts/r43/out/d2.json', 'utf8')) : null
const upd = []; const report = { auto_taxid: [], auto_latest_doc: [], manual_d3: [], d2_unresolved: [], skipped_linked: [] }
for (const c of cl) {
  if (c.paperless_client_id) { report.skipped_linked.push(c.name); continue }
  const k = dg(c.company_id) || dg(c.tax_id)
  if (!k) continue
  const m = byTax.get(k) ?? []
  if (m.length === 1) { upd.push({ id: c.id, sid: m[0].sid, name: m[0].name, src: 'auto_taxid' }); report.auto_taxid.push(c.name) }
  else if (m.length > 1) {
    let pick = null
    if (d2) {
      const best = m.map((x) => ({ x, dt: d2.filter((d) => d.sClientID === x.sid).map((d) => d.dt).sort().pop() ?? null })).filter((e) => e.dt)
      best.sort((a, b) => (a.dt < b.dt ? 1 : -1))
      if (best.length && (best.length === 1 || best[0].dt !== best[1].dt)) pick = best[0].x
      console.log('D2', c.name, JSON.stringify(best.map((e) => [e.x.sid, e.x.name, e.dt])))
    }
    if (pick) { upd.push({ id: c.id, sid: pick.sid, name: pick.name, src: 'auto_latest_doc' }); report.auto_latest_doc.push(`${c.name} -> ${pick.sid} ${pick.name}`) }
    else report.d2_unresolved.push(c.name)
  }
}
// D3 (verify both sIDs exist in the freshly synced cache)
const d3 = [['BSH', 'ow2rm66y7d', true], ['האוניברסיטה הפתוחה', 'ow2rm69z4z', false]]
const d3fill = []
for (const [name, sid, fillTax] of d3) {
  const c = cl.find((x) => x.name === name); const p = plBy.get(sid)
  if (!c) { console.log('D3 client missing', name); continue }
  if (!p) { console.log('D3 sID NOT in Paperless cache — skipping', name, sid); continue }
  if (c.paperless_client_id) { report.skipped_linked.push(name); continue }
  upd.push({ id: c.id, sid, name: p.name, src: 'manual' }); report.manual_d3.push(`${name} -> ${sid}`)
  if (fillTax && !dg(c.company_id)) d3fill.push({ id: c.id, tax: p.tax_digits })
}
console.log(JSON.stringify({ auto_taxid: report.auto_taxid.length, auto_latest_doc: report.auto_latest_doc, manual_d3: report.manual_d3, d2_unresolved: report.d2_unresolved, already_linked: report.skipped_linked.length, d3_taxid_fill: d3fill }, null, 1))
if (!APPLY) process.exit(0)
const lit = JSON.stringify(upd).replace(/\$/g, '')
const q = `update clients c set paperless_client_id = u.sid, paperless_client_name = u.name, paperless_linked_at = now(), paperless_link_source = u.src
 from jsonb_to_recordset($j$${lit}$j$::jsonb) as u(id uuid, sid text, name text, src text)
 where c.id = u.id and c.paperless_client_id is null returning c.id`
const r = await sql(q); console.log('updated', r.status, Array.isArray(r.body) ? r.body.length : JSON.stringify(r.body))
for (const f of d3fill) { const t = await sql(`update clients set company_id='${f.tax}' where id='${f.id}' and coalesce(btrim(company_id),'')=''`); console.log('BSH company_id fill', t.status) }
