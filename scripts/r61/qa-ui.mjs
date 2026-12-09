// Repair 61 — browser QA on the LIVE app with throwaway [TEST-R56] users/data. Every Paperless / Microsoft call is scripted
// inside the page (cdp.mjs guard) — no real Paperless call and no e-mail can leave. Where a scripted link "succeeds", the
// test writes the linked receipt to the TEST row itself (service role) to stand in for the server write, so the host's
// refetch shows the new state. "פתח בפייפרלס" links are checked by href only, never followed.
import { launch, sleep } from './cdp.mjs'
import { svc, state, TAG } from '../r56/lib.mjs'

let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + String(extra).slice(0, 300)}`) }
const s = state()
const adminId = s.users.admin.id
const getEv = async (id) => (await svc.from('billing_events').select('*').eq('id', id).single()).data
const DOC = (id) => `https://www.paperless.tax/admin/document;sDocumentID=${id}`
const TITLE = 'חשבונית מס/קבלה — מסמך המשך בפייפרלס'
const LINK = 'קשר חשבונית מס/קבלה'
const MSG_NONE = 'לא נמצאה חשבונית מס/קבלה חדשה בפייפרלס ללקוח הזה — ודא שהפקת מסמך המשך ונסה שוב בעוד כמה דקות'
const MSG_BUSY = 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות'
const ROW = (label) => `[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${JSON.stringify(`${TAG} ${label} אירוע 2`)}))`
const rowHas = (label, tid) => `!!(${ROW(label)}?.querySelector('[data-testid="${tid}"]'))`
const rowClick = (label, tid) => `(()=>{const b=${ROW(label)}?.querySelector('[data-testid="${tid}"]');if(!b)return false;b.click();return true})()`
const PD = (label) => `[...(${ROW(label)}?.querySelectorAll('input[type=date]') ?? [])].at(-1)`
const setDate = (p, elExpr, v) => p.ev(`(()=>{const el=${elExpr};if(!el)return 'no-input';if(el.disabled)return 'disabled';el.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(v)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.blur();el.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));return 'ok'})()`)
const T = (id) => `document.querySelector('[data-testid=${id}]')`
const cand = (number, total, o = {}) => ({ token: 'tok-' + number, number, document_id: 'qaR' + number, date: '2026-12-09', amount_agorot: Math.round(total / 1.18), vat_agorot: total - Math.round(total / 1.18), total_agorot: total, tax_confirm: null, exact: total === 70800, from_bill: false, has_pdf: true, ...o })
const searchOk = (candidates, o = {}) => ({ delay: 700, json: { ok: true, candidates, preselect: null, total_agorot: 70800, bill_closed: null, bill_document_id: null, message: candidates.length ? null : MSG_NONE, ...o } })
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 37, 37, 69, 79, 70])
/** Stand-in for the server write of a scripted link_confirm (TEST row only). */
async function linkRow(id, num, closed) {
  const path = `receipts/${s.fakeClientId}/${num}.pdf`
  await svc.storage.from('paperless-invoices').upload(path, PDF, { contentType: 'application/pdf', upsert: true })
  const ev = await getEv(id)
  const { error } = await svc.from('billing_events').update({
    receipt_number: num, status: 'paid', payment_date: ev.payment_date ?? '2026-12-09', paperless_receipt_status: 'issued',
    paperless_receipt_pdf_path: path, paperless_receipt_date: '2026-12-09', paperless_receipt_document_id: 'qaR' + num,
    paperless_receipt_payments: null, paperless_bill_closed_manually_at: closed ? new Date().toISOString() : null,
  }).eq('id', id)
  if (error) throw new Error(error.message)
  return { ok: true, receipt_number: num, receipt_date: '2026-12-09', payment_date: ev.payment_date ?? '2026-12-09', document_id: 'qaR' + num, pdf_path: path, pdf_message: null, bill_document_id: ev.paperless_document_id, bill_closed: closed, amount_mismatch: false, tax_confirm: null, allocation_missing: false }
}
async function br(p) {
  await p.nav(`https://app.banani-hr.com/billing-reports?client=${s.fakeClientId}`, 4500)
  await p.closePopups()
  await p.wait(`document.querySelectorAll('tbody tr').length>0`, 10000)
  await sleep(800)
}
const ALLOWED = new Set(['link_search', 'link_confirm', 'fetch_pdf', 'refresh_allocation', 'release'])
let allReceiptReqs = []
await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
await svc.from('ms_mail_connections').insert({ profile_id: adminId, ms_upn: 'oren@banani-hr.com', refresh_token_enc: 'QA-PLACEHOLDER', last_error: null })

