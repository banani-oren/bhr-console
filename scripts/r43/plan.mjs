import { sql } from '../paperless-probe/_env.mjs'
const dg = (s) => String(s ?? '').replace(/\D/g, '')
const cl = (await sql('select id, name, status, company_id, tax_id, paperless_client_id from clients order by name')).body
const pl = (await sql('select sid, name, tax_digits from paperless_clients')).body
const by = new Map(); for (const p of pl) if (p.tax_digits) (by.get(p.tax_digits) ?? by.set(p.tax_digits, []).get(p.tax_digits)).push(p)
const out = { exact: [], multi: [], nomatch: [], notax: [] }
for (const c of cl) {
  const k = dg(c.company_id) || dg(c.tax_id)
  if (!k) { out.notax.push(c.name); continue }
  const m = by.get(k) ?? []
  if (m.length === 1) out.exact.push([c.name, m[0].sid]); else if (m.length > 1) out.multi.push([c.name, k, m.map((x) => x.sid + ':' + x.name)]); else out.nomatch.push([c.name, k, c.status])
}
console.log('exact', out.exact.length, 'multi', out.multi.length, 'nomatch', out.nomatch.length, 'notax', out.notax.length)
console.log(JSON.stringify(out.multi, null, 1)); console.log(JSON.stringify(out.nomatch)); console.log(JSON.stringify(out.notax))
console.log(JSON.stringify(pl.filter((p) => ['ow2rm66y7d', 'ow2rm69z4z', 'p9zk0vsxdn'].includes(p.sid))))
