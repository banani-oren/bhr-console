// parses the downloaded real עידית report with the SAME parser (iditPnl.ts) — prints the result summary (no files written)
import { readFileSync } from 'node:fs'
import { loadLibs } from './bundle.mjs'
const L = await loadLibs()
const items = JSON.parse(readFileSync(process.argv[2] ?? 'scripts/r78/out/items-2026-12-14.json', 'utf8'))
const p = L.parseIditPnl(items)
console.log(p.status, p.taxYear, p.asOf, p.error)
for (const l of p.lines) console.log(l.kind.padEnd(13), l.section.padEnd(24), l.account.padEnd(32), l.total, l.amounts.join(','))
console.log('checks', p.checks.length, 'bad', p.checks.filter((c) => !c.ok).length)
