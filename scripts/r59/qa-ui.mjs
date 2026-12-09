// Repair 59 UI QA on the LIVE app — [TEST-R59] data only, widths 1440 + 1024. Dry run only (the dialog is cancelled),
// every Paperless / Microsoft function is blocked by the cdp.mjs fetch guard.
import { launch } from './cdp.mjs'
import { svc, makeDeal, TAG } from './lib.mjs'
let fails = 0
const check = (n, c, x = '') => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + String(x).slice(0, 400)}`) }
const UNKNOWN_TXT = 'סטטוס ההפקה בפייפרלס לא ידוע — האירוע נשמר; יש לבדוק בפייפרלס'
// e1 survives by date · e2 bill unknown · e3 plain future (cancelled) · e4 invoice number only (warning, no unknown line)
const d = await makeDeal({ label: 'UI', events: [{ amount: 1000, advance: 1000, status: 'to_bill' }, { amount: 600 }, { amount: 1400 }, { amount: 500 }] })
const [e1, e2, e3, e4] = d.events
await svc.from('transactions').update({ net_invoice_amount: 3500, position_name: TAG + ' UI-R59' }).eq('id', d.dealId)
await svc.from('billing_events').update({ billing_date: '2027-03-01' }).in('id', [e2.id, e3.id, e4.id])
await svc.from('billing_events').update({ paperless_issue_status: 'unknown' }).eq('id', e2.id)
await svc.from('billing_events').update({ invoice_number: '59002' }).eq('id', e4.id)
const snap = async () => JSON.stringify((await svc.from('billing_events').select('id,status,cancelled_reason').eq('transaction_id', d.dealId).order('event_index')).data) + (await svc.from('transactions').select('net_invoice_amount,placement_status').eq('id', d.dealId).single()).data.placement_status

const before = await snap()
for (const w of [1440, 1024]) {
  const p = await launch('admin', w)
  const realClick = async (expr) => {
    const r = await p.ev(`(()=>{const e=${expr};if(!e)return null;e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()`)
    if (!r) return false
    for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 })
    return true
  }
  await p.nav('https://app.banani-hr.com/transactions?q=' + encodeURIComponent(TAG + ' UI-R59'), 4500); await p.closePopups()
  await p.wait(`document.querySelectorAll('tbody tr').length>0`, 12000)
  await p.ev(`document.querySelector('tbody tr').click()`)
  await p.wait(`!!document.querySelector('[data-testid=placement-select]')`, 10000); await p.sleep(1500)
  await realClick(`document.querySelector('[data-testid=placement-select]')`); await p.sleep(500)
  await realClick(`[...document.querySelectorAll('[role=option]')].find(o=>o.innerText.trim()==='לא הושלמה')`)
  const ok = await p.wait(`!!document.querySelector('[data-testid=placement-preview]')`, 12000)
  check(`[${w}] dry-run confirmation loads`, ok)
  await p.sleep(500)
  const dlg = `document.querySelector('[data-testid=placement-confirm]')`
  check(`[${w}] confirmation is RTL`, await p.ev(`${dlg}.getAttribute('dir')==='rtl'`))
  const txt = await p.ev(`${dlg}.innerText`)
  check(`[${w}] sections: יישארו / יבוטלו / warning title / שווי העסקה`, ['אירועי חיוב שיישארו', 'אירועי חיוב שיבוטלו', 'אירוע חיוב שהופק לאחר תאריך הסטטוס — יש לבדוק ידנית', 'שווי העסקה'].every((s) => txt.includes(s)), txt)
  const warnBox = await p.ev(`(()=>{const t=[...${dlg}.querySelectorAll('p')].find(x=>x.innerText.includes('שהופק לאחר תאריך הסטטוס'));return t?t.parentElement.innerText:null})()`)
  check(`[${w}] warning lists both protected events (₪600 + ₪500)`, /600/.test(warnBox ?? '') && /500/.test(warnBox ?? '') && !/1,400/.test(warnBox ?? ''), warnBox)
  const unk = await p.ev(`[...${dlg}.querySelectorAll('[data-testid=placement-warning-unknown]')].map(e=>e.closest('li').innerText)`)
  check(`[${w}] exactly one unknown line, on the ₪600 event, exact Hebrew`, Array.isArray(unk) && unk.length === 1 && unk[0].includes('600') && unk[0].includes(UNKNOWN_TXT), unk)
  const cancelBox = await p.ev(`(()=>{const t=[...${dlg}.querySelectorAll('p')].find(x=>x.innerText==='אירועי חיוב שיבוטלו');return t?t.parentElement.innerText:null})()`)
  check(`[${w}] only the plain ₪1,400 event is listed for cancellation`, /1,400/.test(cancelBox ?? '') && !/600/.test(cancelBox ?? ''), cancelBox)
  const nn = await p.text('[data-testid=placement-new-net]')
  check(`[${w}] new value ₪2,100 (1000 + 600 + 500)`, /2,100/.test(nn ?? ''), nn)
  check(`[${w}] no horizontal page scroll`, await p.hscroll())
  await p.shot(`r59-confirm-${w}`)
  await p.clickTid('placement-confirm-cancel'); await p.sleep(800)
  check(`[${w}] cancel closes the confirmation`, (await p.count('[data-testid=placement-confirm]')) === 0)
  check(`[${w}] no Paperless/Microsoft call reached the server`, (await p.reqs()).length === 0, JSON.stringify(await p.reqs()))
  p.close()
}
check('dry run in the UI wrote nothing (events + status unchanged)', (await snap()) === before)
console.log(fails ? `FAILS ${fails}` : 'ALL PASS')
process.exit(fails ? 1 : 0)
