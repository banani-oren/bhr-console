// Repair 68 — dry run of the parser over the local synced folder: per-file status, dedupe, totals. Prints NO account numbers.
import { parseFolder } from './fin.mjs'
const suffix = process.env.R68_SUFFIX
const files = parseFolder({ businessAccountSuffix: suffix, privateCards: (process.env.R68_PRIVATE ?? '').split(',').filter(Boolean) })
const keys = new Map(); let dup = 0
const by = {}
for (const { rel, parsed } of files) {
  by[parsed.source ?? 'none'] ??= {}; by[parsed.source ?? 'none'][parsed.status] = (by[parsed.source ?? 'none'][parsed.status] ?? 0) + 1
  if (parsed.status !== 'ok' && parsed.status !== 'ignored') console.log(parsed.status, parsed.reason, rel.replace(/\d{4}(?= -)/, 'xxxx'))
  for (const m of parsed.movements) { if (keys.has(m.dedupe_key)) dup++; else keys.set(m.dedupe_key, m) }
}
console.log(JSON.stringify(by)); console.log('unique', keys.size, 'dups', dup)
const ms = [...keys.values()]
const agg = {}
for (const m of ms) { const k = `${m.source}|${m.account_ref}|${m.charge_date}`; agg[k] ??= { n: 0, all: 0, spend: 0 }; agg[k].n++; agg[k].all += m.amount_agorot; if (m.kind === 'spend') agg[k].spend += m.amount_agorot }
for (const [k, v] of Object.entries(agg).sort()) if (!k.startsWith('bank')) console.log(k, v.n, (v.all / 100).toFixed(2), (v.spend / 100).toFixed(2))
const kinds = {}; for (const m of ms) kinds[m.source + ':' + m.kind] = (kinds[m.source + ':' + m.kind] ?? 0) + 1
console.log(kinds)
const sett = ms.filter((m) => m.kind === 'card_settlement'); for (const s of sett) console.log('SETTLE', s.charge_date, s.description, (s.amount_agorot / 100).toFixed(2))
const bal = files.find((f) => f.parsed.balance)?.parsed.balance; console.log('balance', bal)
const fx = ms.filter((m) => m.original_currency && m.original_currency !== 'ILS').length; console.log('foreign', fx, 'refunds', ms.filter((m) => m.amount_agorot < 0 && m.source !== 'bank').length)
