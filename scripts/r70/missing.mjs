// Repair 70 — read-only: the missing list of 10 + 11/2026 (merchants) to tune the mail search terms.
import { loadRecon } from '../r69/first-run.mjs'
import { M } from '../r69/bundle.mjs'
const { r, vatBp } = await loadRecon()
for (const m of ['2026-10', '2026-11']) {
  const mo = M.reconMonth(r, m, vatBp)
  console.log(m, 'missing', mo.rows.missing.length, mo.missing / 100, 'vat', mo.vatAtRisk / 100)
  const by = new Map()
  for (const x of mo.rows.missing) { const k = x.m.merchant_norm; const a = by.get(k) ?? { n: 0, s: 0, cat: x.m.category, src: x.m.source }; a.n++; a.s += x.m.amount; by.set(k, a) }
  for (const [k, a] of [...by].sort((a, b) => b[1].s - a[1].s)) console.log('  ', String(a.n).padStart(2), String(a.s / 100).padStart(10), a.src.padEnd(5), (a.cat ?? '-').padEnd(22), k)
}
