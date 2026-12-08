// Repair 60 — browser QA on the LIVE app (app.banani-hr.com) with throwaway [TEST-R60] users/data. Every Paperless and
// Microsoft call is scripted inside the page (cdp.mjs guard) — no real Paperless call and no e-mail can leave from here.
// Where a scripted refresh "succeeds", the test writes the value to the TEST row itself (service role) to stand in for the
// server write, so the host's refetch shows the gate disappearing. "פתח בפייפרלס" links are checked by href only, never followed.
import { launch, sleep } from './cdp.mjs'
import { svc, state, TAG } from './lib.mjs'
import { TAX_BILL, TAX_RCPT, TAX9 } from './qa-seed-consts.mjs'

let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + String(extra).slice(0, 300)}`) }
const s = state()
const adminId = s.users.admin.id
const DOC = (id) => `https://www.paperless.tax/admin/document;sDocumentID=${id}`
const MSG_NO = "לא התקבל מספר הקצאה. יש לבקש אותו בפייפרלס: פתח את המסמך ← תפריט הפעולות ← 'שיוך מספר הקצאה' ← 'לקבל מרשות המיסים', ואז ללחוץ כאן 'רענן מספר הקצאה'."
const MSG_STILL = 'פייפרלס עדיין לא החזיר מספר הקצאה — נסה שוב בעוד כמה דקות'
const MSG_BUSY = 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות'
const HINT = 'מעל ₪5,000 לפני מע"מ — אחרי ההפקה יש לבקש מספר הקצאה בפייפרלס'
const IMG = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="#fff"/><text x="300" y="80" font-size="28" text-anchor="middle">טיוטה</text></svg>').toString('base64')
const ROW = (label) => `[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${JSON.stringify(`${TAG} ${label} אירוע 2`)}))`
const rowQ = (label, sel) => `${ROW(label)}?.querySelector(${JSON.stringify(sel)})`
const rowClick = (label, tid) => `(()=>{const b=${rowQ(label, `[data-testid="${tid}"]`)};if(!b)return false;b.click();return true})()`
const ok = (json, delay = 300) => ({ delay, json: { ok: true, ...json } })
const refreshOk = (tax) => ok({ tax_confirm: tax, allocation_missing: false, pdf_path: 'x.pdf', pdf_replaced: true, pdf_message: null })
const refreshEmpty = ok({ tax_confirm: null, allocation_missing: true, pdf_path: 'x.pdf', pdf_replaced: false, message: MSG_STILL })
const refreshBusy = { delay: 300, json: { ok: false, code: 'paperless_error', error: MSG_BUSY, iCode: 5 } }
const setTax = (id, col, v) => svc.from('billing_events').update({ [col]: v }).eq('id', id)
async function br(p) {
  await p.nav(`https://app.banani-hr.com/billing-reports?client=${s.fakeClientId}`, 4500)
  await p.closePopups()
  await p.wait(`document.querySelectorAll('tbody tr').length>0`, 10000)
  await sleep(800)
}
await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
await svc.from('ms_mail_connections').insert({ profile_id: adminId, ms_upn: 'oren@banani-hr.com', refresh_token_enc: 'QA-PLACEHOLDER', last_error: null })