console.log('═══ ADMIN @1440 — דוחות חיוב ═══')
{
  const p = await launch('admin', 1440)
  await br(p)
  await p.shot('r61-br-1440')
  check('no horizontal page scroll @1440', await p.hscroll())
  check('all 13 columns fit the card @1440 (link icon included)', await p.ev(`(()=>{const t=document.querySelector('table');return t.scrollWidth<=t.parentElement.clientWidth})()`))
  const heads = await p.ev(`[...document.querySelectorAll('thead th')].map(t=>t.innerText.replace(/[↕↓↑]/g,'').replace(/\\s+/g,' ').trim()).join('|')`)
  check('13 headers, canonical order unchanged', heads === '|לקוח|שירות|תיאור|סכום|סטטוס|תאריך חיוב מתוכנן|מספר חשבון עסקה|תאריך הפקה|נשלח ללקוח|תאריך תשלום צפוי|מספר חשבונית מס קבלה|תאריך תשלום', heads)
  check('ROWA: row action aria-label "קשר חשבונית מס/קבלה"', await p.ev(`${ROW('ROWA')}?.querySelector('[data-testid=receipt-issue-btn]')?.getAttribute('aria-label')`) === LINK)
  check('  tooltip names the continuation', (await p.ev(`${ROW('ROWA')}?.querySelector('[data-testid=receipt-issue-btn]')?.closest('[title]')?.title`) ?? '').includes('מסמך המשך'))
  check('no "הפק" receipt wording left in the page', !(await p.ev(`document.body.innerText.includes('הפק חשבונית מס/קבלה')`)))
  check('UNK (legacy unknown): "בדוק" shown, no link button', await p.ev(rowHas('UNK', 'receipt-reconcile-btn')) && !(await p.ev(rowHas('UNK', 'receipt-issue-btn'))))
  check('NOINV: no receipt action, payment date disabled', !(await p.ev(rowHas('NOINV', 'receipt-issue-btn'))) && await p.ev(`${PD('NOINV')}?.disabled===true`))
  check('bill actions intact (הורד דוח on rows)', await p.ev(rowHas('PAYD', 'row-report-download-btn')))

  console.log('— payment date → dialog (no Paperless call on open) —')
  await p.clearReqs()
  const r = await setDate(p, PD('PAYD'), '2026-12-08')
  check('payment date entered on PAYD', r === 'ok', r)
  check('dialog opens after the date is saved', await p.wait(`!!${T('receipt-dialog')}`, 10000))
  check('DB: payment date saved, still billed', await (async () => { const e = await getEv(s.qa.PAYD.id); return e.payment_date === '2026-12-08' && e.status === 'billed' })())
  const dlg = await p.text('[data-testid=receipt-dialog]')
  check(`title "${TITLE}"`, dlg.includes(TITLE), dlg.slice(0, 200))
  check('summary: card, bill 61101, item line, total incl. VAT ₪708, payment date 08/12/2026', await p.ev(`!!${T('receipt-card')}`) && (await p.text('[data-testid=receipt-bill-number]')).includes('61101') && !!(await p.text('[data-testid=receipt-item-line]')) && (await p.text('[data-testid=receipt-total]')).includes('708') && (await p.text('[data-testid=receipt-payment-date]')).includes('08/12/2026'))
  const steps = await p.ev(`[1,2,3,4].map(i=>document.querySelector('[data-testid=receipt-step-'+i+']')?.innerText??'')`)
  check('four steps, bill number in step 1, "מסמך המשך" in step 2, back-here in step 4', steps.length === 4 && steps[0].includes('61101') && steps[1].includes('מסמך המשך') && steps[3].includes(LINK), JSON.stringify(steps))
  check('"פתח בפייפרלס" → the BILL document page, new tab (not followed)', await p.ev(`${T('receipt-open-paperless')}?.href`) === DOC('qaB61101') && await p.ev(`${T('receipt-open-paperless')}?.target`) === '_blank', await p.ev(`${T('receipt-open-paperless')}?.href`))
  check(`"${LINK}" button`, (await p.text('[data-testid=receipt-link-search]')) === LINK)
  check('no Paperless request on open', (await p.reqs('paperless-receipt')).length === 0)
  check('dialog RTL', await p.ev(`${T('receipt-dialog')}.getAttribute('dir')==='rtl'`))
  check('dialog fits (no inner horizontal overflow)', await p.ev(`(()=>{const d=${T('receipt-dialog')};return d.scrollWidth<=d.clientWidth+1})()`))
  await p.shot('r61-dialog-open')

  console.log('— empty / error / loading —')
  await p.q('paperless-receipt', searchOk([]))
  await p.clickTid('receipt-link-search')
  check('loading: "מחפש בפייפרלס…" + button disabled + close locked', await p.wait(`!!${T('receipt-searching')}`, 2000) && await p.ev(`${T('receipt-link-search')}?.disabled===true && ${T('receipt-close')}?.disabled===true`))
  await p.shot('r61-searching')
  check('none → the exact "לא נמצאה…" message', await p.wait(`${T('receipt-no-match')}?.innerText===${JSON.stringify(MSG_NONE)}`, 5000), await p.text('[data-testid=receipt-no-match]'))
  check('  no "זה המסמך" button, "חפש שוב" shown', !(await p.ev(`!!${T('receipt-link-confirm')}`)) && await p.ev(`!!${T('receipt-link-research')}`))
  await p.shot('r61-none')
  await p.q('paperless-receipt', { delay: 300, json: { ok: false, code: 'paperless_error', error: MSG_BUSY, iCode: 5 } })
  await p.clickTid('receipt-link-research')
  check('iCode 5 → busy message, link button back', await p.wait(`${T('receipt-error')}?.innerText===${JSON.stringify(MSG_BUSY)}`, 5000) && await p.ev(`!!${T('receipt-link-search')}`))
  await p.shot('r61-busy')

  console.log('— candidates → "זה המסמך" → success → send —')
  await p.q('paperless-receipt', searchOk([cand('39601', 70800, { from_bill: true }), cand('39602', 59000)], { preselect: '39601', bill_closed: true, bill_document_id: 'qaB61101' }))
  await p.clickTid('receipt-link-search')
  check('exact list has 39601 (preselected), "נוצרה מחשבון העסקה" badge', await p.wait(`!!${T('receipt-candidates-exact')}`, 5000) && (await p.text('[data-testid=receipt-candidates-exact]')).includes('39601') && await p.ev(`document.querySelector('[data-testid=receipt-candidates-exact] input[type=radio]').checked`) && await p.ev(`!!document.querySelector('[data-testid=receipt-candidates-exact] [data-testid=receipt-candidate-from-bill]')`))
  check('"סכום שונה" list has 39602, not selected', (await p.text('[data-testid=receipt-candidates-other]')).includes('סכום שונה') && (await p.text('[data-testid=receipt-candidates-other]')).includes('39602') && !(await p.ev(`document.querySelector('[data-testid=receipt-candidates-other] input[type=radio]').checked`)))
  check('bill state "סגור בפייפרלס"', (await p.text('[data-testid=receipt-bill-state]')).includes('סגור בפייפרלס'))
  check('"זה המסמך" enabled', await p.ev(`${T('receipt-link-confirm')}?.disabled===false`) && (await p.text('[data-testid=receipt-link-confirm]')) === 'זה המסמך')
  await p.shot('r61-candidates')
  await p.q('paperless-receipt', { delay: 600, json: await linkRow(s.qa.PAYD.id, '39601', true) })
  await p.clickTid('receipt-link-confirm')
  check('success: "חשבונית מס/קבלה 39601 קושרה לשורה"', await p.wait(`!!${T('receipt-success')}`, 8000) && (await p.text('[data-testid=receipt-success]')).includes('חשבונית מס/קבלה 39601 קושרה לשורה'))
  check('  bill closed → green line, no amber close notice', await p.ev(`!!${T('receipt-bill-closed-ok')} && !${T('receipt-close-bill')}`))
  check('  download + "שלח ללקוח" + allocation line (₪600 → לא נדרש)', await p.ev(`!!${T('receipt-download')} && !!${T('receipt-send-to-client')} && !!${T('receipt-allocation-line-not-required')}`))
  await p.shot('r61-success')
  const rr = await p.reqs('paperless-receipt')
  allReceiptReqs.push(...rr)
  check('requests: link_search ×3 (event id only) then link_confirm with the preselected token', rr.map((x) => x.body.action).join(',') === 'link_search,link_search,link_search,link_confirm' && rr.slice(0, 3).every((x) => Object.keys(x.body).sort().join() === 'action,event_id' && x.body.event_id === s.qa.PAYD.id) && rr[3].body.token === 'tok-39601', JSON.stringify(rr.map((x) => x.body)))
  await p.q('send-billing-email', { delay: 400, json: { ok: true, sent: true, marked: false, to: ['test-r56-client@example.com'] } })
  await p.clickTid('receipt-send-to-client')
  check('send dialog loads (unchanged flow)', await p.wait(`!!${T('receipt-send-body')}`, 8000))
  check('subject "BANANI HR | חשבונית מס/קבלה 39601"', (await p.text('[data-testid=receipt-send-subject]')) === 'BANANI HR | חשבונית מס/קבלה 39601')
  check('body thank-you text unchanged', (await p.ev(`${T('receipt-send-body')}.value`)).includes('תודה, התשלום התקבל. מצורפת חשבונית מס/קבלה 39601.'))
  await p.clickTid('receipt-send-submit')
  check('send (scripted) → "נשלח"', await p.wait(`!!${T('receipt-send-done')}`, 6000))
  const sreq = (await p.reqs('send-billing-email'))[0]
  check("send request kind 'receipt' for PAYD", sreq?.body.kind === 'receipt' && sreq.body.event_id === s.qa.PAYD.id, JSON.stringify(sreq?.body).slice(0, 200))
  await p.clickTid('receipt-send-close'); await sleep(400)
  await p.ev(`[...document.querySelectorAll('[data-testid=receipt-close]')].at(-1)?.click()`); await sleep(800)
  await br(p)
  check('row after refetch: receipt 39601 in the cell, "קשר" gone, "בטל קישור" present', await p.wait(`${ROW('PAYD')}?.querySelector('[data-testid=row-receipt-number]')?.value==='39601'`, 8000) && !(await p.ev(rowHas('PAYD', 'receipt-issue-btn'))) && await p.ev(`${ROW('PAYD')}?.querySelector('[data-testid=receipt-release-btn]')?.getAttribute('aria-label')==='בטל קישור חשבונית מס/קבלה'`))
  check('locked receipt title says "בטל קישור"', (await p.ev(`${ROW('PAYD')}?.querySelector('[data-testid=row-receipt-number]')?.title`) ?? '').includes('בטל קישור'))

  console.log('— row action, bill still open → amber notice + "סגרתי בפייפרלס" (real RPC, TEST row) —')
  await p.clearReqs()
  await p.ev(rowClick('ROWA', 'receipt-issue-btn'))
  check('row action opens the same dialog', await p.wait(`!!${T('receipt-link-search')}`, 6000) && (await p.text('[data-testid=receipt-dialog]')).includes(TITLE))
  await p.q('paperless-receipt', searchOk([cand('39611', 70800)], { preselect: '39611', bill_closed: false, bill_document_id: 'qaB61102' }))
  await p.clickTid('receipt-link-search')
  await p.wait(`${T('receipt-link-confirm')}?.disabled===false`, 5000)
  check('bill state "עדיין פתוח"', (await p.text('[data-testid=receipt-bill-state]')).includes('עדיין פתוח'))
  await p.q('paperless-receipt', { delay: 300, json: await linkRow(s.qa.ROWA.id, '39611', false) })
  await p.clickTid('receipt-link-confirm')
  check('success with the amber notice + link to the BILL page', await p.wait(`!!${T('receipt-close-bill')}`, 8000) && await p.ev(`${T('receipt-bill-link')}?.href`) === DOC('qaB61102'))
  await p.shot('r61-success-open-bill')
  await p.clickTid('receipt-bill-closed')
  check('"סגרתי בפייפרלס" → DB marker set (real RPC on the TEST row)', await (async () => { for (let i = 0; i < 20; i++) { if ((await getEv(s.qa.ROWA.id)).paperless_bill_closed_manually_at) return true; await sleep(400) } return false })())
  allReceiptReqs.push(...(await p.reqs('paperless-receipt')))
  await p.ev(`[...document.querySelectorAll('[data-testid=receipt-close]')].at(-1)?.click()`); await sleep(600)

  console.log('— no Paperless id on the bill → documents list + hint; legacy "בדוק" —')
  await br(p)
  await p.ev(rowClick('NODOC', 'receipt-issue-btn'))
  check('NODOC: link to the documents list + hint with the bill number', await p.wait(`!!${T('receipt-open-paperless-hint')}`, 6000) && (await p.text('[data-testid=receipt-open-paperless-hint]')).includes('61103') && (await p.ev(`${T('receipt-open-paperless')}?.href`)).startsWith('https://www.paperless.tax/'))
  await p.clickTid('receipt-close'); await sleep(500)
  await p.ev(rowClick('UNK', 'receipt-reconcile-btn'))
  check('UNK "בדוק" → the same link dialog', await p.wait(`!!${T('receipt-link-search')}`, 6000) && (await p.text('[data-testid=receipt-dialog]')).includes(TITLE))
  await p.clickTid('receipt-close'); await sleep(500)
  allReceiptReqs.push(...(await p.reqs('paperless-receipt')))
  await p.close()
}

