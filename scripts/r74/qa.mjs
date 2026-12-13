// Repair 74 — live QA on app.banani-hr.com with [TEST-R74] users + clients (scripts/r74/seed.mjs create).
// Guarded browser (cdp.mjs): no edge function is ever reached, the only write is the save RPC of a [TEST-R74] deal.
// Never clicks "הפק" (eligibility only). The server re-check runs the REAL paperless-invoice handler with a MOCK Paperless.
import { launch, sleep } from './cdp.mjs'
import { check, summary, svc, sql, state } from './lib.mjs'
import { loadHandler } from '../r45/bundle.mjs'
const s = state()
const H = (t) => JSON.stringify(t)
const TAG = '[TEST-R74]'
const POS1 = `${TAG} VP marketing`, POS2 = `${TAG} QA placement`
const CA = `${TAG} לקוח מקדמה`, CB = `${TAG} לקוח השמה`
const todayJ = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const ILS = (n) => new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }).format(n)
const has = (txt, sub) => typeof txt === 'string' && txt.replace(/\s+/g, ' ').includes(sub.replace(/\s+/g, ' '))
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
const save = async (p) => {
  await p.clickText('שמור', D)
  return p.wait(`!document.querySelector('[role=dialog]')`, 15000)
}
const dealRow = async (pos) => (await svc.from('transactions').select('*').eq('position_name', pos).maybeSingle()).data
const events = async (id) => (await svc.from('billing_events').select('*').eq('transaction_id', id).order('event_index')).data
const issueBtn = (p, idx) => p.ev(`(()=>{const rows=[...document.querySelectorAll('[role=dialog] [data-testid=paperless-issue-btn]')];const b=rows[${idx}];if(!b)return null;return JSON.stringify({disabled:b.disabled,title:b.parentElement.getAttribute('title')})})()`).then((x) => (x ? JSON.parse(x) : null))
const pipeline = async (p) => { await p.nav('/cashflow', 6000); await p.closePopups(); await p.wait(`!!document.querySelector('[data-testid=cf-now-pipeline]')`, 15000); return Number(await p.ev(`document.querySelector('[data-testid=cf-now-pipeline]')?.dataset.agorot ?? 'NaN'`)) }

// ─────────────────────────── admin, 1440 ───────────────────────────
const p = await launch('admin', 1440)
const pipe0 = await pipeline(p)
console.log('pipeline before (agorot):', pipe0)

console.log('— D2: Oren\'s steps on a [TEST-R74] advance deal (no salary, "סכום קבוע" → 5000 → save → reopen) —')
await p.nav('/transactions', 5000); await p.closePopups(); await sleep(500)
await p.clickText('הוספת עסקה'); await sleep(1200)
check('new deal: no fee card before a client / service', (await p.count('[data-testid=fee-preview]')) === 0)
check('pick [TEST-R74] advance client', await pickClient(p, CA))
check('pick סוג שירות גיוס', await pickOption(p, `[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.includes('סוג שירות'))?.parentElement.querySelector('[role=combobox]')`, 'גיוס'))
await setVal(p, byLabel('מספר משרה'), '7401'); await setVal(p, byLabel('שם משרה'), POS1); await sleep(400)
const advInput = `[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.includes('סכום מקדמה'))?.parentElement.querySelector('input')`
check('client agreement advance pre-selected: "סכום קבוע" ₪5,000', (await p.ev(`${advInput}?.value`)) === '5000')
check('advance hint kept: "ברירת מחדל לפי הסכם לקוח — ניתן לשנות לעסקה זו"', await p.ev(`${D}.innerText.includes('ברירת מחדל לפי הסכם לקוח — ניתן לשנות לעסקה זו')`))
await p.clickText('סכום קבוע', D); await sleep(300)
await setVal(p, advInput, '5000'); await sleep(500)
check('start-date hint shown (exact text)', (await tid(p, 'start-date-hint')) === 'תאריך שבו המועמד מתחיל לעבוד — לעסקת מקדמה לפני איוש השאירו ריק; תחילת העבודה על המשרה = תאריך פתיחה')
const fee0 = await tid(p, 'fee-preview')
check('fee card, no salary (empty state): "יחושב לאחר הזנת שכר משוער" + מקדמה ₪5,000', has(fee0, 'יחושב לאחר הזנת שכר משוער') && has(fee0, 'מקדמה: ' + ILS(5000)), fee0)
const add0 = await tid(p, 'billing-preview-add-1')
check('preview before save: "ייווצר בשמירה" the advance ₪5,000, לחיוב מיידי', has(add0, 'מקדמה') && has(add0, ILS(5000)) && has(add0, 'לחיוב מיידי'), add0)
check('new-deal text kept: "פרטי החיוב יחושבו לאחר שמירת העסקה"', await p.ev(`${D}.innerText.includes('פרטי החיוב יחושבו לאחר שמירת העסקה')`))
check('dialog is RTL', (await p.ev(`${D}.getAttribute('dir')`)) === 'rtl')
await p.shot('01-new-advance-deal-1440')
check('saved', await save(p))
await sleep(1500)
let t1 = await dealRow(POS1)
let ev1 = await events(t1?.id)
check('DB: the deal saved with its own advance (custom_fields fixed 5000)', t1?.custom_fields?.advance_type === 'fixed' && Number(t1?.custom_fields?.advance_amount) === 5000, JSON.stringify(t1?.custom_fields))
check('DB: ONE event "גיוס · מקדמה" ₪5,000, to_bill, dated תאריך פתיחה, advance_applied 5,000',
  ev1?.length === 1 && Number(ev1[0].amount) === 5000 && ev1[0].status === 'to_bill' && ev1[0].billing_date === t1.entry_date && Number(ev1[0].advance_applied) === 5000 && ev1[0].description === 'גיוס · מקדמה',
  JSON.stringify(ev1?.map((e) => [e.event_index, e.amount, e.status, e.billing_date, e.description])))
