// D3 UI QA on the LIVE app — [TEST-R48] data only, widths 1440 + 1024.
import { launch } from './cdp.mjs'
import { svc, makeDeal, signIn, TAG } from './lib.mjs'
let fails = 0
const check = (n, c, x = '') => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + String(x).slice(0, 300)}`) }
const admin = await signIn('admin')
const ev3 = [{ amount: 1000, status: 'pending' }, { amount: 600, status: 'pending' }]
const F = await makeDeal({ events: ev3, label: 'UI-FALL' })
const N = await makeDeal({ events: ev3, label: 'UI-NORM' })
await svc.from('transactions').update({ net_invoice_amount: 1600 }).in('id', [F.dealId, N.dealId])
await svc.from('transactions').update({ position_name: TAG + ' UI-FALL' }).eq('id', F.dealId)
await svc.from('transactions').update({ position_name: TAG + ' UI-NORM' }).eq('id', N.dealId)
const r = await admin.client.rpc('set_placement_status', { p_transaction_id: F.dealId, p_status: 'not_completed', p_date: '2026-12-05' })
check('fallen deal seeded', !r.error, r.error)
for (const w of [1440, 1024]) {
  const p = await launch('admin', w)
  const open = async (label) => {
    await p.nav('https://app.banani-hr.com/transactions?q=' + encodeURIComponent(TAG + ' ' + label), 4500); await p.closePopups()
    await p.wait(`document.querySelectorAll('tbody tr').length>0`, 12000)
    await p.ev(`document.querySelector('tbody tr').click()`)
    await p.wait(`!!document.querySelector('[role=dialog]')`, 8000); await p.sleep(2500)
  }
  await open('UI-FALL')
  check(`[${w}] dir=rtl dialog`, await p.ev(`document.querySelector('[role=dialog]').closest('[dir]')?.getAttribute('dir')==='rtl' || document.querySelector('[role=dialog]').getAttribute('dir')==='rtl'`))
  const trash = await p.ev(`(()=>{const b=[...document.querySelectorAll('button[title="מחק שורת חיוב"]')];b[0]?.click();return b.length})()`)
  check(`[${w}] 2 delete buttons on fallen deal`, trash === 2, trash)
  await p.sleep(400)
  const txt = await p.text('[data-testid=fallen-delete-confirm]')
  console.log('   ', txt)
  check(`[${w}] confirmation shows new net ₪600`, /לא הושלמה/.test(txt ?? '') && /600/.test(txt ?? ''), txt)
  await p.shot(`fallen-confirm-${w}`)
  check(`[${w}] no horizontal page scroll`, await p.hscroll())
  // confirm delete
  await p.ev(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.innerText.trim()==='כן')?.click()`)
  await p.sleep(2500)
  const n1 = Number((await svc.from('transactions').select('net_invoice_amount').eq('id', F.dealId).single()).data.net_invoice_amount)
  check(`[${w}] after UI delete net = remaining`, n1 === 600, n1)
  // reseed removed event for second width
  await svc.from('billing_events').insert({ transaction_id: F.dealId, event_index: 1, amount: 1000, description: TAG + ' re', billing_date: '2026-12-01', status: 'pending' })
  await p.close?.call(p)
  const q = await launch('admin', w)
  await q.nav('https://app.banani-hr.com/transactions?q=' + encodeURIComponent(TAG + ' UI-NORM'), 4500); await q.closePopups()
  await q.wait(`document.querySelectorAll('tbody tr').length>0`, 12000)
  await q.ev(`document.querySelector('tbody tr').click()`)
  await q.wait(`!!document.querySelector('[role=dialog]')`, 8000); await q.sleep(2500)
  await q.ev(`document.querySelector('button[title="מחק שורת חיוב"]')?.click()`); await q.sleep(300)
  check(`[${w}] normal deal: plain "מחק?" (no fallen text)`, (await q.count('[data-testid=fallen-delete-confirm]')) === 0 && /מחק\?/.test(await q.ev(`document.querySelector('[role=dialog]').innerText`)))
  q.close()
}
console.log(fails ? `FAILS ${fails}` : 'ALL PASS')
