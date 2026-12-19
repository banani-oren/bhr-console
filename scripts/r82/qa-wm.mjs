// Repair 82 live QA (2): "לאן הלך הכסף" — an unapproved "פרטי" (the [TEST-R82] fashion row, seed rule אופנה) is not counted as
// private: it sits in "לא משויך" and the assign dialog shows "הצעה: פרטי בכרטיס העסקי?". Read-only (nothing is assigned).
import { launch, sleep } from './cdp.mjs'
let pass = 0, fail = 0
const ok = (n, c, e = '') => { if (c) { pass++; console.log('PASS ', n) } else { fail++; console.log('FAIL ', n, e) } }
for (const W of [1440, 1024]) {
  const p = await launch('admin', W)
  await p.nav('https://app.banani-hr.com/cashflow', 7000)
  if (await p.ev(`document.querySelector('[data-testid=wm-toggle]')?.getAttribute('aria-expanded')==='false'`)) { await p.clickTid('wm-toggle'); await sleep(500) }
  const has = await p.ev(`[...document.querySelectorAll('[data-testid=wm-month] option')].some(o=>o.value==='2025-08')`)
  ok(`${W}: month 08/2025 selectable`, has, await p.ev(`[...document.querySelectorAll('[data-testid=wm-month] option')].map(o=>o.value).join(',')`))
  if (!has) { p.close(); continue }
  await p.ev(`(()=>{const s=document.querySelector('[data-testid=wm-month]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'2025-08');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`)
  ok(`${W}: body rendered`, await p.wait(`!!document.querySelector('[data-testid=wm-unassigned]')`, 15000))
  const pv = await p.ev(`[...document.querySelectorAll('[data-testid^=wm-row-]')].filter(e=>e.innerText.includes('פרטי')).map(e=>e.innerText.replace(/\\s+/g,' ')).join(' | ')`)
  ok(`${W}: no "פרטי" category with the fashion row`, !/249\.90/.test(pv), pv)
  ok(`${W}: "לא משויך" holds it (≥ ₪249.90)`, Number(await p.ev(`document.querySelector('[data-testid=wm-unassigned]').dataset.agorot`)) >= 24990)
  ok(`${W}: RTL + no page horizontal scroll`, await p.hscroll() && await p.ev(`getComputedStyle(document.querySelector('[data-testid=wm-body]')).direction==='rtl'`))
  await p.clickTid('wm-unassigned')
  ok(`${W}: assign dialog shows "הצעה: פרטי בכרטיס העסקי?"`, await p.wait(`(document.querySelector('[data-testid=wm-assign-suggestion]')?.innerText??'').includes('הצעה: פרטי בכרטיס העסקי?')`, 8000))
  if (W === 1440) await p.shot('r82-wm-1440')
  p.close()
}
console.log(`\n${pass} passed, ${fail} failed`)
