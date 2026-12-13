// Repair 76 — the table-row recheck + the dashboard/cashflow engines on LIVE data with a [TEST-R76] tree event.
import { launch, sleep } from './cdp.mjs'
import { check, summary, svc } from './lib.mjs'
import { C, loadReal, dashboard } from './engine.mjs'
const TAG = '[TEST-R76]'
const norm = (x) => x.replace(/[‎‏ \s]+/g, '')
const v = await launch('admin', 1440)
await v.nav(`/transactions?q=${encodeURIComponent(TAG)}`, 5000); await v.closePopups(); await sleep(600)
const row = await v.ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes('${TAG} QA open'))?.innerText ?? ''`)
const cells = await v.ev(`JSON.stringify([...([...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes('${TAG} QA open'))?.cells ?? [])].map(c=>c.innerText.trim()))`)
check('row: תאריך סגירה "—", תחילת עבודה "—", סכום חשבונית ₪0, הכנסה ₪24,000', norm(row).includes('——0₪—24,000₪') || (JSON.parse(cells)[5] === '—' && JSON.parse(cells)[6] === '—'), cells)
v.close()
// a tree event on live data: the qa-db "with-candidate" TEST deal (30% pending) loses its candidate (TEST row only)
const { data: wc } = await svc.from('transactions').select('id').eq('position_name', `${TAG} guard with-candidate`).single()
await svc.from('transactions').update({ candidate_name: null }).eq('id', wc.id)
const d = await loadReal()
const out = dashboard(C, d)
const ev = (await svc.from('billing_events').select('id').eq('transaction_id', wc.id)).data.map((e) => e.id)
check('engine on live data: the TEST 30% (no candidate any more) is NOT in לחייב עכשיו', !out._pic.row4.items.some((i) => ev.includes(i.id)))
check('… nor any /cashflow inflow', !out._cf.months.flatMap((m) => [...m.invoiced, ...m.overdue, ...m.planned]).some((l) => ev.some((id) => l.id.endsWith(id))))
check('… its deal is in "בתהליך גיוס" with the ₪54,000 remainder × 1.18 = ₪63,720', out._cf.pipeline.some((l) => l.dealId === wc.id && l.amount === 6_372_000), JSON.stringify(out._cf.pipeline.filter((l) => l.dealId === wc.id)))
check('real deals unchanged: VP marketing pipeline ₪57,820', out._cf.pipeline.some((l) => l.desc === 'VP marketing' && l.amount === 5_782_000))
summary()