console.log('═══ ADMIN @1440 — דוחות חיוב ═══')
{
  const p = await launch('admin', 1440)
  await br(p)
  await p.shot('r60-br-1440')
  check('no horizontal page scroll @1440', await p.hscroll())
  check('all 13 columns fit the card @1440 (no inner scroll)', await p.ev(`(()=>{const t=document.querySelector('table');return t.scrollWidth<=t.parentElement.clientWidth})()`))
  const heads = await p.ev(`[...document.querySelectorAll('thead th')].map(t=>t.innerText.replace(/[↕↓↑]/g,'').replace(/\\s+/g,' ').trim()).join('|')`)
  check('13 headers, canonical order unchanged', heads === '|לקוח|שירות|תיאור|סכום|סטטוס|תאריך חיוב מתוכנן|מספר חשבון עסקה|תאריך הפקה|נשלח ללקוח|תאריך תשלום צפוי|מספר חשבונית מס קבלה|תאריך תשלום', heads)
  check('BMISS (₪10,080, console bill, none): row action shown', (await p.ev(`!!${rowQ('BMISS', '[data-testid=row-bill-allocation-refresh]')}`)) === true)
  check('  button label/aria "רענן מספר הקצאה"', await p.ev(`${rowQ('BMISS', '[data-testid=row-bill-allocation-refresh]')}?.getAttribute('aria-label')`) === 'רענן מספר הקצאה')
  check('  "פתח בפייפרלס" href = document page of the stored id, new tab', await p.ev(`${rowQ('BMISS', '[data-testid=row-bill-allocation-open]')}?.href`) === DOC('qa58102') && await p.ev(`${rowQ('BMISS', '[data-testid=row-bill-allocation-open]')}?.target`) === '_blank', await p.ev(`${rowQ('BMISS', '[data-testid=row-bill-allocation-open]')}?.href`))
  check('  invoice-number tooltip = the R2 warning text', await p.ev(`${rowQ('BMISS', '[data-testid=row-invoice-number]')}?.title`) === MSG_NO, await p.ev(`${rowQ('BMISS', '[data-testid=row-invoice-number]')}?.title`))
  check('BOK (value) / BLOW (₪3,000): no row action', (await p.ev(`!${rowQ('BOK', '[data-testid=row-bill-allocation]')} && !${rowQ('BLOW', '[data-testid=row-bill-allocation]')}`)) === true)
  check('BOK tooltip still "מספר הקצאה: …"', await p.ev(`${rowQ('BOK', '[data-testid=row-invoice-number]')}?.title`) === `מספר הקצאה: ${TAX_BILL}`)
  check('RMISS receipt: row action + link to the receipt document', await p.ev(`${rowQ('RMISS', '[data-testid=row-receipt-allocation-open]')}?.href`) === DOC('qa39202') && (await p.ev(`!!${rowQ('RMISS', '[data-testid=row-receipt-allocation-refresh]')}`)) === true)
  check('RCOK receipt with value: no receipt row action', (await p.ev(`!${rowQ('RCOK', '[data-testid=row-receipt-allocation]')}`)) === true)
  check('existing row actions intact (PDF / send / release / הורד דוח)', await p.ev(`!!${rowQ('BMISS', '[data-testid=paperless-pdf-btn]')} && !!${rowQ('BMISS', '[data-testid=paperless-send-btn]')} && !!${rowQ('BMISS', '[data-testid=paperless-release-btn]')} && !!${rowQ('BMISS', '[data-testid=row-report-download-btn]')}`))
  check('column widths unchanged (number input 4.5rem)', await p.ev(`${rowQ('BMISS', '[data-testid=row-invoice-number]')}?.getBoundingClientRect().width`) === 72)
  await p.shot('r60-row-action')

  console.log('— row refresh states —')
  await p.clearReqs()
  await p.q('paperless-invoice', refreshBusy)
  await p.ev(rowClick('BMISS', 'row-bill-allocation-refresh'))
  check('iCode 5 → busy message in the row', await p.wait(`${rowQ('BMISS', '[data-testid=row-bill-allocation-msg]')}?.innerText===${JSON.stringify(MSG_BUSY)}`, 6000))
  check('  action still shown (nothing changed)', (await p.ev(`!!${rowQ('BMISS', '[data-testid=row-bill-allocation-refresh]')}`)) === true)
  await p.q('paperless-invoice', refreshEmpty)
  await p.ev(rowClick('BMISS', 'row-bill-allocation-refresh'))
  check('still empty → "פייפרלס עדיין לא החזיר…"', await p.wait(`${rowQ('BMISS', '[data-testid=row-bill-allocation-msg]')}?.innerText===${JSON.stringify(MSG_STILL)}`, 6000))
  check('  table still fits its card with the message (13 columns, no inner scroll)', await p.ev(`(()=>{const t=document.querySelector('table');return t.scrollWidth<=t.parentElement.clientWidth})()`))
  await p.shot('r60-row-still-empty')
  await setTax(s.qa.BMISS.id, 'paperless_tax_confirm', TAX9) // stands in for the server write of the scripted success
  await p.q('paperless-invoice', refreshOk(TAX9))
  await p.ev(rowClick('BMISS', 'row-bill-allocation-refresh'))
  check('success → "מספר הקצאה 343417733 נשמר"', await p.wait(`${rowQ('BMISS', '[data-testid=row-bill-allocation-msg]')}?.innerText===${JSON.stringify(`מספר הקצאה ${TAX9} נשמר`)}`, 8000))
  check('  after refetch: action gone, tooltip "מספר הקצאה: 343417733"', await p.wait(`!${rowQ('BMISS', '[data-testid=row-bill-allocation-refresh]')} && ${rowQ('BMISS', '[data-testid=row-invoice-number]')}?.title===${JSON.stringify(`מספר הקצאה: ${TAX9}`)}`, 8000))
  await p.shot('r60-row-saved')
  const rr = await p.reqs('paperless-invoice')
  check('  3 scripted refresh_allocation requests, nothing else', rr.length === 3 && rr.every((x) => x.body.action === 'refresh_allocation' && x.body.event_id === s.qa.BMISS.id), JSON.stringify(rr))
  await setTax(s.qa.BMISS.id, 'paperless_tax_confirm', null)
  await br(p)

  console.log('— send dialog from the row: warning + controls + gate —')
  await p.ev(rowClick('BMISS', 'paperless-send-btn'))
  check('send dialog open', await p.wait(`!!document.querySelector('[data-testid=send-dialog]') && !document.querySelector('[data-testid=send-loading]')`, 10000))
  check('new warning text', (await p.text('[data-testid=send-allocation-missing]') ?? '').includes(MSG_NO))
  check('"פתח בפייפרלס" + "רענן מספר הקצאה" in the warning', await p.ev(`document.querySelector('[data-testid=send-allocation-controls-open]')?.href`) === DOC('qa58102') && (await p.text('[data-testid=send-allocation-controls-refresh]')) === 'רענן מספר הקצאה')
  check('"שלח" disabled (gate kept)', await p.ev(`document.querySelector('[data-testid=send-submit]').disabled`) === true)
  await p.shot('r60-send-gate')
  await setTax(s.qa.BMISS.id, 'paperless_tax_confirm', TAX9)
  await p.q('paperless-invoice', refreshOk(TAX9))
  await p.clickTid('send-allocation-controls-refresh')
  check('refresh success → warning + gate gone, "שלח" enabled WITHOUT the confirm', await p.wait(`!document.querySelector('[data-testid=send-allocation-missing]') && document.querySelector('[data-testid=send-submit]')?.disabled===false`, 8000))
  check('  "מספר הקצאה 343417733 נשמר" shown', (await p.text('[data-testid=send-allocation-saved]')) === `מספר הקצאה ${TAX9} נשמר`)
  check('send dialog RTL', await p.ev(`document.querySelector('[data-testid=send-dialog]').getAttribute('dir')==='rtl'`))
  await p.shot('r60-send-saved')
  await p.clickTid('send-close'); await sleep(500)
  await setTax(s.qa.BMISS.id, 'paperless_tax_confirm', null)
  check('no send request left the page', (await p.reqs('send-billing-email')).length === 0)

  console.log('— issue a bill (₪6,000): hint, success warning + link + refresh —')
  await br(p)
  await p.clearReqs()
  await p.q('paperless-invoice', ok({ preview_url: IMG, expected_number: '10199', item_line: 'x', amount_agorot: 600000, vat_agorot: 108000 }),
    ok({ invoice_number: '10199', invoice_date: '2026-12-09', document_id: 'qaNEWDOC', pdf_path: `${s.fakeClientId}/58101.pdf`, pdf_message: null, tax_confirm: null, allocation_missing: true }))
  await p.ev(rowClick('NEW', 'paperless-issue-btn'))
  check('issue dialog: preview loads as before', await p.wait(`!!document.querySelector('[data-testid=paperless-preview-img]')`, 8000))
  check('quiet threshold line', (await p.text('[data-testid=paperless-allocation-hint]')) === HINT)
  check('"המסמך יופק בפייפרלס ולא יישלח ללקוח" still there', (await p.text('[data-testid=paperless-summary]')).includes('המסמך יופק בפייפרלס ולא יישלח ללקוח'))
  await p.shot('r60-issue-hint')
  await p.clickTid('paperless-confirm-issue')
  check('success step', await p.wait(`!!document.querySelector('[data-testid=paperless-success]')`, 8000))
  check('existing success content unchanged (הופק + הורד + דוח חיוב + שלח ללקוח)', (await p.text('[data-testid=paperless-success]')).includes('חשבון עסקה 10199 הופק בפייפרלס') && (await p.count('[data-testid=paperless-download]')) === 1 && (await p.count('[data-testid=paperless-report-btn]')) === 1 && (await p.count('[data-testid=paperless-send-to-client]')) === 1)
  check('warning = the Repair 60 text', (await p.text('[data-testid=allocation-line-missing]') ?? '').includes(MSG_NO))
  check('"פתח בפייפרלס" from the response document_id', await p.ev(`document.querySelector('[data-testid=allocation-line-open]')?.href`) === DOC('qaNEWDOC'))
  check('"שלח ללקוח" disabled until confirm (gate kept)', await p.ev(`document.querySelector('[data-testid=paperless-send-to-client]').disabled`) === true)
  await p.shot('r60-success-missing')
  await p.q('paperless-invoice', refreshEmpty)
  await p.clickTid('allocation-line-refresh')
  check('refresh, still empty → message, warning stays', await p.wait(`document.querySelector('[data-testid=allocation-line-refresh-msg]')?.innerText===${JSON.stringify(MSG_STILL)}`, 6000) && (await p.count('[data-testid=allocation-line-missing]')) === 1)
  await p.q('paperless-invoice', refreshOk(TAX9))
  await p.clickTid('allocation-line-refresh')
  check('refresh success → "מספר הקצאה: 343417733" + saved message', await p.wait(`document.querySelector('[data-testid=allocation-line-value]')?.innerText===${JSON.stringify(TAX9)}`, 6000) && (await p.text('[data-testid=allocation-line-refresh-msg]')) === `מספר הקצאה ${TAX9} נשמר`)
  check('  warning gone, no checkbox, "שלח ללקוח" enabled', (await p.count('[data-testid=allocation-line-missing]')) === 0 && (await p.count('[data-testid=allocation-ack]')) === 0 && await p.ev(`document.querySelector('[data-testid=paperless-send-to-client]').disabled`) === false)
  check('issue dialog RTL', await p.ev(`document.querySelector('[data-testid=paperless-dialog]')?.getAttribute('dir')==='rtl'`))
  await p.shot('r60-success-saved')
  await p.clickTid('paperless-close'); await sleep(500)
  const ir = await p.reqs('paperless-invoice')
  check('scripted requests only: preview, issue, refresh, refresh', ir.map((x) => x.body.action).join(',') === 'preview,issue,refresh_allocation,refresh_allocation', JSON.stringify(ir.map((x) => x.body.action)))

  console.log('— issue a receipt (₪6,000): hint, warning + refresh, close-the-bill link —')
  await p.clearReqs()
  await p.q('paperless-receipt',
    ok({ preview_url: IMG, expected_number: '30199', item_line: 'x', amount_agorot: 600000, vat_agorot: 108000, total_agorot: 708000, payment_date: '2026-12-07' }),
    ok({ receipt_number: '30199', receipt_date: '2026-12-09', payment_date: '2026-12-07', document_id: 'qaNEWRC', pdf_path: `receipts/${s.fakeClientId}/39201.pdf`, pdf_message: null, bill_document_id: 'qaBILLDOC', tax_confirm: null, allocation_missing: true }))
  await p.ev(rowClick('NEWR', 'receipt-issue-btn'))
  check('receipt dialog preview loads', await p.wait(`!!document.querySelector('[data-testid=receipt-preview-img]')`, 8000))
  check('receipt quiet threshold line', (await p.text('[data-testid=receipt-allocation-hint]')) === HINT)
  await p.clickTid('receipt-confirm-issue')
  check('receipt success: new warning + link to the RECEIPT document', await p.wait(`!!document.querySelector('[data-testid=receipt-allocation-line-missing]')`, 8000) && (await p.text('[data-testid=receipt-allocation-line-missing]')).includes(MSG_NO) && await p.ev(`document.querySelector('[data-testid=receipt-allocation-line-open]')?.href`) === DOC('qaNEWRC'))
  check('close-the-bill notice: "פתח בפייפרלס" → the BILL document page + hint', await p.ev(`document.querySelector('[data-testid=receipt-bill-link]')?.href`) === DOC('qaBILLDOC') && (await p.text('[data-testid=receipt-bill-link]')) === 'פתח בפייפרלס' && (await p.text('[data-testid=receipt-bill-hint]')) === "תפריט הפעולות ← 'סגירת עסקה'")
  check('  "נשאר לסגור את חשבון העסקה … בפייפרלס" + "סגרתי בפייפרלס" unchanged', (await p.text('[data-testid=receipt-close-bill]')).includes('נשאר לסגור את חשבון העסקה') && (await p.count('[data-testid=receipt-bill-closed]')) === 1)
  await p.q('paperless-receipt', refreshOk(TAX9))
  await p.clickTid('receipt-allocation-line-refresh')
  check('receipt refresh success → value line + "שלח ללקוח" enabled', await p.wait(`document.querySelector('[data-testid=receipt-allocation-line-value]')?.innerText===${JSON.stringify(TAX9)}`, 6000) && await p.ev(`document.querySelector('[data-testid=receipt-send-to-client]').disabled`) === false)
  await p.shot('r60-receipt-success')
  await p.clickTid('receipt-close'); await sleep(500)
  check('receipt requests scripted only: preview, issue, refresh', (await p.reqs('paperless-receipt')).map((x) => x.body.action).join(',') === 'preview,issue,refresh_allocation')

  console.log('— amber "לסגור בפייפרלס" marker dialog —')
  await br(p)
  await p.ev(rowClick('RCLOSE', 'bill-not-closed-marker'))
  check('marker dialog: link "פתח בפייפרלס" → bill page + hint', await p.wait(`!!document.querySelector('[data-testid=bill-closed-dialog]')`, 6000) && await p.ev(`document.querySelector('[data-testid=bill-closed-link]')?.href`) === DOC('qa58107') && (await p.text('[data-testid=bill-closed-link]')) === 'פתח בפייפרלס' && (await p.text('[data-testid=bill-closed-hint]')) === "תפריט הפעולות ← 'סגירת עסקה'")
  check('  "סגרתי בפייפרלס" button unchanged', (await p.text('[data-testid=bill-closed-mark]')) === 'סגרתי בפייפרלס')
  check('  dialog RTL', await p.ev(`document.querySelector('[data-testid=bill-closed-dialog]')?.getAttribute('dir')==='rtl'`))
  await p.shot('r60-close-bill')
  await p.close()
}

