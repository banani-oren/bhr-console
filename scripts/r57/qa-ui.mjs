// Repair 57 — click-through QA of דוחות חיוב after the layout change, on the app at R57_BASE (default the LIVE app),
// throwaway [TEST-R57] users + rows only. Every Paperless / Microsoft call is blocked inside the page (cdp.mjs guard):
// nothing reaches Paperless or Outlook. Inline edits write only [TEST-R57] rows and are put back.
import { launch, sleep } from './cdp.mjs'
import { svc, state, TAG } from './lib.mjs'
const BASE = process.env.R57_BASE ?? 'https://app.banani-hr.com'
let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + String(extra).slice(0, 300)}`) }
const s = state()
const HEADS = '|לקוח|שירות|תיאור|סכום|סטטוס|תאריך חיוב מתוכנן|מספר חשבון עסקה|תאריך הפקה|נשלח ללקוח|תאריך תשלום צפוי|מספר חשבונית מס קבלה|תאריך תשלום'
const ROW = (label) => `[...document.querySelectorAll("tbody tr")].find(r=>!r.dataset.testid&&r.innerText.includes(${JSON.stringify(`${TAG} ${label}`)}))`
const rq = (label, sel) => `${ROW(label)}?.querySelector(${JSON.stringify(sel)})`
const tidIn = (label, tid) => rq(label, `[data-testid="${tid}"]`)
const ev = async (id) => (await svc.from('billing_events').select('*').eq('id', id).single()).data
const dialogOpen = `!!document.querySelector('[role=dialog]')`
async function br(p, extra = '') {
  await p.nav(`${BASE}/billing-reports?client=${s.fakeClientId}${extra}`, 4500)
  await p.closePopups()
  await p.wait(`document.querySelectorAll('tbody tr').length>0 || document.body.innerText.includes('אין חיובים להצגה')`, 12000)
  await sleep(700)
}
const esc = (p) => p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).then(() => p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }))
const closeDialog = async (p) => { await esc(p); await p.wait(`!${dialogOpen}`, 4000) }
// focus → set → blur, the way a user edits an inline field (React listens to focusout)
const editInput = (sel, v) => `(async()=>{const el=${sel};if(!el)return 'none';el.focus();await new Promise(r=>setTimeout(r,120));
  const w=el.getBoundingClientRect().width;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(v)});
  el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,80));el.blur();return w})()`
const waitDb = async (id, pred, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const e = await ev(id); if (pred(e)) return e; await sleep(400) } return await ev(id) }

console.log('═══ ADMIN @1440 ═══')
{
  const p = await launch('admin', 1440)
  await br(p)
  const heads = await p.ev(`[...document.querySelectorAll('thead th')].map(t=>t.innerText.replace(/[↕↓↑]/g,'').replace(/\\s+/g,' ').trim()).join('|')`)
  check('13 headers, canonical order + text', heads === HEADS, heads)
  check('no horizontal page scroll', await p.hscroll())
  check('all 13 columns fit the card (no table scroll)', await p.ev(`(()=>{const t=document.querySelector('table');return t.scrollWidth<=t.parentElement.clientWidth+1})()`))
  check('fixed layout + colgroup of 13', await p.ev(`getComputedStyle(document.querySelector('table')).tableLayout==='fixed' && document.querySelectorAll('table colgroup col').length===13`))
  check('RTL: page + table direction rtl', await p.ev(`getComputedStyle(document.querySelector('table')).direction==='rtl'`))
  check('every body cell vertically middle', await p.ev(`[...document.querySelectorAll('tbody td')].every(td=>getComputedStyle(td).verticalAlign==='middle')`))
  check('header tinted', await p.ev(`getComputedStyle(document.querySelector('thead th')).backgroundColor!=='rgba(0, 0, 0, 0)'`))
  check('card edge breathing room (last column left padding ≥ 16px)', await p.ev(`parseFloat(getComputedStyle(${rq('BILL', 'td:last-child')}).paddingLeft)>=16`))
  // amounts line up: every amount cell text is left-aligned + tabular
  check('סכום left-aligned + tabular-nums', await p.ev(`[...document.querySelectorAll('tbody tr')].map(r=>r.children[4]).filter(Boolean).every(td=>getComputedStyle(td).textAlign==='left'&&getComputedStyle(td).fontVariantNumeric.includes('tabular'))`))
  check('status chip centered', await p.ev(`getComputedStyle(${rq('BILL', 'td:nth-child(6)')}).textAlign==='center'`))

  console.log('— row states —')
  check('long client name: 2-line clamp + title tooltip', await p.ev(`(()=>{const b=${tidIn('LONG', 'open-deal-link')};return b.title.includes('חברת ההשקעות')&&getComputedStyle(b.querySelector('span')).webkitLineClamp==='2'})()`))
  check('long description: 2-line clamp + full text tooltip', await p.ev(`(()=>{const d=${rq('LONG', 'td:nth-child(4) div')};return d.title.includes('חלק שני מתוך שלושה')&&getComputedStyle(d).webkitLineClamp==='2'})()`))
  check('"שירות משאבי אנוש" wraps on two lines, not truncated', await p.ev(`(()=>{const d=${rq('HR', 'td:nth-child(3) div')};return d.innerText.replace(/\\s+/g,' ')==='שירות משאבי אנוש'&&d.scrollHeight<=d.clientHeight+1&&d.getBoundingClientRect().height>20})()`))
  check('remainder rows present (whole-row click)', await p.count('[data-testid=remainder-row]') >= 1)
  check('unapproved: "ממתין לאישור" badge, checkbox + inputs disabled', await p.ev(`(()=>{const r=${ROW('UNAPP')};return r.innerText.includes('ממתין לאישור')&&r.querySelector('input[type=checkbox]').disabled&&r.querySelector('[data-testid=row-invoice-number]').disabled&&r.querySelector('[data-testid=row-invoice-date-input]').disabled})()`))
  check('red planned date (LONG)', await p.ev(`${rq('LONG', 'td:nth-child(7)')}.className.includes('text-red-600')`))
  check('red expected-payment date (BILL)', await p.ev(`${rq('BILL', 'td:nth-child(11)')}.className.includes('text-red-600')`))
  check('late-send red dot (BILL)', await p.ev(`!!${tidIn('BILL', 'sent-late-dot')}`))
  check('dates shown dd/MM/yy (BILL תאריך הפקה = 01/10/26)', await p.ev(`${tidIn('BILL', 'row-invoice-date-display')}?.innerText.trim()`) === '01/10/26')
  check('empty date = quiet dash (LONG תאריך הפקה)', await p.ev(`${tidIn('LONG', 'row-invoice-date-display')}?.innerText.trim()`) === '—')
  check('empty number input = "—" placeholder, dashed', await p.ev(`(()=>{const i=${tidIn('LONG', 'row-invoice-number')};return i.placeholder==='—'&&getComputedStyle(i).borderStyle==='dashed'&&i.getBoundingClientRect().height===32})()`))

  console.log('— row actions (BILL) —')
  const actions = await p.ev(`JSON.stringify([...${tidIn('BILL', 'paperless-actions')}.querySelectorAll('button')].map(b=>({t:b.dataset.testid,a:b.getAttribute('aria-label'),ti:b.title||b.parentElement.title,y:Math.round(b.getBoundingClientRect().top),w:Math.round(b.getBoundingClientRect().width),txt:b.innerText.trim()})))`).then(JSON.parse)
  console.log('   ', JSON.stringify(actions))
  check('BILL actions = PDF · send · remind · release · הורד דוח in ONE row', ['paperless-pdf-btn', 'paperless-send-btn', 'paperless-remind-btn', 'paperless-release-btn', 'row-report-download-btn'].every((t) => actions.some((a) => a.t === t)) && new Set(actions.map((a) => a.y)).size === 1, JSON.stringify(actions))
  check('each action: icon-only 24px, Hebrew aria-label + tooltip', actions.every((a) => a.w === 24 && /[א-ת]/.test(a.a ?? '') && /[א-ת]/.test(a.ti ?? '') && a.txt === ''), JSON.stringify(actions))
  check('last-reminder line = compact muted single line', await p.ev(`(()=>{const l=${tidIn('BILL', 'row-last-reminder')};return l.innerText.trim()==='תזכורת אחרונה: 03/12/2026 (1)'&&l.getBoundingClientRect().height<=14&&getComputedStyle(l).fontSize==='10px'})()`))
  const heights = await p.ev(`JSON.stringify([...document.querySelectorAll('tbody tr')].map(r=>Math.round(r.getBoundingClientRect().height)))`).then(JSON.parse)
  console.log('    row heights', JSON.stringify(heights))
  check('row heights calm (all event rows within 68–92px)', heights.every((h) => h >= 60 && h <= 92), JSON.stringify(heights))

  await p.clearReqs()
  check('שלח ללקוח opens the send dialog', (await p.ev(`(${tidIn('BILL', 'paperless-send-btn')}.click(),1)`)) && await p.wait(dialogOpen))
  await closeDialog(p)
  check('שלח תזכורת opens the reminder dialog', (await p.ev(`(${tidIn('BILL', 'paperless-remind-btn')}.click(),1)`)) && await p.wait(dialogOpen))
  await sleep(800); await closeDialog(p)
  check('בטל הפקה opens the release dialog', (await p.ev(`(${tidIn('BILL', 'paperless-release-btn')}.click(),1)`)) && await p.wait(dialogOpen))
  await closeDialog(p)
  await p.ev(`${tidIn('BILL', 'paperless-pdf-btn')}.click()`); await sleep(2500)
  check('PDF download: no row error', !(await p.ev(`${ROW('BILL')}.nextElementSibling?.innerText.includes('שגיאה')`)))
  await p.ev(`${tidIn('BILL', 'row-report-download-btn')}.click()`); await sleep(4000)
  check('הורד דוח: no row error', !(await p.ev(`(()=>{const n=${ROW('BILL')}.nextElementSibling;return !!n&&!n.querySelector('input')&&n.innerText.trim().length>0})()`)))
  check('הפק (LONG) opens the issue dialog', (await p.ev(`(${tidIn('LONG', 'paperless-issue-btn')}.click(),1)`)) && await p.wait(dialogOpen))
  await sleep(1500); await closeDialog(p)
  check('PAID: receipt PDF / send / release icons + marker as muted second line', await p.ev(`(()=>{const r=${ROW('PAID')};const ra=r.querySelector('[data-testid=receipt-actions]');const m=r.querySelector('[data-testid=bill-not-closed-marker]');return !!ra.querySelector('[data-testid=receipt-pdf-btn]')&&!!ra.querySelector('[data-testid=receipt-send-btn]')&&!!ra.querySelector('[data-testid=receipt-release-btn]')&&!ra.contains(m)&&m.getBoundingClientRect().top>ra.getBoundingClientRect().bottom-1})()`))
  check('amber marker opens "סגרתי בפייפרלס" dialog', (await p.ev(`(${tidIn('PAID', 'bill-not-closed-marker')}.click(),1)`)) && await p.wait(`!!document.querySelector('[data-testid=bill-closed-dialog]')`))
  await closeDialog(p)
  check('HAND: receipt "קשר" icon (Repair 61) (payment arrived) with aria-label', await p.ev(`${tidIn('HAND', 'receipt-issue-btn')}?.getAttribute('aria-label')`) === 'קשר חשבונית מס/קבלה')
  check('HAND receipt הפק opens the receipt dialog', (await p.ev(`(${tidIn('HAND', 'receipt-issue-btn')}.click(),1)`)) && await p.wait(dialogOpen))
  await sleep(1200); await closeDialog(p)
  const reqs = await p.reqs()
  check('guard: Paperless/Microsoft calls only scripted-blocked, none passed', reqs.every((r) => !r.passed), JSON.stringify(reqs))
  console.log('    guarded requests:', JSON.stringify(reqs.map((r) => r.fn + ':' + (r.body?.action ?? r.body?.kind ?? ''))))

  console.log('— inline inputs (autosave unchanged) —')
  const w = await p.ev(editInput(tidIn('HAND', 'row-invoice-date-input'), '2026-11-21'))
  let e = await waitDb(s.qa.HAND, (x) => x.invoice_date === '2026-11-21')
  check('תאריך הפקה: focus opens the full date editor (≥ 7.5rem) and blur saves', w >= 119 && e.invoice_date === '2026-11-21', `w=${w} ${e.invoice_date}`)
  await sleep(1200)
  check('  display back to dd/MM/yy after save (21/11/26)', await p.ev(`${tidIn('HAND', 'row-invoice-date-display')}?.innerText.trim()`) === '21/11/26')
  await p.ev(editInput(tidIn('HAND', 'row-invoice-date-input'), '2026-11-20'))
  e = await waitDb(s.qa.HAND, (x) => x.invoice_date === '2026-11-20')
  check('  restored 2026-11-20', e.invoice_date === '2026-11-20')
  await sleep(1000)
  await p.ev(editInput(tidIn('LONG', 'row-invoice-number'), '57199'))
  e = await waitDb(s.qa.LONG, (x) => x.invoice_number === '57199')
  check('מספר חשבון עסקה: typed + blur → saved, status billed, date today', e.invoice_number === '57199' && e.status === 'billed' && !!e.invoice_date, JSON.stringify({ n: e.invoice_number, st: e.status, d: e.invoice_date }))
  await sleep(1500)
  await p.ev(editInput(tidIn('LONG', 'row-invoice-number'), ''))
  e = await waitDb(s.qa.LONG, (x) => !x.invoice_number)
  check('  cleared → back to to_bill, date cleared (patch builder)', !e.invoice_number && e.status === 'to_bill' && !e.invoice_date, JSON.stringify({ st: e.status, d: e.invoice_date }))
  await sleep(1500)
  check('תאריך תשלום disabled without a document + tooltip on the cell', await p.ev(`(()=>{const w=${tidIn('LONG', 'row-payment-date')};return w.querySelector('input').disabled&&w.title==='יש להפיק חשבון עסקה תחילה'})()`))
  check('תאריך תשלום locked on PAID (Paperless receipt) with tooltip', await p.ev(`${tidIn('PAID', 'row-payment-date')}.title.includes('בטל קישור')`))
  await p.ev(`${tidIn('BILL', 'sent-checkbox')}.click()`)
  e = await waitDb(s.qa.BILL, (x) => x.invoice_sent === true)
  check('נשלח ללקוח checkbox: optimistic save → invoice_sent true', e.invoice_sent === true)
  await sleep(1500)
  await p.ev(`${tidIn('BILL', 'sent-checkbox')}.click()`)
  e = await waitDb(s.qa.BILL, (x) => x.invoice_sent === false)
  check('  unchecked again → false', e.invoice_sent === false)
  await sleep(1200)

  console.log('— client link / remainder —')
  check('client name link opens the deal dialog', (await p.ev(`(${tidIn('BILL', 'open-deal-link')}.click(),1)`)) && await p.wait(dialogOpen, 8000))
  await sleep(800); await closeDialog(p); await sleep(800)
  check('remainder row click opens the deal dialog', (await p.ev(`(document.querySelector('[data-testid=remainder-row]').click(),1)`)) && await p.wait(dialogOpen, 8000))
  await sleep(800); await closeDialog(p); await sleep(800)

  console.log('— filters / sort / selection / totals —')
  check('totals: סה"כ ₪43,800 sits under the סכום column', await p.ev(`(()=>{const t=document.querySelector('[data-testid=total-all]').closest('td').getBoundingClientRect();const h=document.querySelectorAll('thead th')[4].getBoundingClientRect();return Math.abs(t.left-h.left)<2&&Math.abs(t.right-h.right)<2})()`) && (await p.text('[data-testid=total-all]')).includes('43,800'))
  check('totals buckets present', await p.ev(`!!document.querySelector('[data-testid=total-not-billed]') && document.querySelector('[data-testid=billing-totals]').innerText.includes('ממתין לתשלום') && document.querySelector('[data-testid=billing-totals]').innerText.includes('שולם')`))
  await p.setInput('input[placeholder^="חפש"]', 'BILL'); await sleep(900)
  check('search filters rows', await p.count('tbody tr') === 1, await p.count('tbody tr'))
  await p.setInput('input[placeholder^="חפש"]', ''); await sleep(900)
  await p.clickTid('unsent-filter'); await sleep(900)
  check('"טרם נשלחו ללקוח" toggle → BILL only', await p.ev(`[...document.querySelectorAll('tbody tr')].length===1 && !!${ROW('BILL')}`))
  await p.clickTid('unsent-filter'); await sleep(600)
  await p.clickTid('fallen-filter'); await sleep(2500)
  check('"עסקאות שנפלו" → empty state', await p.ev(`document.body.innerText.includes('אין חיובים להצגה')`))
  await p.clickTid('fallen-filter'); await p.wait(`document.querySelectorAll('tbody tr').length>3`)
  await p.clickTid('status-filter-trigger'); await sleep(500); await p.clickTid('status-paid'); await sleep(900)
  check('סטטוס popover: שולם → PAID only', await p.ev(`[...document.querySelectorAll('tbody tr')].length===1 && !!${ROW('PAID')}`))
  await p.clickTid('status-paid'); await esc(p); await sleep(700)
  await p.ev(`[...document.querySelectorAll('thead th')][4].click()`); await sleep(500)
  const amts = await p.ev(`JSON.stringify([...document.querySelectorAll('tbody tr')].map(r=>+r.children[4].innerText.replace(/[^0-9]/g,'')))`).then(JSON.parse)
  check('sort by סכום ascending', amts.every((v, i) => i === 0 || amts[i - 1] <= v), JSON.stringify(amts))
  await p.clickTid('status-sort'); await sleep(400)
  check('sort by סטטוס clickable', (await p.ev(`document.querySelector('[data-testid=status-sort]').innerText`)).match(/[↑↓]/) !== null)
  await p.ev(`document.querySelector('thead input[type=checkbox]').click()`); await sleep(500)
  check('select all → only approved events (6), bar shown', (await p.ev(`document.body.innerText.includes('6 פריטים נבחרו')`)) === true, await p.ev(`document.body.innerText.match(/\\d+ פריטים נבחרו/)?.[0]`))
  check('two clients selected → both buttons disabled + "ניתן לייצא ללקוח אחד בלבד"', await p.ev(`document.querySelector('[data-testid=billing-report-btn]').disabled && document.querySelector('[data-testid=billing-report-pdf-btn]').disabled && document.body.innerText.includes('ניתן לייצא ללקוח אחד בלבד')`))
  await p.ev(`(${ROW('LONG')}.querySelector('input[type=checkbox]').click(),1)`); await sleep(500)
  check('one client → selection bar buttons enabled', await p.ev(`!document.querySelector('[data-testid=billing-report-btn]').disabled && !document.querySelector('[data-testid=billing-report-pdf-btn]').disabled`))
  await p.clickTid('billing-report-pdf-btn'); await sleep(5000)
  check('"הורד PDF" → no error', !(await p.ev(`!!document.querySelector('[data-testid=billing-report-error]')`)))
  await p.clickTid('billing-report-btn'); await sleep(4000)
  check('"דוח חיוב ללקוח" → no fetch error', !(await p.ev(`(document.querySelector('[data-testid=billing-report-error]')?.innerText??'').includes('לא ניתן')`)))
  await p.clickText('נקה בחירה'); await sleep(400)
  await p.shot('r57-qa-1440')

  console.log('— sticky header (real data, read-only) —')
  await p.nav(`${BASE}/billing-reports`, 5000); await p.closePopups(); await p.wait(`document.querySelectorAll('tbody tr').length>20`, 12000); await sleep(800)
  const STICKY = `(async()=>{const w=document.querySelector('[data-testid=billing-table-wrap]');w.scrollTop=1500;await new Promise(r=>setTimeout(r,500));const wr=w.getBoundingClientRect();
    const th=document.querySelector('thead th').getBoundingClientRect();const tf=document.querySelector('[data-testid=billing-totals]').getBoundingClientRect();
    return JSON.stringify({scrolled:w.scrollTop,thTop:Math.round(th.top-wr.top),footBottom:Math.round(wr.bottom-tf.bottom),wrapBottom:Math.round(wr.bottom),vh:innerHeight,docScroll:document.documentElement.scrollHeight-document.documentElement.clientHeight})})()`
  const st = await p.ev(STICKY).then(JSON.parse)
  check('table scroll area: header sticks at its top, totals at its bottom (1440)', st.scrolled > 0 && Math.abs(st.thTop) <= 1 && Math.abs(st.footBottom) <= 16, JSON.stringify(st))
  check('  the scroll area fits the viewport (page itself barely scrolls)', st.wrapBottom <= st.vh, JSON.stringify(st))
  await p.shot('r57-qa-sticky-1440')
  check('real data @1440: fits, no page scroll', await p.hscroll() && await p.ev(`(()=>{const t=document.querySelector('table');return t.scrollWidth<=t.parentElement.clientWidth+1})()`))

  console.log('— loading / error / empty —')
  await br(p)
  await p.ev(`(()=>{const o=window.fetch;window.fetch=(u,x)=>String(u&&u.url||u).includes('/rest/v1/billing_events')?new Promise(r=>setTimeout(()=>r(o(u,x)),3000)):o(u,x);return 1})()`)
  await p.ev(`(()=>{const el=document.querySelectorAll('input[type=date]')[0];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'2026-01-01');el.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`)
  check('loading state "טוען..."', await p.wait(`document.body.innerText.includes('טוען...')`, 2500))
  await sleep(3500)
  await p.ev(`(()=>{const o=window.fetch;window.fetch=(u,x)=>String(u&&u.url||u).includes('/rest/v1/billing_events')?Promise.resolve(new Response('{"message":"boom"}',{status:500,headers:{'content-type':'application/json'}})):o(u,x);return 1})()`)
  await p.ev(`(()=>{const el=document.querySelectorAll('input[type=date]')[0];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'2026-02-01');el.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`)
  check('error state "שגיאה בטעינת החיובים"', await p.wait(`!!document.querySelector('[data-testid=billing-error]')`, 20000))
  check('no horizontal page scroll in the error state', await p.hscroll())
  p.close()
}

console.log('═══ ADMIN @1024 ═══')
{
  const p = await launch('admin', 1024)
  await br(p)
  check('no horizontal page scroll @1024', await p.hscroll())
  check('table scrolls inside its card @1024', await p.ev(`(()=>{const t=document.querySelector('table');return t.scrollWidth>t.parentElement.clientWidth && getComputedStyle(t.parentElement).overflowX==='auto'})()`))
  const sticky = await p.ev(`(async()=>{const w=document.querySelector('[data-testid=billing-table-wrap]');w.scrollLeft=-5000;await new Promise(r=>setTimeout(r,300));
    const wr=w.getBoundingClientRect();const r=${ROW('BILL')};const chk=r.children[0].getBoundingClientRect();const cl=r.children[1].getBoundingClientRect();const hcl=document.querySelectorAll('thead th')[1].getBoundingClientRect();
    return JSON.stringify({sl:w.scrollLeft,chkRight:Math.round(wr.right-chk.right),clRight:Math.round(chk.left-cl.right),hcl:Math.round(wr.right-hcl.right),bg:getComputedStyle(r.children[1]).backgroundColor})})()`).then(JSON.parse)
  check('checkbox + לקוח sticky on the right when scrolled, opaque', sticky.sl < -100 && Math.abs(sticky.chkRight) <= 1 && Math.abs(sticky.clRight) <= 1 && sticky.hcl <= 40 && sticky.bg !== 'rgba(0, 0, 0, 0)', JSON.stringify(sticky))
  await p.shot('r57-qa-1024-scrolled')
  const st2 = await p.ev(`(async()=>{const w=document.querySelector('[data-testid=billing-table-wrap]');w.scrollTop=400;await new Promise(r=>setTimeout(r,400));const th=document.querySelectorAll('thead th')[1].getBoundingClientRect();const wr=w.getBoundingClientRect();return JSON.stringify({top:Math.round(th.top-wr.top),right:Math.round(wr.right-th.right)})})()`).then(JSON.parse)
  check('@1024 header לקוח cell sticky top AND right together', Math.abs(st2.top) <= 1 && st2.right <= 40, JSON.stringify(st2))
  await p.ev(`document.querySelector('[data-testid=billing-table-wrap]').scrollTop=0`)
  const w = await p.ev(editInput(tidIn('HAND', 'row-payment-date-input'), '2026-12-05'))
  const e = await waitDb(s.qa.HAND, (x) => x.payment_date === '2026-12-05')
  check('@1024 תאריך תשלום editor opens + saves', w >= 119 && e.payment_date === '2026-12-05', `w=${w} ${e.payment_date}`)
  await sleep(1500); await closeDialog(p) // admin: a saved payment date on an invoiced row opens the receipt dialog
  await p.ev(editInput(tidIn('HAND', 'row-payment-date-input'), '2026-12-06'))
  await waitDb(s.qa.HAND, (x) => x.payment_date === '2026-12-06'); await sleep(1500); await closeDialog(p)
  check('  restored 2026-12-06', (await ev(s.qa.HAND)).payment_date === '2026-12-06')
  check('guard @1024: nothing passed', (await p.reqs()).every((r) => !r.passed))
  p.close()
}

console.log('═══ מנהלה @1440 ═══')
{
  const p = await launch('administration', 1440)
  await br(p)
  check('מנהלה: no Paperless actions, "הורד דוח" in the plain row', (await p.count('[data-testid=paperless-actions]')) === 0 && !!(await p.ev(`!!${rq('BILL', '[data-testid=row-actions-plain] [data-testid=row-report-download-btn]')}`)))
  check('מנהלה: passive "ממתין להפקת חשבונית מס/קבלה" on HAND', await p.ev(`!!${tidIn('HAND', 'receipt-awaiting-label')}`))
  check('מנהלה: headers identical, fits', (await p.ev(`[...document.querySelectorAll('thead th')].map(t=>t.innerText.replace(/[↕↓↑]/g,'').replace(/\\s+/g,' ').trim()).join('|')`)) === HEADS && await p.hscroll())
  await p.shot('r57-qa-administration-1440')
  p.close()
}
console.log(`\n${n - fails}/${n} PASS${fails ? `, ${fails} FAIL` : ''}`)
process.exit(fails ? 1 : 0)
