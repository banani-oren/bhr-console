// Repair 60 — measure the דוחות חיוב invoice-number cell at 1440 (column-fit rule). Read-only, guarded page.
import { launch, sleep } from './cdp.mjs'
import { state, TAG } from './lib.mjs'
const s = state()
const p = await launch('admin', Number(process.argv[2] ?? 1440))
await p.nav(`https://app.banani-hr.com/billing-reports?client=${s.fakeClientId}`, 4500)
await p.closePopups(); await p.wait(`document.querySelectorAll('tbody tr').length>0`, 10000); await sleep(800)
console.log(await p.ev(`(()=>{const r=[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${JSON.stringify(TAG + ' BMISS אירוע 2')}));
 const c=r.querySelector('[data-testid=row-invoice-number]').closest('td');
 const tbl=document.querySelector('table'); const wrap=tbl.parentElement;
 return JSON.stringify({cell:c.getBoundingClientRect().width, table:tbl.scrollWidth, wrap:wrap.clientWidth,
   kids:[...c.querySelectorAll('[data-testid=paperless-actions],[data-testid=row-bill-allocation],[data-testid=row-bill-allocation] > div, button, a')].map(e=>[e.dataset.testid||e.innerText.trim().slice(0,12), Math.round(e.getBoundingClientRect().width), getComputedStyle(e).whiteSpace])})})()`))
p.close()
