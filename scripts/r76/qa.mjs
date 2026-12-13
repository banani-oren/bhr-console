// Repair 76 — live QA on app.banani-hr.com with [TEST-R76] users + clients (scripts/r76/seed.mjs create).
// Guarded browser (cdp.mjs): no edge function is ever reached; the only write is the save RPC of a [TEST-R76] deal.
// Never clicks "הפק" (eligibility only). Service-role writes only touch [TEST-R76] rows.
import { launch, sleep } from './cdp.mjs'
import { check, summary, svc } from './lib.mjs'
const H = (t) => JSON.stringify(t)
const TAG = '[TEST-R76]'
const POS1 = `${TAG} VP marketing`
const CA = `${TAG} לקוח מקדמה`
const ILS = (n) => new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }).format(n)
const norm = (x) => x.replace(/[\u200e\u200f\u00a0\s]+/g, '')
const has = (txt, sub) => typeof txt === 'string' && norm(txt).includes(norm(sub))
const HINT = 'יוזנו כשיש מועמד — תחילת העבודה על המשרה = תאריך פתיחה'
const mouseClick = async (p, expr) => {
  const r = JSON.parse(await p.ev(`(()=>{const e=${expr};if(!e)return 'null';e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();return JSON.stringify({x:b.x+b.width/2,y:b.y+b.height/2})})()`))
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 })
  return true
}
const D = `document.querySelector('[role=dialog]')`
const byLabel = (txt, sel = 'input') => `[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.trim()===${H(txt)})?.parentElement.querySelector(${H(sel)})`
const setVal = (p, expr, v) => p.ev(`(()=>{const el=${expr};if(!el)return false;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${H(v)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`)
const pickOption = async (p, triggerExpr, text) => {
  await mouseClick(p, triggerExpr); await sleep(600)
  const ok = await mouseClick(p, `[...document.querySelectorAll('[role=option]')].find(x=>x.innerText.trim()===${H(text)})`)
  await sleep(700); return ok
}
const pickClient = async (p, name) => {
  await mouseClick(p, `[...document.querySelectorAll('[role=dialog] input')].find(i=>i.placeholder.startsWith('חיפוש לקוח'))`)
  await setVal(p, `[...document.querySelectorAll('[role=dialog] input')].find(i=>i.placeholder.startsWith('חיפוש לקוח'))`, name)
  await sleep(900)
  const ok = await mouseClick(p, `[...document.querySelectorAll('[role=dialog] button')].find(b=>b.innerText.split('\\n')[0].trim()===${H(name)})`)
  await sleep(800); return ok
}
const tid = (p, id) => p.ev(`document.querySelector('[data-testid="${id}"]')?.innerText ?? null`)
const openDeal = async (p, pos) => {
  await p.nav(`/transactions?q=${encodeURIComponent(TAG)}`, 5000); await p.closePopups(); await sleep(500)
  await p.ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${H(pos)}))?.click()`)
  return p.wait(`!!document.querySelector('[role=dialog]') && document.querySelector('[role=dialog]').innerText.includes('חיובים ותשלומים')`, 10000)
}
const save = async (p) => { await p.clickText('שמור', D); return p.wait(`!document.querySelector('[role=dialog]')`, 15000) }
const dealRow = async (pos) => (await svc.from('transactions').select('*').eq('position_name', pos).maybeSingle()).data
const events = async (id) => (await svc.from('billing_events').select('*').eq('transaction_id', id).order('event_index')).data
const shape = (evs) => evs.map((e) => [e.event_index, Number(e.amount), e.status, e.description])
const START = `document.querySelector('[role=dialog] [data-testid=work-start-input]')`
const WARR = `document.querySelector('[role=dialog] [data-testid=warranty-end-input]')`
const CLOSE = byLabel('תאריך סגירה')
const dates = async (p) => JSON.parse(await p.ev(`JSON.stringify({start:${START}?.disabled, warr:${WARR}?.disabled, close:${CLOSE}?.disabled, startTitle:${START}?.title})`))
const pipeline = async (p) => { await p.nav('/cashflow', 6000); await p.closePopups(); await p.wait(`!!document.querySelector('[data-testid=cf-now-pipeline]')`, 15000); return Number(await p.ev(`document.querySelector('[data-testid=cf-now-pipeline]')?.dataset.agorot ?? 'NaN'`)) }
const issueBtn = (p, idx) => p.ev(`(()=>{const b=[...document.querySelectorAll('[role=dialog] [data-testid=paperless-issue-btn]')][${idx}];if(!b)return null;return JSON.stringify({disabled:b.disabled,title:b.parentElement.getAttribute('title')})})()`).then((x) => (x ? JSON.parse(x) : null))

// ─────────────────────────── admin, 1440 ───────────────────────────
const p = await launch('admin', 1440)
const pipe0 = await pipeline(p)
console.log('pipeline before (agorot):', pipe0)

console.log('— new advance deal WITHOUT a candidate —')
await p.nav('/transactions', 5000); await p.closePopups(); await sleep(500)
await p.clickText('הוספת עסקה'); await sleep(1200)
check('pick [TEST-R76] advance client', await pickClient(p, CA))
check('pick סוג שירות גיוס', await pickOption(p, `[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.includes('סוג שירות'))?.parentElement.querySelector('[role=combobox]')`, 'גיוס'))
await setVal(p, byLabel('מספר משרה'), '7601'); await setVal(p, byLabel('שם משרה'), POS1); await sleep(500)
let dd = await dates(p)
check('D3: no candidate → "תאריך התחלת עבודה" + "תקופת אחריות מסתיימת" DISABLED, close date enabled', dd.start === true && dd.warr === true && dd.close === false, JSON.stringify(dd))
check('D3: hint exact text', (await tid(p, 'no-candidate-hint')) === HINT, await tid(p, 'no-candidate-hint'))
check('D3: the start date input carries the hint as its title', dd.startTitle === HINT)
check('empty state: no salary → no "יתרה על העץ" line (amount unknown)', (await p.count('[data-testid=tree-remainder]')) === 0)
await setVal(p, byLabel('שכר משוער'), '45000'); await sleep(600)
check('D3: read-only "יתרה על העץ: ₪49,000 — תחויב באיוש"', has(await tid(p, 'tree-remainder'), `יתרה על העץ: ${ILS(49000)} — תחויב באיוש`), await tid(p, 'tree-remainder'))
check('preview: only the advance will be created (no 30% / 70%)', has(await tid(p, 'billing-preview-add-1'), ILS(5000)) && (await p.count('[data-testid=billing-preview-add-2]')) === 0)
await setVal(p, CLOSE, '2026-12-10'); await sleep(400)
check('close date stays editable and keeps its value', (await p.ev(`${CLOSE}?.value`)) === '2026-12-10')
check('dialog RTL', (await p.ev(`${D}.getAttribute('dir')`)) === 'rtl')
await p.shot('01-new-no-candidate-1440')
check('saved (1st)', await save(p)); await sleep(1500)
let t1 = await dealRow(POS1)
check('DB after save 1: ONE event, the advance ₪5,000; no start / warranty; close date kept', JSON.stringify(shape(await events(t1.id))) === JSON.stringify([[1, 5000, 'to_bill', 'גיוס · מקדמה']]) && !t1.work_start_date && !t1.warranty_end_date && t1.close_date === '2026-12-10', JSON.stringify(shape(await events(t1.id))))

console.log('— reopen + save again (2nd) —')
check('reopened', await openDeal(p, POS1)); await sleep(1200)
dd = await dates(p)
check('reopen: start + warranty still disabled', dd.start && dd.warr)
const add = await p.ev(`JSON.stringify((()=>{const b=document.querySelector('[role=dialog] [data-testid=add-event-btn]');return b?{d:b.disabled,t:b.title}:null})())`)
check('"+ הוסף אירוע" present but disabled, with the reason', has(add, '"d":true') && has(add, 'אין מועמד בעסקה'), add)
const b1 = await issueBtn(p, 0)
check('issue-flow eligibility: the advance row "הפק" ENABLED (not clicked)', b1 && b1.disabled === false, JSON.stringify(b1))
check('the billing section shows only the advance row', (await p.count('[role=dialog] [data-testid=paperless-issue-btn]')) === 1)
check('tree line in the edit dialog', has(await tid(p, 'tree-remainder'), ILS(49000)))
await p.shot('02-reopen-no-candidate-1440')
check('no horizontal page scroll (1440)', await p.hscroll())
check('saved (2nd)', await save(p)); await sleep(1500)
check('DB after save 2: still ONLY the advance', JSON.stringify(shape(await events(t1.id))) === JSON.stringify([[1, 5000, 'to_bill', 'גיוס · מקדמה']]))

console.log('— Oren\'s path: a start date already stored on a no-candidate deal (set on the TEST row only), edit + re-save —')
await svc.from('transactions').update({ work_start_date: '2026-12-10', warranty_end_date: '2027-01-24' }).eq('id', t1.id).like('position_name', `${TAG}%`)
check('reopened (stale start date)', await openDeal(p, POS1)); await sleep(1200)
check('stale start date shown but disabled', (await p.ev(`${START}?.value`)) === '2026-12-10' && (await p.ev(`${START}?.disabled`)) === true)
check('preview: no placement row would be created', (await p.count('[data-testid=billing-preview-add-2]')) === 0 && (await p.count('[data-testid=billing-preview-add-3]')) === 0)
await setVal(p, byLabel('שכר משוער'), '50000'); await sleep(500)
check('edit salary → tree line ₪55,000', has(await tid(p, 'tree-remainder'), ILS(55000)), await tid(p, 'tree-remainder'))
check('saved (edit + re-save)', await save(p)); await sleep(1500)
check('DB after edit + re-save: still ONLY the advance (no 30% / 70% despite the start date)', JSON.stringify(shape(await events(t1.id))) === JSON.stringify([[1, 5000, 'to_bill', 'גיוס · מקדמה']]), JSON.stringify(shape(await events(t1.id))))
const pipe1 = await pipeline(p)
check('/cashflow "בתהליך גיוס" grows by the remainder incl. VAT: (60,000 − 5,000) × 1.18 = ₪64,900', pipe1 - pipe0 === 6_490_000, `${pipe0} → ${pipe1}`)

console.log('— a candidate arrives: fields enable, placement events are created —')
check('reopened', await openDeal(p, POS1)); await sleep(1000)
await setVal(p, byLabel('מועמד'), `${TAG} מועמדת`); await sleep(500)
dd = await dates(p)
check('candidate entered → start + warranty ENABLED, hint gone, tree line gone', dd.start === false && dd.warr === false && (await p.count('[data-testid=no-candidate-hint]')) === 0 && (await p.count('[data-testid=tree-remainder]')) === 0, JSON.stringify(dd))
check('the Repair 74 start-date hint is back', (await p.count('[data-testid=start-date-hint]')) === 1)
await setVal(p, START, '2027-01-04'); await sleep(800)
const a2 = await tid(p, 'billing-preview-add-2'), a3 = await tid(p, 'billing-preview-add-3')
check('preview: 30% ₪16,500 + 70% ₪38,500 (fee 60,000 − advance 5,000)', has(a2, ILS(16500)) && has(a3, ILS(38500)), `${a2} | ${a3}`)
check('"+ הוסף אירוע" enabled with a candidate', (await p.ev(`document.querySelector('[role=dialog] [data-testid=add-event-btn]')?.disabled`)) === false)
await p.shot('03-candidate-arrives-1440')
check('saved (with candidate)', await save(p)); await sleep(1500)
t1 = await dealRow(POS1)
const evC = await events(t1.id)
check('DB: advance kept + 30% ₪16,500 + 70% ₪38,500 (Σ ₪60,000), warranty set', JSON.stringify(evC.map((e) => [e.event_index, Number(e.amount)])) === JSON.stringify([[1, 5000], [2, 16500], [3, 38500]]) && !!t1.warranty_end_date, JSON.stringify(shape(evC)))
const pipe2 = await pipeline(p)
check('/cashflow: the remainder left "בתהליך גיוס" (back to the baseline)', pipe2 === pipe0, `${pipe0} → ${pipe2}`)
p.close()

// ───────────── 1024 + states ─────────────
console.log('— 1024 + loading / error states (a fresh no-candidate deal) —')
const POS2 = `${TAG} QA open`
const q = await launch('admin', 1024)
await q.nav('/transactions', 5000); await q.closePopups(); await sleep(500)
await q.clickText('הוספת עסקה'); await sleep(1200)
await pickClient(q, CA)
await pickOption(q, `[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.includes('סוג שירות'))?.parentElement.querySelector('[role=combobox]')`, 'גיוס')
await setVal(q, byLabel('מספר משרה'), '7602'); await setVal(q, byLabel('שם משרה'), POS2); await setVal(q, byLabel('שכר משוער'), '20000'); await sleep(500)
dd = await dates(q)
check('[1024] start + warranty disabled, hint + tree line visible', dd.start && dd.warr && (await q.count('[data-testid=no-candidate-hint]')) === 1 && (await q.count('[data-testid=tree-remainder]')) === 1)
check('[1024] no horizontal page scroll', await q.hscroll())
check('[1024] dialog RTL', (await q.ev(`${D}.getAttribute('dir')`)) === 'rtl')
await q.shot('04-new-no-candidate-1024')
await q.ev(`localStorage.setItem('r76_delay_save','3000')`)
await q.clickText('שמור', D); await sleep(800)
check('loading state: "שומר..." while saving', await q.ev(`${D}?.innerText.includes('שומר...')`))
await q.wait(`!document.querySelector('[role=dialog]')`, 15000)
await q.ev(`localStorage.removeItem('r76_delay_save')`)
const t2 = await dealRow(POS2)
check('DB: the 1024 deal = only its advance', JSON.stringify(shape(await events(t2.id))) === JSON.stringify([[1, 5000, 'to_bill', 'גיוס · מקדמה']]))
await q.ev(`localStorage.setItem('r76_fail_save','1')`)
check('reopened (error)', await openDeal(q, POS2)); await sleep(800)
await q.clickText('שמור', D); await sleep(2000)
check('error state: the footer error line is shown, dialog stays open', await q.ev(`!!document.querySelector('[role=dialog]') && [...document.querySelectorAll('[role=dialog] p.text-red-600')].some(p=>p.innerText.trim().length>0)`))
await q.shot('05-error-1024')
await q.ev(`localStorage.removeItem('r76_fail_save')`)
const g = await q.guard()
check('guard: no edge function reached, writes = only the TEST save RPC', !g.blocked.some((b) => b.url.includes('/functions/v1/')) && g.writes.every((w) => w.table === 'save_transaction_with_events'), JSON.stringify(g))
q.close()

// ───────────── roles ─────────────
console.log('— roles —')
const m = await launch('administration', 1440)
check('מנהלה: opens the no-candidate deal', await openDeal(m, POS2)); await sleep(1000)
dd = await dates(m)
check('מנהלה: start + warranty disabled, "+ הוסף אירוע" disabled', dd.start && dd.warr && (await m.ev(`document.querySelector('[role=dialog] [data-testid=add-event-btn]')?.disabled`)) === true)
m.close()
const rc = await launch('recruiter', 1440)
await rc.nav('/transactions', 5000); await rc.closePopups(); await sleep(500)
await rc.clickText('הוספת עסקה'); await sleep(1200)
await pickClient(rc, CA)
await pickOption(rc, `[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.includes('סוג שירות'))?.parentElement.querySelector('[role=combobox]')`, 'גיוס')
await setVal(rc, byLabel('שכר משוער'), '45000'); await sleep(500)
dd = await dates(rc)
check('recruiter: no candidate → start disabled + hint; no tree line / fee card (accounting hidden)', dd.start && (await rc.count('[data-testid=no-candidate-hint]')) === 1 && (await rc.count('[data-testid=tree-remainder]')) === 0 && (await rc.count('[data-testid=fee-preview]')) === 0)
await rc.shot('06-recruiter-1440')
rc.close()

// ───────────── table row: start "—" / close for the no-candidate deal ─────────────
const v = await launch('admin', 1440)
await v.nav(`/transactions?q=${encodeURIComponent(TAG)}`, 5000); await v.closePopups(); await sleep(600)
const rowTxt = await v.ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${H(POS2)}))?.innerText ?? ''`)
check('table row of the no-candidate deal: הכנסה ₪24,000, סכום חשבוניות ₪0', has(rowTxt, ILS(24000)) && has(rowTxt, '₪0'), rowTxt.replace(/\s+/g, ' '))
await v.shot('07-table-1440')
v.close()
summary()