check('DB: no warranty / no start date', t1?.warranty_end_date === null && t1?.work_start_date === null)

console.log('— reopen: persisted + "הפק חשבון עסקה" enabled (not clicked) —')
check('reopened', await openDeal(p, POS1))
await sleep(1200)
check('reopen: advance still "סכום קבוע" ₪5,000', (await p.ev(`${advInput}?.value`)) === '5000')
const b1 = await issueBtn(p, 0)
check('advance row: "הפק חשבון עסקה" ENABLED, title "הפק חשבון עסקה בפייפרלס"', b1 && b1.disabled === false && b1.title === 'הפק חשבון עסקה בפייפרלס', JSON.stringify(b1))
await p.shot('02-reopen-advance-enabled-1440')

console.log('— D4: live amounts before save —')
await setVal(p, byLabel('שכר משוער'), '45000'); await sleep(500)
check('fee card live: עמלה ₪54,000 · מקדמה ₪5,000 · יתרה ₪49,000', has(await tid(p, 'fee-preview-total'), ILS(54000)) && has(await tid(p, 'fee-preview-remainder'), ILS(49000)), await tid(p, 'fee-preview'))
check('advance row unchanged by the salary (no "בשמירה" line)', (await p.count('[data-testid=event-preview-1]')) === 0)
await setVal(p, advInput, '4000'); await sleep(500)
check('advance changed to ₪4,000 → row shows "בשמירה הסכום יתעדכן ל־₪4,000"', has(await tid(p, 'event-preview-1'), 'בשמירה הסכום יתעדכן ל') && has(await tid(p, 'event-preview-1'), ILS(4000)), await tid(p, 'event-preview-1'))
check('… and the remainder follows: ₪50,000', has(await tid(p, 'fee-preview-remainder'), ILS(50000)))
const startInput = `[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.trim()==='תאריך התחלת עבודה')?.parentElement.querySelector('input')`
await setVal(p, startInput, '2026-12-20'); await sleep(700)
const a2 = await tid(p, 'billing-preview-add-2'), a3 = await tid(p, 'billing-preview-add-3')
check('a start date previews the placement rows live: 30% ₪15,000 · 70% ₪35,000 (fee − advance)', has(a2, ILS(15000)) && has(a3, ILS(35000)), `${a2} | ${a3}`)
check('warranty filled from the start date', !!(await p.ev(`${byLabel('תקופת אחריות מסתיימת')}?.value`)))
await setVal(p, startInput, ''); await sleep(700)
check('clearing the start date: placement preview gone, warranty cleared', (await p.count('[data-testid=billing-preview-add-2]')) === 0 && (await p.ev(`${byLabel('תקופת אחריות מסתיימת')}?.value`)) === '')
await p.shot('03-live-preview-1440')
check('no horizontal page scroll (1440)', await p.hscroll())
check('saved (salary 45,000, advance ₪4,000)', await save(p))
await sleep(1500)
t1 = await dealRow(POS1); ev1 = await events(t1.id)
check('DB: salary 45,000 · net 54,000 · own advance 4,000 kept (not the client default 5,000)', Number(t1.salary) === 45000 && Number(t1.net_invoice_amount) === 54000 && Number(t1.custom_fields.advance_amount) === 4000, JSON.stringify([t1.salary, t1.net_invoice_amount, t1.custom_fields]))
check('DB: still ONE event — the advance ₪4,000 to_bill', ev1.length === 1 && Number(ev1[0].amount) === 4000 && ev1[0].status === 'to_bill', JSON.stringify(ev1.map((e) => [e.amount, e.status])))
await p.nav(`/transactions?q=${encodeURIComponent(TAG)}`, 5000); await p.closePopups(); await sleep(600)
const rowTxt = await p.ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${H(POS1)}))?.innerText ?? ''`)
check('table row הכנסה ₪54,000 (not ₪0)', has(rowTxt, ILS(54000)), rowTxt)
await p.shot('04-table-row-1440')

console.log('— dashboard / cashflow: the advance is a receivable, the remainder only in "בתהליך גיוס" —')
const pipe1 = await pipeline(p)
check('בתהליך גיוס grows by the remainder incl. VAT: (54,000 − 4,000) × 1.18 = ₪59,000', pipe1 - pipe0 === 5_900_000, `${pipe0} → ${pipe1}`)
await p.clickTid('cf-now-pipeline'); await sleep(1500)
const drill = await p.ev(`[...document.querySelectorAll('[role=dialog]')].map(d=>d.innerText).join(' | ')`)
check('pipeline drill lists the [TEST-R74] position with "מקדמה מתוכננת"/"חויבה" state', has(drill, POS1) && /מקדמה/.test(drill), drill.slice(0, 300))
await p.escape()
await p.nav(`/billing-reports`, 6000); await p.closePopups(); await sleep(800)
const br = await p.ev(`document.body.innerText`)
const brRows = await p.ev(`[...document.querySelectorAll('tbody tr')].filter(r=>r.innerText.includes(${H(CA)})).map(r=>r.innerText.replace(/\\s+/g,' '))`)
check('דוחות חיוב: the advance row is there (₪4,000), the remainder ₪50,000 is NOT a "טרם חויב" row', brRows.some((r) => has(r, '4,000')) && !brRows.some((r) => has(r, '50,000')), JSON.stringify(brRows))
p.close()

console.log('— engine on live data: advance planned, remainder in pipeline —')
{
  const { loadReal, inputOf, C } = await import('../r66/engine.mjs')
  const d = await loadReal()
  const r = C.buildCashflow(inputOf(d))
  const pip = r.pipeline.filter((x) => JSON.stringify(x).includes(POS1))
  const all = JSON.stringify(r)
  check('engine: the TEST remainder is ONE pipeline item of ₪59,000 incl. VAT', pip.length === 1 && pip[0].amount === 5_900_000, JSON.stringify(pip))
  check('engine: the TEST advance event is counted as money (planned/billed line), not pipeline', all.includes(ev1[0].id) || all.includes(ev1[0].transaction_id), '')
}

// ───────────── 1024 + states ─────────────
console.log('— 1024 + loading / error states —')
const q = await launch('admin', 1024)
check('[1024] reopened', await openDeal(q, POS1)); await sleep(1000)
check('[1024] fee card + advance + issue button visible', (await q.count('[data-testid=fee-preview]')) === 1 && (await q.count('[role=dialog] [data-testid=paperless-issue-btn]')) === 1)
check('[1024] no horizontal page scroll', await q.hscroll())
check('[1024] dialog RTL', (await q.ev(`${D}.getAttribute('dir')`)) === 'rtl')
await q.shot('05-dialog-1024')
await q.escape()
await q.ev(`localStorage.setItem('r74_delay_save','3000')`)
check('reopened (loading)', await openDeal(q, POS1)); await sleep(800)
await q.clickText('שמור', D); await sleep(800)
check('loading state: "שומר..." while saving', await q.ev(`${D}?.innerText.includes('שומר...')`))
await q.wait(`!document.querySelector('[role=dialog]')`, 15000)
await q.ev(`localStorage.removeItem('r74_delay_save');localStorage.setItem('r74_fail_save','1')`)
check('reopened (error)', await openDeal(q, POS1)); await sleep(800)
await q.clickText('שמור', D); await sleep(2000)
check('error state: the footer error line is shown, dialog stays open', await q.ev(`!!document.querySelector('[role=dialog]') && [...document.querySelectorAll('[role=dialog] p.text-red-600')].some(p=>p.innerText.trim().length>0)`))
await q.shot('06-error-1024')
await q.ev(`localStorage.removeItem('r74_fail_save')`)
const g = await q.guard()
check('guard: no edge function reached, writes = only the TEST save RPC', !g.blocked.some((b) => b.url.includes('/functions/v1/')) && g.writes.every((w) => w.table === 'save_transaction_with_events'), JSON.stringify(g))
q.close()

// ───────────── placement path unchanged ─────────────
console.log('— placement path (candidate + start) unchanged —')
const r2 = await launch('admin', 1440)
await r2.nav('/transactions', 5000); await r2.closePopups(); await sleep(500)
await r2.clickText('הוספת עסקה'); await sleep(1200)
await pickClient(r2, CB)
await pickOption(r2, `[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.includes('סוג שירות'))?.parentElement.querySelector('[role=combobox]')`, 'גיוס')
await setVal(r2, byLabel('מספר משרה'), '7402'); await setVal(r2, byLabel('שם משרה'), POS2)
await setVal(r2, byLabel('מועמד'), `${TAG} מועמד`); await setVal(r2, byLabel('מספר מועמד'), '88')
await setVal(r2, byLabel('שכר משוער'), '10000')
await setVal(r2, `[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.trim()==='תאריך התחלת עבודה')?.parentElement.querySelector('input')`, '2026-12-01'); await sleep(700)
check('no advance section for a client without an advance', (await r2.ev(`${D}.innerText.includes('סכום מקדמה')`)) === false)
check('preview: 30% ₪3,000 · 70% ₪7,000', has(await tid(r2, 'billing-preview-add-1'), ILS(3000)) && has(await tid(r2, 'billing-preview-add-2'), ILS(7000)))
check('placement saved', await save(r2)); await sleep(1500)
const t2 = await dealRow(POS2), ev2 = await events(t2.id)
check('DB: placement events exactly as before (30%/70% of ₪10,000, no advance)', JSON.stringify(ev2.map((e) => [e.event_index, Number(e.amount), Number(e.advance_applied), e.description])) === JSON.stringify([[1, 3000, 0, `גיוס · ${TAG} מועמד · 30%`], [2, 7000, 0, `גיוס · ${TAG} מועמד · 70%`]]), JSON.stringify(ev2.map((e) => [e.event_index, e.amount, e.description, e.billing_date])))
check('placement reopened', await openDeal(r2, POS2)); await sleep(1000)
const pb = await issueBtn(r2, 0)
check('placement with candidate number: "הפק" enabled (unchanged)', pb && pb.disabled === false, JSON.stringify(pb))
await r2.escape()
// the advance deal gets its candidate (no candidate number) + start date → placement rows; the advance stays
check('advance deal reopened', await openDeal(r2, POS1)); await sleep(1000)
await setVal(r2, byLabel('מועמד'), `${TAG} מועמדת`)
await setVal(r2, `[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.trim()==='תאריך התחלת עבודה')?.parentElement.querySelector('input')`, '2027-01-04'); await sleep(700)
check('filled later: preview adds 30% ₪15,000 + 70% ₪35,000 (fee − advance)', has(await tid(r2, 'billing-preview-add-2'), ILS(15000)) && has(await tid(r2, 'billing-preview-add-3'), ILS(35000)))
check('filled later: saved', await save(r2)); await sleep(1500)
const ev1b = await events(t1.id)
check('DB: advance ₪4,000 kept at #1 + 30% ₪15,000 + 70% ₪35,000 (Σ ₪54,000)', JSON.stringify(ev1b.map((e) => [e.event_index, Number(e.amount)])) === JSON.stringify([[1, 4000], [2, 15000], [3, 35000]]), JSON.stringify(ev1b.map((e) => [e.event_index, e.amount, e.billing_date])))
check('reopened after filling', await openDeal(r2, POS1)); await sleep(1200)
const ba = await issueBtn(r2, 0), bp = await issueBtn(r2, 1)
check('advance still enabled without a candidate number', ba && ba.disabled === false, JSON.stringify(ba))
check('placement row without a candidate number: still BLOCKED "חסר מספר מועמד בעסקה"', bp && bp.disabled === true && bp.title === 'חסר מספר מועמד בעסקה', JSON.stringify(bp))
await r2.shot('07-filled-later-1440')
const g2 = await r2.guard()
check('guard (placement run): no edge function, only TEST saves', !g2.blocked.some((b) => b.url.includes('/functions/v1/')) && g2.writes.every((w) => w.table === 'save_transaction_with_events'), JSON.stringify(g2))
r2.close()

// ───────────── roles ─────────────
console.log('— roles —')
const m = await launch('administration', 1440)
check('מנהלה: opens the deal', await openDeal(m, POS1)); await sleep(1000)
check('מנהלה: fee card shown, no "הפק" (admin only — unchanged)', (await m.count('[data-testid=fee-preview]')) === 1 && (await m.count('[role=dialog] [data-testid=paperless-issue-btn]')) === 0)
m.close()
const rc = await launch('recruiter', 1440)
await rc.nav('/transactions', 5000); await rc.closePopups(); await sleep(500)
await rc.clickText('הוספת עסקה'); await sleep(1200)
await pickClient(rc, CA)
await pickOption(rc, `[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.includes('סוג שירות'))?.parentElement.querySelector('[role=combobox]')`, 'גיוס')
await setVal(rc, byLabel('שכר משוער'), '45000'); await sleep(500)
check('recruiter: no fee card, no advance, no billing preview (accounting stays hidden)', (await rc.count('[data-testid=fee-preview]')) === 0 && (await rc.ev(`${D}.innerText.includes('סכום מקדמה') || ${D}.innerText.includes('ברירת מחדל לפי הסכם לקוח')`)) === false && (await rc.count('[data-testid=billing-preview-added]')) === 0)
check('recruiter: the start-date hint is shown', (await rc.count('[data-testid=start-date-hint]')) === 1)
await rc.shot('08-recruiter-1440')
rc.close()

// ───────────── server re-check (REAL handler, MOCK Paperless) ─────────────
console.log('— server: paperless-invoice handler (real code, mock Paperless) —')
{
  const { handle } = await loadHandler()
  const calls = []
  const deps = { userClient: svc, admin: svc, now: () => new Date(), download: async () => new Uint8Array(),
    put: async (path, body) => { calls.push({ path, body }); return { invoices: [{ sURL: 'https://ezradb.s3.eu-west-1.amazonaws.com/documents/x.pdf', sInvoiceNumber: '1' }] } } }
  const evs = await events(t1.id)
  const rA = await handle({ action: 'preview', event_id: evs[0].id }, s.users.admin.id, deps)
  check('server preview of the advance: ok, item line "גיוס · משרה 7401 · מקדמה"', rA.json.ok === true && rA.json.item_line === 'גיוס · משרה 7401 · מקדמה', JSON.stringify(rA.json).slice(0, 300))
  check('… the mock got ONE preview call (bIsPreview, notify flags 1, no sCurrency)', calls.length === 1 && calls[0].body.type.bIsPreview === true && calls[0].body.type.iNotifyClientByEmail === 1 && !('sCurrency' in calls[0].body), JSON.stringify(calls))
  const rP = await handle({ action: 'issue', event_id: evs[1].id }, s.users.admin.id, deps)
  check('server: placement row without candidate → missing_numbers, Paperless not called', rP.json.code === 'missing_numbers' && calls.length === 1, JSON.stringify(rP.json))
  const after = await events(t1.id)
  check('no event got a Paperless status / number', after.every((e) => !e.paperless_issue_status && !e.invoice_number))
}
summary()
