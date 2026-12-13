// Repair 74 D5 — READ-ONLY look at Oren's real deal contguard · VP marketing on the live site (guarded: no write, no edge
// function can pass; the TEST admin only reads). Verifies "הפק חשבון עסקה" is ENABLED on the advance. Never clicks it.
import { launch, sleep } from './cdp.mjs'
import { check, summary } from './lib.mjs'
const D = `document.querySelector('[role=dialog]')`
const p = await launch('admin', 1440)
await p.nav(`/transactions?q=${encodeURIComponent('VP marketing')}`, 6000); await p.closePopups(); await sleep(600)
const row = await p.ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes('contguard') && r.innerText.includes('VP marketing'))?.innerText.replace(/\\s+/g,' ') ?? ''`)
console.log('row:', row)
check('table row: contguard VP marketing, שכר 45,000, הכנסה 54,000', row.includes('45,000') && row.includes('54,000'), row)
await p.ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes('contguard') && r.innerText.includes('VP marketing'))?.click()`)
await p.wait(`!!${D} && ${D}.innerText.includes('חיובים ותשלומים')`, 10000); await sleep(1500)
const fee = await p.ev(`document.querySelector('[data-testid=fee-preview]')?.innerText ?? ''`)
console.log('fee:', fee)
check('dialog: fee ₪54,000 · advance ₪5,000 · remainder ₪49,000', fee.includes('54,000') && fee.includes('5,000') && fee.includes('49,000'))
const opening = await p.ev(`[...${D}.querySelectorAll('label')].find(l=>l.innerText.trim()==='תאריך פתיחה')?.parentElement.querySelector('input')?.value`)
const start = await p.ev(`[...${D}.querySelectorAll('label')].find(l=>l.innerText.trim()==='תאריך התחלת עבודה')?.parentElement.querySelector('input')?.value`)
check('opening 10/12/2026, no start date', opening === '2026-12-10' && start === '', `${opening} / ${start}`)
const b = JSON.parse(await p.ev(`(()=>{const b=[...document.querySelectorAll('[role=dialog] [data-testid=paperless-issue-btn]')];return JSON.stringify(b.map(x=>({disabled:x.disabled,title:x.parentElement.getAttribute('title')})))})()`))
console.log('issue buttons:', JSON.stringify(b))
check('ONE event, its "הפק חשבון עסקה" is ENABLED (not clicked)', b.length === 1 && b[0].disabled === false && b[0].title === 'הפק חשבון עסקה בפייפרלס')
await p.shot('09-real-contguard-vp-marketing')
const g = await p.guard()
check('guard: 0 writes, no edge function', g.writes.length === 0 && !g.blocked.some((x) => x.url.includes('/functions/v1/')), JSON.stringify(g))
p.close(); summary()
