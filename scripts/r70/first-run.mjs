// Repair 70 F — the first run on REAL data: action 'search' (READ-ONLY on the mailbox) for 10/2026 and 11/2026 through the
// deployed function (Oren's connection). Repeats a month while the answer is partial. Never forwards, drafts or sends.
import { mkdirSync, writeFileSync } from 'node:fs'
import { signIn, URL_ } from './lib.mjs'
const A = await signIn('admin')
const ag = (x) => '₪' + (x / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const out = {}
for (const month of (process.argv[2] ? [process.argv[2]] : ['2026-10', '2026-11'])) {
  for (let k = 0; k < 6; k++) {
    const t = Date.now()
    const r = await fetch(`${URL_}/functions/v1/invoice-mail-search`, { method: 'POST', headers: { Authorization: `Bearer ${A.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'search', month, fresh: k === 0 && process.env.R70_FRESH === '1' }) })
    const j = await r.json().catch(() => ({ status: r.status }))
    console.log(month, 'pass', k + 1, r.status, `${Math.round((Date.now() - t) / 1000)}s`, j.ok ? (j.partial ? 'partial' : 'complete') : JSON.stringify(j))
    if (!j.ok) break
    out[month] = j.summary
    if (!j.partial) break
    await new Promise((res) => setTimeout(res, 31000))
  }
}
const rows = Object.values(out).map((s) => ({ month: s.month, missing: `${s.missing.count} · ${ag(s.missing.amount)}`, found: `${s.found.count} · ${ag(s.found.amount)}`, notFound: `${s.notFound.count} · ${ag(s.notFound.amount)}`, vatAtRisk: ag(s.vatAtRisk), vatNotFound: ag(s.vatNotFound) }))
console.table(rows)
mkdirSync('scripts/r70/out', { recursive: true })
writeFileSync('scripts/r70/out/first-run.json', JSON.stringify(out, null, 1))
