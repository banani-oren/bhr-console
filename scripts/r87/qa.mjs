// Repair 87 UI QA (live app, or R87_BASE=http://localhost:4173) — [TEST-R87] users + 09/2025 rows; invoice-mail-search answers are SCRIPTED
// (cdp guard): no mailbox is read, no draft is made. 1440 + 1024 run side by side.
import { launch, sleep } from './cdp.mjs'
import { state } from './lib.mjs'
const S = state(), M = S.movs, BASE = process.env.R87_BASE ?? 'https://app.banani-hr.com'
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c === true) { pass++; console.log('PASS ', n) } else { fail++; console.log('FAIL ', n, x ?? '') } }
const tid = (t) => `document.querySelector('[data-testid=${t}]')`
const txt = (t) => `(${tid(t)}?.innerText ?? '')`
const FN = 'invoice-mail-search'
const cand = (address, date, automatic = false, source = 'mailbox', detail = 'x') => ({ address, source, detail, date, score: automatic ? 25 : 100, automatic })
const C = (k, o) => ({ supplier_key: `[test-r87] ${k}`, supplier_name: k, channel: 'none', address: null, source: 'manual', source_detail: null, source_date: null, confidence: 0, foreign_supplier: false, automatic: false, candidates: null, checked: { mail: true, next: null }, personal_area_url: null, contact_page_url: null, ...o })
const ans = (c, delay = 300, o = {}) => ({ json: { ok: true, contacts: [c], partial: false, mail_error: null, remaining: [], ...o }, delay })
const mail = (a, date, o = {}) => ({ channel: 'email', address: a, source: 'mailbox', source_detail: 'x', source_date: date, confidence: 90, candidates: [cand(a, date)], ...o })
const tami = C('tami', mail('support@strauss-water.example', '2023-03-27', { personal_area_url: 'https://www.tami4.co.il/login', candidates: [cand('support@strauss-water.example', '2023-03-27'), cand('operation@mail-tami4.example', '2026-11-06', true), cand('info@strauss-water.example', null, false, 'web', 'https://strauss-water.example/contact')] }))
const FIX = {
  one: C('one', mail('billing@one.example', '2026-07-01')), area: C('area', { personal_area_url: 'https://area.example/login', checked: { mail: true, site: true, next: null } }),
  form: C('form', { contact_page_url: 'https://form.example/contact', checked: { mail: true, site: true, next: null } }), none: C('none', { checked: { mail: true, site: true, next: null } }),
  err: C('err', {}), auto: C('auto', mail('notifications@auto.example', '2026-07-01', { automatic: true, candidates: [cand('notifications@auto.example', '2026-07-01', true)] })),
  portal: C('portal', { channel: 'portal', url: 'https://reportaproblem.apple.com', steps: ['x'], source: 'portal_list', checked: null }),
}
async function width(W) {
  const p = await launch(W === 1440 ? 'admin' : 'admin2', W, { height: 1000 })
  await p.nav(`${BASE}/cashflow?tab=recon&rm=2025-09`, 5000)
  ok(`${W}: recon tab`, await p.wait(`!!${tid('recon-tab')} && document.querySelectorAll('[data-testid=recon-row]').length>0`, 25000)); await p.closePopups()
  await p.ev(`[...document.querySelectorAll('[data-testid^=recon-toggle-]')].filter(b=>b.getAttribute('aria-expanded')==='false').forEach(b=>b.click());1`); await sleep(700)
  const open = async (k, ...a) => {
    await p.clearReqs(); await p.ev(`window.__r87.queue={};1`); if (a.length) await p.q(FN, ...a)
    const row = `document.querySelector('[data-testid=recon-row][data-id="${M[k]}"]')`
    if (!await p.ev(`!!${row}?.querySelector('[data-testid=recon-request]')`)) { await p.ev(`(${row}?.querySelector('[data-testid=recon-row-main]')??${row}?.querySelector('button')??${row})?.click();1`); await sleep(400) }
    const c = await p.ev(`(()=>{const b=${row}?.querySelector('[data-testid=recon-request]');if(!b)return false;b.click();return true})()`)
    if (!c) ok(`${W} ${k}: request button found`, false, await p.ev(`${row}?.outerHTML?.slice(0,600) ?? 'no row'`))
    await p.wait(`!!${tid('recon-request-dialog')}`, 5000)
  }
  const close = async () => { await p.clickText('סגור', tid('recon-request-dialog')); await sleep(350) }
  const stages = async () => (await p.reqs(FN)).filter((r) => r.body.action === 'contacts').map((r) => r.body.stage).join()
  const fits = () => p.ev(`(()=>{const d=${tid('recon-request-dialog')};const r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&d.scrollWidth<=d.clientWidth+1&&getComputedStyle(d).direction==='rtl'})()`)
  // several + old + automatic + personal area, through all the stages
  await open('tami', ans(C('tami', { checked: { mail: true, next: 'site' } }), 1500), ans(tami, 1500))
  ok(`${W} searching: "מחפש במייל…"`, await p.wait(`${txt('request-loading')}.trim()==='מחפש במייל…'`, 2500), await p.text('[data-testid=request-loading]'))
  ok(`${W} … then "מחפש באתר הספק…"; nothing half-found is shown meanwhile`, await p.wait(`${txt('request-loading')}.trim()==='מחפש באתר הספק…' && !${tid('request-to')} && !${tid('request-none')}`, 4000)); await p.shot(`search-${W}`)
  ok(`${W} several: the best one selected + in the box`, await p.wait(`${tid('request-to')}?.value==='support@strauss-water.example' && document.querySelectorAll('[data-testid=request-candidate]').length===3 && document.querySelectorAll('[data-testid=request-candidate] input')[0].checked`, 6000))
  ok(`${W} … two calls: mail, site`, await stages() === 'mail,site', await stages())
  ok(`${W} … source + date, amber old note, automatic label, page as source`, await p.ev(`(()=>{const c=[...document.querySelectorAll('[data-testid=request-candidate]')].map(e=>e.innerText);return c[0].includes('נמצא במייל מ-27/03/2023')&&c[0].includes('כתובת מ-27/03/2023, כדאי לוודא שהיא עדיין פעילה')&&c[1].includes('06/11/2026')&&c[1].includes('שולח אוטומטי')&&!c[1].includes('כדאי לוודא')&&c[2].includes('strauss-water.example/contact')})()`), await p.text('[data-testid=request-candidates]'))
  ok(`${W} … personal area link beside the address`, await p.ev(`${tid('request-personal-area-link')}?.getAttribute('href')==='https://www.tami4.co.il/login' && ${txt('request-personal-area')}.includes('לספק הזה יש אזור אישי')`))
  ok(`${W} … dialog RTL, fits, no sideways scroll`, await fits() === true && await p.hscroll()); await p.shot(`several-${W}`)
  await p.ev(`document.querySelectorAll('[data-testid=request-candidate] input')[2].click();1`); await sleep(200)
  ok(`${W} … switching fills the box`, await p.ev(`${tid('request-to')}.value==='info@strauss-water.example' && document.querySelectorAll('[data-testid=request-candidate] input')[2].checked`))
  await p.setInput('[data-testid=request-to]', 'my@own.example'); await sleep(200)
  ok(`${W} … typing is free; nothing stays ticked; draft enabled`, await p.ev(`![...document.querySelectorAll('[data-testid=request-candidate] input')].some(i=>i.checked) && !${tid('request-draft')}.disabled`))
  await p.setInput('[data-testid=request-to]', 'noreply@own.example'); await sleep(200)
  ok(`${W} … a no-reply address is refused`, await p.ev(`!!${tid('request-to-error')} && ${tid('request-draft')}.disabled`))
  ok(`${W} NO REGRESSION: every element of the dialog`, await p.ev(`document.querySelectorAll('[data-testid=request-row]').length===2 && ['request-rows','request-to','request-lang','request-refresh','request-draft','recon-request-copy','recon-request-mark','recon-request-text'].every(t=>!!document.querySelector('[data-testid='+t+']')) && ${txt('request-refresh')}.trim()==='חפש שוב' && ${txt('recon-request-mark')}.trim()==='סמן כנשלחה בקשה' && ${txt('request-rows')}.includes('מייל אחד עם טבלה') && [...${tid('request-lang')}.options].map(o=>o.text).join()==='עברית,English' && [...${tid('recon-request-dialog')}.querySelectorAll('button')].some(b=>b.innerText.trim()==='סגור') && ${tid('recon-request-text')}.value.length>20`))
  await close()
  // one
  await open('one', ans(FIX.one)); ok(`${W} one address: source line, no list, one call`, await p.wait(`${tid('request-to')}?.value==='billing@one.example' && ${txt('request-source')}.includes('נמצא במייל מ-01/07/2026') && !${tid('request-candidates')} && !${tid('request-old')}`, 5000) && await stages() === 'mail'); await p.shot(`one-${W}`)
  await p.clearReqs(); await p.q(FN, ans(FIX.one)); await p.clickTid('request-refresh'); await sleep(900); ok(`${W} "חפש שוב" → refresh:true, stage mail`, (await p.reqs(FN)).some((r) => r.body.refresh === true && r.body.stage === 'mail')); await close()
  // automatic only
  await open('auto', ans(FIX.auto)); ok(`${W} automatic sender only → labelled`, await p.wait(`${txt('request-automatic')}==='שולח אוטומטי, לא בטוח שמישהו קורא את התשובות'`, 5000)); await close()
  await open('auto', ans(C('auto', mail('dana@client.example', '2026-07-01', { candidates: [{ ...cand('dana@client.example', '2026-07-01'), client: true }] })))); ok(`${W} a client's contact → labelled`, await p.wait(`${txt('request-client')}==='איש קשר של לקוח שלך, לא בטוח שמטפל בחשבוניות'`, 5000)); await close()
  // personal area only / contact form only
  await open('area', ans(FIX.area)); ok(`${W} personal area only → said + link, no "לא מצאתי", input stays`, await p.wait(`${txt('request-personal-area')}.includes('לספק הזה יש אזור אישי') && ${tid('request-personal-area-link')}.href==='https://area.example/login' && !${tid('request-none')} && ${tid('request-to')}.value===''`, 5000)); await p.shot(`area-${W}`); await close()
  await open('form', ans(FIX.form)); ok(`${W} contact form only → link`, await p.wait(`${tid('request-contact-page-link')}?.href==='https://form.example/contact' && !${tid('request-none')}`, 5000)); await close()
  // nothing
  await open('none', ans(FIX.none)); ok(`${W} nothing: only what was checked, never "ברשת"`, await p.wait(`${txt('request-none')}==='חיפשתי במייל ובאתר של הספק ולא מצאתי כתובת' && ${tid('request-to')}.value===''`, 5000), await p.text('[data-testid=request-none]')); ok(`${W} … "חפש שוב" is there too; draft disabled`, await p.ev(`!!${tid('request-refresh')} && ${tid('request-draft')}.disabled`)); await p.shot(`none-${W}`); await close()
  // the web stage, when it runs
  await open('none', ans(C('none', { checked: { mail: true, next: 'web' } })), ans(C('none', { checked: { mail: true, web: true, next: null } }), 1200)); ok(`${W} web stage (when it runs): "מחפש ברשת…" then "במייל וברשת"`, await p.wait(`${txt('request-loading')}.trim()==='מחפש ברשת…'`, 3000) && await p.wait(`${txt('request-none')}==='חיפשתי במייל וברשת ולא מצאתי כתובת'`, 4000), await p.text('[data-testid=request-none]')); await close()
  // errors
  await open('err', { json: { message: 'x' }, status: 500, delay: 200 }); ok(`${W} error → Hebrew + "נסה שוב", copy text kept`, await p.wait(`/[א-ת]/.test(${txt('request-load-error')}) && ${txt('request-load-error')}.includes('נסה שוב') && !!${tid('recon-request-text')}`, 5000)); await p.shot(`error-${W}`)
  await p.q(FN, ans(FIX.one)); await p.clickText('נסה שוב', tid('recon-request-dialog')); ok(`${W} … "נסה שוב" recovers`, await p.wait(`${tid('request-to')}?.value==='billing@one.example' && !${tid('request-load-error')}`, 4000)); await close()
  await open('err', ans(C('err', { checked: { mail: false, next: null } }), 200, { mail_error: 'החיבור לאאוטלוק פג' })); ok(`${W} mailbox down → said, not claimed as searched`, await p.wait(`${txt('request-mail-error')}.includes('החיבור לאאוטלוק פג') && ${txt('request-none')}==='לא מצאתי כתובת — הוסף ידנית'`, 5000), await p.text('[data-testid=recon-request-dialog]')); await close()
  await open('portal', ans(FIX.portal)); ok(`${W} portal supplier unchanged`, await p.wait(`!!${tid('request-portal')} && !${tid('request-to')}`, 5000)); await close()
  // batch: resumed until nothing is left
  const all = { ...FIX, tami }, keys = Object.keys(all)
  await p.clearReqs(); await p.ev(`window.__r87.queue={};1`)
  await p.q(FN, { json: { ok: true, contacts: keys.slice(0, 5).map((k) => all[k]), partial: true, remaining: ['x'], web_used: 3 }, delay: 700 }, { json: { ok: true, contacts: keys.slice(5).map((k) => all[k]), partial: false, remaining: [], web_used: 0 }, delay: 1500 })
  await p.clickTid('recon-batch-request')
  ok(`${W} batch: progress text`, await p.wait(`/\\(5 מתוך 8\\)/.test(${txt('batch-loading')})`, 5000), await p.text('[data-testid=batch-loading]'))
  ok(`${W} batch: every supplier, two calls, the web budget counts down`, await p.wait(`document.querySelectorAll('[data-testid=batch-row]').length===8`, 6000) && (await p.reqs(FN)).map((r) => r.body.web_budget).join() === '10,7', JSON.stringify((await p.reqs(FN)).map((r) => r.body)))
  const br = (k) => `[...document.querySelectorAll('[data-testid=batch-row]')].find(r=>r.innerText.includes(${JSON.stringify({ tami: 'תמי 4', none: 'ללא כתובת', area: 'אזור אישי', auto: 'אוטומטי' }[k])}))`
  ok(`${W} batch: texts, notes, links`, await p.ev(`${br('tami')}.innerText.includes('כדאי לוודא שהיא עדיין פעילה') && ${br('tami')}.querySelectorAll('[data-testid=batch-candidate]').length===2 && ${br('none')}.innerText.includes('חיפשתי במייל ובאתר של הספק ולא מצאתי כתובת') && !!${br('area')}.querySelector('[data-testid=request-personal-area-link]') && ${br('auto')}.innerText.includes('שולח אוטומטי')`)); await p.shot(`batch-${W}`)
  await p.ev(`${br('tami')}.querySelector('[data-testid=batch-candidate]').click();1`); await sleep(200)
  ok(`${W} batch: switching a candidate`, await p.ev(`${br('tami')}.querySelector('[data-testid=batch-to]').value==='operation@mail-tami4.example'`))
  ok(`${W} batch: fits`, await p.ev(`(()=>{const d=${tid('recon-batch-dialog')};const r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&d.scrollWidth<=d.clientWidth+1})()`) === true && await p.hscroll())
  ok(`${W}: no draft was requested anywhere`, !(await p.reqs(FN)).some((r) => /draft/.test(r.body.action)))
  p.close()
}
await Promise.all([width(1440), width(1024)])
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
