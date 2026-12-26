// Repair 87: before / after of the real read-only run (out/ is git-ignored).
import { readFileSync } from 'node:fs'
const R = (f) => JSON.parse(readFileSync(`scripts/r87/out/${f}.json`, 'utf8'))
const b = R('before'), a = R('after'), list = R('suppliers')
const v = (o, f) => Object.values(o).filter(f).length
for (const [n, o] of [['before', b], ['after', a]]) console.log(n, 'email', v(o, (x) => x.channel === 'email'), '(automatic only', v(o, (x) => x.channel === 'email' && x.automatic) + ')', 'portal', v(o, (x) => x.channel === 'portal'), 'none', v(o, (x) => x.channel === 'none'), 'none+area', v(o, (x) => x.channel === 'none' && x.personal_area_url), 'none+page', v(o, (x) => x.channel === 'none' && !x.personal_area_url && x.contact_page_url))
for (const s of list) { const x = a[s.key], y = b[s.key]; if (x.channel === 'email' || y.channel === 'email' || x.personal_area_url || x.contact_page_url) console.log(`${s.name.slice(0, 34)} | ${y.address ?? y.channel} → ${x.address ?? x.channel}${x.automatic ? ' AUTO' : ''} | ${x.source ?? ''} ${x.source_date ?? ''} ${(x.source_detail ?? '').slice(0, 60)} | cand ${(x.candidates ?? []).slice(1).map((c) => c.address + (c.automatic ? '*' : '')).join(', ')} | area ${x.personal_area_url ?? '-'} page ${x.contact_page_url ?? '-'}`) }
