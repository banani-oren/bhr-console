// Repair 78 — read-only probe of the P&L sources (no card / account numbers printed)
import { svc } from '../r76/lib.mjs'
const all = []
for (let f = 0; ; f += 1000) { const { data } = await svc.from('paperless_expenses').select('doc_date, account_name, supplier, amount_ex_vat, amount_total, removed_at, source, currency').range(f, f + 999); all.push(...(data ?? [])); if (!data || data.length < 1000) break }
console.log('docs', all.length, 'removed', all.filter((d) => d.removed_at).length, 'sources', [...new Set(all.map((d) => d.source))], 'cur', [...new Set(all.map((d) => d.currency))])
const live = all.filter((d) => !d.removed_at && d.doc_date >= '2026-01-01')
const byTag = {}
for (const d of live) { const k = d.account_name ?? '(none)'; byTag[k] = (byTag[k] ?? 0) + Number(d.amount_ex_vat ?? 0) }
console.log(Object.entries(byTag).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v.toFixed(0)}`).join('\n'))
const byM = {}; for (const d of live) { const m = d.doc_date.slice(0, 7); byM[m] = (byM[m] ?? 0) + Number(d.amount_ex_vat ?? 0) }
console.log('by month', JSON.stringify(Object.fromEntries(Object.entries(byM).sort().map(([k, v]) => [k, Math.round(v)]))))
console.log('sample', JSON.stringify(live.slice(0, 3)))
const { data: cats } = await svc.from('finance_categories').select('id, name, sort')
console.log('categories', cats.map((c) => c.name).join(' | '))
const mv = []
for (let f = 0; ; f += 1000) { const { data } = await svc.from('finance_movements').select('source, kind, category_id, description, amount, txn_date, charge_date').gte('txn_date', '2026-01-01').range(f, f + 999); mv.push(...(data ?? [])); if (!data || data.length < 1000) break }
const catName = new Map(cats.map((c) => [c.id, c.name]))
const agg = {}
for (const m of mv) { const k = `${m.source === 'bank' ? 'bank' : 'card'}|${m.kind}|${catName.get(m.category_id) ?? '-'}`; agg[k] = (agg[k] ?? 0) + Number(m.amount) }
console.log(Object.entries(agg).sort().map(([k, v]) => `${k}: ${v.toFixed(0)}`).join('\n'))
const pay = mv.filter((m) => /משכור|ביטוח לאומי|פנסי|גמל|מנורה|הראל|מגדל|מס הכנסה|מע"?מ/.test(m.description)).map((m) => `${m.txn_date} ${m.source === 'bank' ? 'bank' : 'card'} ${m.kind} ${catName.get(m.category_id)} | ${m.description.slice(0, 34)} | ${m.amount}`)
console.log(pay.join('\n'))