console.log('═══ ADMIN @1024 — deal-dialog entry point ═══')
{
  const p = await launch('admin', 1024)
  await br(p)
  check('no horizontal PAGE scroll @1024', await p.hscroll())
  await p.shot('r61-br-1024')
  await p.ev(`(()=>{const b=${ROW('DLG')}?.querySelector('[data-testid=open-deal-link]');b?.click();return !!b})()`)
  check('deal dialog open', await p.wait(`[...document.querySelectorAll('[role=dialog]')].some(d=>d.innerText.includes('חשבונית מס קבלה'))`, 8000))
  await sleep(1000)
  check('deal dialog: "קשר חשבונית מס/קבלה" label', await p.wait(`[...document.querySelectorAll('[data-testid=receipt-issue-btn]')].some(b=>b.innerText.includes(${JSON.stringify(LINK)}))`, 6000))
  const DLG_PD = `(()=>{const h=[...document.querySelectorAll('h4')].filter(x=>x.innerText.includes('חשבונית מס קבלה'));for(const x of h){const c=x.parentElement;const i=[...c.querySelectorAll('input[type=date]')].at(-1);if(i&&!i.disabled&&!i.value)return i}return null})()`
  await p.clearReqs()
  const r = await setDate(p, DLG_PD, '2026-12-06')
  check('payment date entered in the deal dialog', r === 'ok', r)
  check('link dialog opens from the deal dialog', await p.wait(`!!${T('receipt-steps')}`, 10000))
  check('DB: DLG payment date saved', (await getEv(s.qa.DLG.id)).payment_date === '2026-12-06')
  check('dialog RTL + fits @1024', await p.ev(`(()=>{const d=${T('receipt-dialog')};return d.getAttribute('dir')==='rtl'&&d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().width<=1024})()`))
  await p.shot('r61-dealdialog-1024')
  check('no Paperless request on open', (await p.reqs('paperless-receipt')).length === 0)
  await p.clickTid('receipt-close'); await sleep(500)
  check('deal dialog: bill actions still present', (await p.count('[data-testid=paperless-actions]')) > 0)
  await p.close()
}

