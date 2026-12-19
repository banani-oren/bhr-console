// Repair 81 Part A "First run" (READ-ONLY): run the entry checks over 01–11/2026 on the real data; counts per check + the
// top 15 findings. Writes nothing (the stored run is done by the entry-checks edge function). Output → stdout + out/ (git-ignored).
import { mkdirSync, writeFileSync } from 'node:fs'
import { M } from './bundle.mjs'
import { load } from './data.mjs'
const d = await load()
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const docs = d.expenses.filter((e) => e.doc_date <= '2026-11-30')
const t0 = Date.now()
const f = M.runEntryChecks({ expenses: docs, recon: d.recon, decisions: d.decisions, aliases: d.aliases, links: d.links, seriesRules: d.seriesRules, today })
console.log(`recon ${d.tRecon} ms · checks ${Date.now() - t0} ms · docs ${docs.filter((e) => !e.removed_at).length}`)
const by = {}
for (const x of f) { by[x.code] ??= { error: 0, warning: 0 }; by[x.code][x.severity]++ }
console.log('errors', f.filter((x) => x.severity === 'error').length, '· warnings', f.filter((x) => x.severity === 'warning').length)
for (const c of M.EC_CODES) console.log(`  ${M.EC_TITLE[c].padEnd(28)} ${JSON.stringify(by[c] ?? { error: 0, warning: 0 })}`)
const eById = new Map(d.expenses.map((e) => [e.id, e]))
const all = process.argv.includes('--all')
const list = all ? f : f.slice(0, 15)
console.log(all ? '\n== all ==' : '\n== top 15 ==')
for (const x of list) { const e = eById.get(x.expense_id); console.log(`${x.severity === 'error' ? 'ERR ' : 'WARN'} ${M.dmy(e.doc_date)} · ${e.supplier} · ${e.doc_number ?? '—'} · ${M.ils(e.amount_total)} · [${x.code}] ${x.message}`) }
mkdirSync('scripts/r81/out', { recursive: true })
writeFileSync('scripts/r81/out/first-run.json', JSON.stringify({ today, by, findings: f.map((x) => ({ ...x, doc: eById.get(x.expense_id) })) }, null, 1))