console.log('═══ ADMIN @1024 — דוחות חיוב + deal dialog blocks ═══')
{
  const p = await launch('admin', 1024)
  await br(p)
  check('no horizontal PAGE scroll @1024', await p.hscroll())
  check('row action visible @1024', (await p.ev(`!!${rowQ('BMISS', '[data-testid=row-bill-allocation-refresh]')}`)) === true)
  await p.shot('r60-br-1024')
  await p.ev(`(()=>{const b=${rowQ('BMISS', '[data-testid=open-deal-link]')};b?.click();return !!b})()`)
  check('deal dialog open', await p.wait(`[...document.querySelectorAll('[role=dialog]')].some(d=>d.innerText.includes('חשבון עסקה'))`, 8000))
  await sleep(1200)
  check('bill block: new warning + link + refresh', await p.wait(`!!document.querySelector('[data-testid=deal-bill-allocation-missing]')`, 6000) && (await p.text('[data-testid=deal-bill-allocation-missing]')).includes(MSG_NO) && await p.ev(`document.querySelector('[data-testid=deal-bill-allocation-open]')?.href`) === DOC('qa58102'))
  await p.clearReqs()
  await p.q('paperless-invoice', refreshEmpty)
  await p.clickTid('deal-bill-allocation-refresh')
  check('deal dialog refresh, still empty → message', await p.wait(`document.querySelector('[data-testid=deal-bill-allocation-refresh-msg]')?.innerText===${JSON.stringify(MSG_STILL)}`, 6000))
  await setTax(s.qa.BMISS.id, 'paperless_tax_confirm', TAX9)
  await p.q('paperless-invoice', refreshOk(TAX9))
  await p.clickTid('deal-bill-allocation-refresh')
  check('deal dialog refresh success → "מספר הקצאה: 343417733" after refetch', await p.wait(`document.querySelector('[data-testid=deal-bill-allocation-value]')?.innerText===${JSON.stringify(TAX9)}`, 8000))
  check('deal dialog RTL + action blocks intact', await p.ev(`[...document.querySelectorAll('[role=dialog]')].every(d=>d.getAttribute('dir')==='rtl')`) && (await p.count('[data-testid=paperless-actions]')) > 0)
  await p.shot('r60-dealdialog-1024')
  await setTax(s.qa.BMISS.id, 'paperless_tax_confirm', null)
  await p.close()
  const p2 = await launch('admin', 1440)
  await br(p2)
  await p2.ev(`(()=>{const b=${rowQ('RMISS', '[data-testid=open-deal-link]')};b?.click();return !!b})()`)
  await p2.wait(`[...document.querySelectorAll('[role=dialog]')].some(d=>d.innerText.includes('חשבונית מס קבלה'))`, 8000); await sleep(1200)
  check('@1440 deal dialog receipt block: warning + link to the receipt + refresh', await p2.wait(`!!document.querySelector('[data-testid=deal-receipt-allocation-missing]')`, 6000) && await p2.ev(`document.querySelector('[data-testid=deal-receipt-allocation-open]')?.href`) === DOC('qa39202') && (await p2.count('[data-testid=deal-receipt-allocation-refresh]')) === 1)
  await p2.shot('r60-dealdialog-receipt-1440')
  await p2.close()
}

console.log('═══ מנהלה @1440 ═══')
{
  const p = await launch('administration', 1440)
  await br(p)
  check('מנהלה: no allocation row action / tooltip', (await p.count('[data-testid^=row-bill-allocation]')) === 0 && (await p.count('[data-testid^=row-receipt-allocation]')) === 0 && !(await p.ev(`${rowQ('BMISS', '[data-testid=row-invoice-number]')}?.title`)))
  await p.close()
}

await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
console.log(`\n${n - fails}/${n} passed${fails ? ` — ${fails} FAILED` : ''}`)
process.exit(fails ? 1 : 0)