console.log('═══ מנהלה @1440 ═══')
{
  const p = await launch('administration', 1440)
  await br(p)
  check('no receipt link / send / release buttons for מנהלה', (await p.count('[data-testid=receipt-issue-btn]')) === 0 && (await p.count('[data-testid=receipt-send-btn]')) === 0 && (await p.count('[data-testid=receipt-release-btn]')) === 0)
  check('passive "ממתין להפקת חשבונית מס/קבלה" on an awaiting row', await p.ev(`${ROW('NODOC')}?.querySelector('[data-testid=receipt-awaiting-label]')?.innerText==='ממתין להפקת חשבונית מס/קבלה'`))
  const r = await setDate(p, PD('ADM'), '2026-12-05')
  check('מנהלה enters a payment date', r === 'ok', r)
  await sleep(2500)
  check('  saved, and no dialog opens', (await getEv(s.qa.ADM.id)).payment_date === '2026-12-05' && !(await p.ev(`!!${T('receipt-dialog')}`)))
  check('  no paperless-receipt request', (await p.reqs('paperless-receipt')).length === 0)
  await p.shot('r61-administration')
  await p.close()
}

check('every paperless-receipt request of the run is a link/pdf/release action (never issue/preview/reconcile)', allReceiptReqs.length > 0 && allReceiptReqs.every((x) => ALLOWED.has(x.body.action)), JSON.stringify(allReceiptReqs.map((x) => x.body.action)))
await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
console.log(`\n${n - fails}/${n} passed${fails ? ` — ${fails} FAILED` : ''}`)
process.exit(fails ? 1 : 0)
