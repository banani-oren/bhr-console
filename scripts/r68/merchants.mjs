// Repair 68 — read-only: merchants by total (spend/transfer) from the local folder, to write the rule seed.
import { parseFolder } from './fin.mjs'
const files = parseFolder({ businessAccountSuffix: process.env.R68_SUFFIX, privateCards: ['3227'] })
const seen = new Set(), agg = new Map()
for (const { parsed } of files) for (const m of parsed.movements) {
  if (seen.has(m.dedupe_key) || !['spend', 'transfer'].includes(m.kind)) continue; seen.add(m.dedupe_key)
  const k = m.merchant_norm; const a = agg.get(k) ?? { n: 0, t: 0, src: new Set(), prov: new Set(), d: m.description }; a.n++; a.t += m.amount_agorot; a.src.add(m.source); if (m.provider_category) a.prov.add(m.provider_category); agg.set(k, a)
}
for (const [k, a] of [...agg].sort((x, y) => y[1].t - x[1].t)) console.log(String(Math.round(a.t / 100)).padStart(7), a.n, [...a.src].join(','), '|', a.d.slice(0, 40), '|', [...a.prov].join(',').slice(0, 40))
