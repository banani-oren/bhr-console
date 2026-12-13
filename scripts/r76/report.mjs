// Repair 76 — the dashboard numbers (נכנס / בפירעון / באיחור / חסר, target) + "בתהליך גיוס", real data, read-only.
// usage: node scripts/r76/report.mjs <label>  → prints + writes scripts/r76/out/report-<label>.json
import { mkdirSync, writeFileSync } from 'node:fs'
import { C, BASE, loadReal, dashboard } from './engine.mjs'
const label = process.argv[2] ?? 'now'
const d = await loadReal()
const { _pic, _cf, ...out } = dashboard(process.argv.includes('--base') ? BASE : C, d)
const vp = (l) => (l.desc ?? '').includes('VP marketing') || (l.dealId === '6b02dfc5-0dd2-4019-9868-b1bcc38065df')
out.vpMarketing = {
  dashboardUpcoming: _pic.row2.items.filter((i) => i.dealId === '6b02dfc5-0dd2-4019-9868-b1bcc38065df').map((i) => [i.desc, i.amount, i.due]),
  cashflowInflows: _cf.months.flatMap((m) => [...m.invoiced, ...m.overdue, ...m.planned]).filter(vp).map((l) => [l.id, l.desc, (l.amount / 100).toFixed(2), l.date]),
  pipeline: _cf.pipeline.filter(vp).map((l) => [(l.amount / 100).toFixed(2), l.flag]),
}
console.log(JSON.stringify({ label, today: d.today, ...out }, null, 1))
mkdirSync('scripts/r76/out', { recursive: true })
writeFileSync(`scripts/r76/out/report-${label}.json`, JSON.stringify({ label, today: d.today, ...out }, null, 1))
