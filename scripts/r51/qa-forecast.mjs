// Repair 51 QA — forecast dialog: node qa-forecast.mjs baseline | after
import { launch } from './cdp.mjs'
import { state, saveState } from './lib.mjs'
const mode = process.argv[2]
const s = state()
let fails = 0
const check = (n, c, x = '') => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + String(x).slice(0, 400)}`) }
const p = await launch('admin', 1440)
await p.nav('https://app.banani-hr.com/billing-reports', 7000); await p.closePopups(); await p.sleep(800)
await p.ev(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes('דוח צפי גבייה'))?.click()`)
await p.sleep(2500)
const read = () => p.ev(`(()=>{const d=document.querySelector('[role=dialog]');if(!d)return null;return JSON.stringify({text:d.innerText, empty:!!d.querySelector('[data-testid=forecast-empty]')})})()`).then((x) => { if (!x) return x; const o = JSON.parse(x); o.text = o.text.split(String.fromCharCode(10)).join(' '); return o })
const nums = (t) => Object.fromEntries([['expected', /צפוי להיגבות: ([^ ]+)/], ['late', /באיחור: ([^ ]+)/], ['headline', /צפי גבייה לחודש: ([^ ]+)/], ['notbilled', /טרם חויב: ([^ ]+)/]].map(([k, re]) => [k, (re.exec(t) ?? [])[1] ?? null]))
const r0 = await read()
check('dialog opens with a לקוח picker next to חודש / שנה', r0 && r0.text.includes('חודש') && r0.text.includes('שנה') && r0.text.includes('לקוח') && (await p.count('[data-testid=forecast-client-filter]')) === 1, r0?.text)
console.log(r0.text); const all = nums(r0.text)
console.log('ALL', JSON.stringify(all))
if (mode === 'baseline') { s.fcBaseline = all; saveState(s); p.close(); process.exit(0) }
check('כל הלקוחות shows the picker default', (await p.ev(`document.querySelector('[data-testid=forecast-client-filter] input')?.placeholder`)) === 'כל הלקוחות' || r0.text.includes('כל הלקוחות'))
// pick a client
const pick = async (name) => {
  await p.ev(`document.querySelector('[data-testid=forecast-client-filter] input').focus()`)
  await p.setInput('[data-testid=forecast-client-filter] input', name); await p.sleep(1200)
  const ok = await p.ev(`(()=>{const o=[...document.querySelectorAll('[data-testid=forecast-client-filter] button')].find(e=>e.innerText.includes(${JSON.stringify(name)}));if(!o)return false;o.click();return true})()`)
  await p.sleep(1200); return ok
}
check('picked [TEST-R51] לקוח א', await pick('[TEST-R51] לקוח א'))
const ra = await read(); const a = nums(ra.text); console.log('A', JSON.stringify(a))
check('client A: באיחור 3,000.00 · צפוי להיגבות 2,300.50 · צפי 5,300.50 · טרם חויב 0', a.late.includes('3,000.00') && a.expected.includes('2,300.50') && a.headline.includes('5,300.50') && a.notbilled.includes('0.00'), JSON.stringify(a))
await p.shot('r51-forecast-A')
// print window carries the client, excel filename
const html = await p.ev(`(()=>{let cap='';window.open=()=>({document:{write:(h)=>{cap+=h},close(){}}});[...document.querySelectorAll('button')].find(b=>b.innerText.includes('הדפסה'))?.click();return cap})()`)
check('print/PDF header prints the client name and only that client', html.includes('לקוח: <strong>[TEST-R51] לקוח א</strong>') && !html.includes('[TEST-R51] לקוח ב'), html.slice(0, 200))
// clear → all again
await p.ev(`document.querySelector('[data-testid=forecast-client-filter] button')?.click()`); await p.sleep(1200)
const rall = await read(); console.log('ALL again', JSON.stringify(nums(rall.text)))
{ const b = JSON.parse(JSON.stringify(s.fcBaseline)); const n = nums(rall.text); check('כל הלקוחות = baseline + the seeded TEST rows (late 17,600 → 22,800; expected 39,712 → 42,012.50)', n.late.includes('22,800.00') && n.expected.includes('42,012.50') && n.headline.includes('64,812.50') && n.notbilled === b.notbilled, JSON.stringify([b, n])) }
check('not stored in localStorage', (await p.ev(`Object.keys(localStorage).filter(k=>/forecast|client/i.test(k)).length`)) === 0)
// client with no data
const empty = await pick('[TEST-R51] לקוח ב') // B has 1 overdue so not empty; use a client without events instead
const rb = await read(); console.log('B', JSON.stringify(nums(rb.text)))
check('client B: באיחור 2,200.00, expected 0', nums(rb.text).late?.includes('2,200.00') && nums(rb.text).expected.includes('0.00'), rb.text)
await p.shot('r51-forecast-B')
await pick('[TEST-R51] לקוח ג')
const re = await read(); check('client with no data → אין נתונים', re.empty && re.text.includes('אין נתונים'), re.text)
for (const w of [1024]) { await p.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false }); await p.sleep(500); check(`dialog fits at ${w}, no page hscroll`, await p.hscroll()) }
console.log(fails ? `FAILS: ${fails}` : 'ALL PASS'); p.close()
