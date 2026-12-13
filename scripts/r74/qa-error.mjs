// Repair 74 QA follow-up: the save error state (guard answers the TEST save with 500) at 1024. Guarded like qa.mjs.
import { launch, sleep } from './cdp.mjs'
import { check, summary } from './lib.mjs'
const D = `document.querySelector('[role=dialog]')`
const q = await launch('admin', 1024)
await q.nav(`/transactions?q=${encodeURIComponent('[TEST-R74]')}`, 5000); await q.closePopups(); await sleep(500)
await q.ev(`localStorage.setItem('r74_fail_save','1')`)
await q.ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes('[TEST-R74] VP marketing'))?.click()`)
await q.wait(`!!${D}`, 10000); await sleep(1200)
await q.clickText('שמור', D); await sleep(3000)
const foot = await q.ev(`[...${D}.querySelectorAll('p.text-red-600')].map(p=>p.innerText).join(' | ')`)
console.log('footer error:', foot)
check('error state: Hebrew-UI error line shown in the footer, dialog stays open', !!foot && foot.length > 0)
await q.ev(`${D}.querySelector('.overflow-y-auto, [data-slot=dialog-content]')?.scrollTo(0, 1e6); document.querySelectorAll('[role=dialog] *').forEach(e=>{if(e.scrollHeight>e.clientHeight+20)e.scrollTop=1e6})`); await sleep(500)
await q.shot('06b-error-footer-1024')
await q.ev(`localStorage.removeItem('r74_fail_save')`)
const g = await q.guard()
check('guard: only the (refused) TEST save attempted, no edge function', g.writes.every((w) => w.table === 'save_transaction_with_events') && !g.blocked.some((b) => b.url.includes('/functions/v1/')), JSON.stringify(g))
q.close(); summary()
