// Repair 55 QA (C2) — reproduce the ORIGINAL no-op: the pre-Repair-55 build (commit ce06b61, local vite preview on :4317,
// real DB) as the [TEST-R55] recruiter on /attendance with November pending: click "להשלמה ואישור" → nothing visible.
import { launch } from './cdp.mjs'
import { check, done } from './lib.mjs'
const p = await launch('R', 1440, { base: 'http://localhost:4317' })
await p.nav('http://localhost:4317/attendance', 5000)
await p.wait(`!!document.querySelector('[data-testid=approval-banner-link]')`, 15000)
const before = await p.ev(`JSON.stringify({url:location.pathname+location.search,y:scrollY,month:document.querySelector('[data-testid=month-label]')?.innerText,links:[...document.querySelectorAll('[data-testid=approval-banner-link]')].map(a=>a.getAttribute('href'))})`).then(JSON.parse)
await p.shot('c2-old-before')
await p.ev(`[...document.querySelectorAll('[data-testid=approval-banner-link]')].find(a=>a.getAttribute('href').endsWith('2026-11')).click()`)
await p.sleep(2500)
const after = await p.ev(`JSON.stringify({url:location.pathname+location.search,y:scrollY,month:document.querySelector('[data-testid=month-label]')?.innerText,dialogs:document.querySelectorAll('[role=dialog]').length})`).then(JSON.parse)
await p.shot('c2-old-after')
console.log('before', JSON.stringify(before), '\nafter', JSON.stringify(after))
check('old build: banner is a link to /attendance?month=…', before.links.includes('/attendance?month=2026-11'))
check('old build: click stays on /attendance, opens no dialog, does not scroll to the table (no-op reproduced)', after.url.startsWith('/attendance') && after.dialogs === 0 && after.y === before.y)
p.close(); done()
