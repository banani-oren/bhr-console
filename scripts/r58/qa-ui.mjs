// Repair 58 — browser QA on the LIVE app (app.banani-hr.com) with throwaway [TEST-R58] users/data. Every Paperless and
// Microsoft call is scripted inside the page (cdp.mjs guard) — no real Paperless call and no e-mail can leave from here.
// Checks: the allocation line in both success steps, the R2 warning + confirm gate (success step AND send dialogs from a
// row), the deal-dialog blocks, the דוחות חיוב tooltip, existing dialog steps unchanged, RTL, 1440 + 1024 widths, roles.
import { launch, sleep } from './cdp.mjs'
import { svc, state, TAG } from './lib.mjs'
import { TAX_BILL, TAX_RCPT } from './qa-seed-consts.mjs'

let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + String(extra).slice(0, 300)}`) }
const s = state()
const adminId = s.users.admin.id
const getEv = async (id) => (await svc.from('billing_events').select('*').eq('id', id).single()).data
const IMG = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="#fff"/><text x="300" y="80" font-size="28" text-anchor="middle">טיוטה</text></svg>').toString('base64')
const ROW = (label) => `[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${JSON.stringify(`${TAG} ${label} אירוע 2`)}))`
const rowQ = (label, sel) => `${ROW(label)}?.querySelector(${JSON.stringify(sel)})`
const rowClick = (label, tid) => `(()=>{const b=${rowQ(label, `[data-testid="${tid}"]`)};if(!b)return false;b.click();return true})()`
const billPreview = { delay: 300, json: { ok: true, preview_url: IMG, expected_number: '10199', item_line: 'x', amount_agorot: 600000, vat_agorot: 108000 } }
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
  await p.shot('r58-br-1440')
  check('no horizontal page scroll @1440', await p.hscroll())
  const heads = await p.ev(`[...document.querySelectorAll('thead th')].map(t=>t.innerText.replace(/[↕↓↑]/g,'').replace(/\\s+/g,' ').trim()).join('|')`)
  check('13 headers, canonical order unchanged', heads === '|לקוח|שירות|תיאור|סכום|סטטוס|תאריך חיוב מתוכנן|מספר חשבון עסקה|תאריך הפקה|נשלח ללקוח|תאריך תשלום צפוי|מספר חשבונית מס קבלה|תאריך תשלום', heads)
  check('tooltip on the bill number: "מספר הקצאה: …"', await p.ev(`${rowQ('BOK', '[data-testid=row-invoice-number]')}?.title`) === `מספר הקצאה: ${TAX_BILL}`, await p.ev(`${rowQ('BOK', '[data-testid=row-invoice-number]')}?.title`))
  check('tooltip on the receipt number: "מספר הקצאה: …"', (await p.ev(`${rowQ('RCOK', '[data-testid=row-receipt-number]')}?.title`) ?? '').includes(`מספר הקצאה: ${TAX_RCPT}`), await p.ev(`${rowQ('RCOK', '[data-testid=row-receipt-number]')}?.title`))
  check('locked receipt keeps its original title text too', (await p.ev(`${rowQ('RCOK', '[data-testid=row-receipt-number]')}?.title`) ?? '').includes('בטל קישור'))
  check('no tooltip where there is no value', !(await p.ev(`${rowQ('BMISS', '[data-testid=row-invoice-number]')}?.title`)))
  check('column widths unchanged (number input 4.5rem)', await p.ev(`${rowQ('BOK', '[data-testid=row-invoice-number]')}?.getBoundingClientRect().width`) === 72)
  check('existing row actions intact (PDF / send / release)', await p.ev(`!!${rowQ('BOK', '[data-testid=paperless-pdf-btn]')} && !!${rowQ('BOK', '[data-testid=paperless-send-btn]')} && !!${rowQ('BOK', '[data-testid=paperless-release-btn]')}`))

  console.log('— send from a row: bill above ₪5,000 without an allocation → warning + confirm gate —')
  await p.ev(rowClick('BMISS', 'paperless-send-btn'))
  check('send dialog open', await p.wait(`!!document.querySelector('[data-testid=send-dialog]') && !document.querySelector('[data-testid=send-loading]')`, 10000))
  check('amber warning text', (await p.text('[data-testid=send-allocation-missing]') ?? '').includes('לא התקבל מספר הקצאה — יש לבדוק בפייפרלס לפני שליחה ללקוח'))
  check('"שלח" disabled until confirmed', await p.ev(`document.querySelector('[data-testid=send-submit]').disabled`) === true)
  await p.shot('r58-send-gate')
  await p.clickTid('send-allocation-ack-check'); await sleep(300)
  check('confirm ticked → "שלח" enabled', await p.ev(`document.querySelector('[data-testid=send-submit]').disabled`) === false)
  check('send dialog RTL', await p.ev(`document.querySelector('[data-testid=send-dialog]').getAttribute('dir')==='rtl'`))
  await p.clickTid('send-close'); await sleep(500)
  await p.ev(rowClick('BOK', 'paperless-send-btn'))
  await p.wait(`!!document.querySelector('[data-testid=send-dialog]') && !document.querySelector('[data-testid=send-loading]')`, 10000)
  check('bill WITH an allocation → no warning, "שלח" enabled', (await p.count('[data-testid=send-allocation-missing]')) === 0 && await p.ev(`document.querySelector('[data-testid=send-submit]').disabled`) === false)
  await p.clickTid('send-close'); await sleep(500)
  await p.ev(rowClick('BLOW', 'paperless-send-btn'))
  await p.wait(`!!document.querySelector('[data-testid=send-dialog]') && !document.querySelector('[data-testid=send-loading]')`, 10000)
  check('bill ₪3,000 without one → no warning (not required)', (await p.count('[data-testid=send-allocation-missing]')) === 0)
  await p.clickTid('send-close'); await sleep(500)
  await p.ev(rowClick('RMISS', 'receipt-send-btn'))
  check('receipt send from a row (₪6,000, none) → warning + gate', await p.wait(`!!document.querySelector('[data-testid=receipt-send-allocation-missing]')`, 10000) && await p.wait(`document.querySelector('[data-testid=receipt-send-submit]')?.disabled===true`, 4000))
  await p.clickTid('receipt-send-allocation-ack-check'); await sleep(300)
  check('  receipt confirm → enabled', await p.wait(`document.querySelector('[data-testid=receipt-send-submit]')?.disabled===false`, 4000))
  await p.clickTid('receipt-send-close'); await sleep(500)
  check('no send request left the page', (await p.reqs('send-billing-email')).length === 0)

  console.log('— issue a bill: Paperless returns NO allocation (₪6,000) —')
  await p.clearReqs()
  await p.q('paperless-invoice', billPreview, { delay: 300, json: { ok: true, invoice_number: '10199', invoice_date: '2026-12-09', pdf_path: `${s.fakeClientId}/58101.pdf`, pdf_message: null, tax_confirm: null, allocation_missing: true } })
  await p.ev(rowClick('NEW', 'paperless-issue-btn'))
  check('issue dialog: preview loads as before', await p.wait(`!!document.querySelector('[data-testid=paperless-preview-img]')`, 8000) && (await p.text('[data-testid=paperless-expected-number]')).includes('10199'))
  await p.clickTid('paperless-confirm-issue')
  check('success step', await p.wait(`!!document.querySelector('[data-testid=paperless-success]')`, 8000))
  check('existing success content unchanged (הופק בפייפרלס + הורד + דוח חיוב + שלח ללקוח)', (await p.text('[data-testid=paperless-success]')).includes('חשבון עסקה 10199 הופק בפייפרלס') && (await p.count('[data-testid=paperless-download]')) === 1 && (await p.count('[data-testid=paperless-report-btn]')) === 1 && (await p.count('[data-testid=paperless-send-to-client]')) === 1)
  check('amber warning in the success step', (await p.text('[data-testid=allocation-line-missing]') ?? '').includes('לא התקבל מספר הקצאה'))
  check('"שלח ללקוח" disabled until the confirm checkbox', await p.ev(`document.querySelector('[data-testid=paperless-send-to-client]').disabled`) === true)
  await p.shot('r58-success-missing')
  await p.clickTid('allocation-ack-check'); await sleep(300)
  check('confirm → "שלח ללקוח" enabled', await p.ev(`document.querySelector('[data-testid=paperless-send-to-client]').disabled`) === false)
  await p.clickTid('paperless-send-to-client')
  check('send dialog opens WITHOUT asking again (already confirmed)', await p.wait(`!!document.querySelector('[data-testid=send-dialog]')`, 8000) && (await p.count('[data-testid=send-allocation-missing]')) === 0)
  await p.clickTid('send-close'); await sleep(500)

  console.log('— issue a bill: Paperless returns the allocation —')
  await p.q('paperless-invoice', billPreview, { delay: 300, json: { ok: true, invoice_number: '10200', invoice_date: '2026-12-09', pdf_path: `${s.fakeClientId}/58101.pdf`, pdf_message: null, tax_confirm: TAX_BILL, allocation_missing: false } })
  await p.ev(rowClick('NEW2', 'paperless-issue-btn'))
  await p.wait(`!!document.querySelector('[data-testid=paperless-preview-img]')`, 8000)
  await p.clickTid('paperless-confirm-issue')
  check('success shows "מספר הקצאה: <value>"', await p.wait(`document.querySelector('[data-testid=allocation-line-value]')?.innerText===${JSON.stringify(TAX_BILL)}`, 8000) && (await p.text('[data-testid=allocation-line]')).startsWith('מספר הקצאה:'))
  check('no warning, no checkbox, "שלח ללקוח" enabled', (await p.count('[data-testid=allocation-line-missing]')) === 0 && (await p.count('[data-testid=allocation-ack]')) === 0 && await p.ev(`document.querySelector('[data-testid=paperless-send-to-client]').disabled`) === false)
  check('issue dialog RTL', await p.ev(`document.querySelector('[data-testid=paperless-dialog]')?.getAttribute('dir')==='rtl'`))
  await p.shot('r58-success-value')
  await p.clickTid('paperless-close'); await sleep(500)
  const ir = await p.reqs('paperless-invoice')
  check('requests were scripted only: preview, issue, preview, issue', ir.map((x) => x.body.action).join(',') === 'preview,issue,preview,issue', JSON.stringify(ir.map((x) => x.body.action)))

  console.log('— issue a receipt: no allocation (₪6,000) —')
  await p.clearReqs()
  await p.q('paperless-receipt',
    { delay: 300, json: { ok: true, preview_url: IMG, expected_number: '30199', item_line: 'x', amount_agorot: 600000, vat_agorot: 108000, total_agorot: 708000, payment_date: '2026-12-07' } },
    { delay: 300, json: { ok: true, receipt_number: '30199', receipt_date: '2026-12-09', payment_date: '2026-12-07', pdf_path: `receipts/${s.fakeClientId}/39201.pdf`, pdf_message: null, bill_document_id: null, tax_confirm: null, allocation_missing: true } })
  await p.ev(rowClick('NEWR', 'receipt-issue-btn'))
  check('receipt dialog preview loads', await p.wait(`!!document.querySelector('[data-testid=receipt-preview-img]')`, 8000))
  await p.clickTid('receipt-confirm-issue')
  check('receipt success: amber warning', await p.wait(`!!document.querySelector('[data-testid=receipt-allocation-line-missing]')`, 8000))
  check('receipt success: "שלח ללקוח" disabled → confirm → enabled', await p.ev(`document.querySelector('[data-testid=receipt-send-to-client]').disabled`) === true
    && await p.clickTid('receipt-allocation-ack-check') && await p.wait(`document.querySelector('[data-testid=receipt-send-to-client]').disabled===false`, 3000))
  check('receipt success: close-the-bill notice still there', (await p.count('[data-testid=receipt-close-bill]')) === 1)
  await p.shot('r58-receipt-success-missing')
  await p.clickTid('receipt-close'); await sleep(500)
  await p.close()
}

console.log('═══ ADMIN @1024 — deal dialog blocks ═══')
{
  const p = await launch('admin', 1024)
  await br(p)
  check('no horizontal PAGE scroll @1024', await p.hscroll())
  await p.shot('r58-br-1024')
  await p.ev(`(()=>{const b=${rowQ('RCOK', '[data-testid=open-deal-link]')};b?.click();return !!b})()`)
  check('deal dialog open', await p.wait(`[...document.querySelectorAll('[role=dialog]')].some(d=>d.innerText.includes('חשבונית מס קבלה'))`, 8000))
  await sleep(1200)
  check('receipt block: "מספר הקצאה: <receipt value>"', await p.wait(`document.querySelector('[data-testid=deal-receipt-allocation-value]')?.innerText===${JSON.stringify(TAX_RCPT)}`, 6000))
  check('bill block of the same event: console bill without value ≤? → state line shown (₪6,000 → warning)', (await p.count('[data-testid=deal-bill-allocation-missing]')) === 1)
  await p.shot('r58-dealdialog-1024')
  check('deal dialog: bill + receipt action blocks still present', (await p.count('[data-testid=paperless-actions]')) > 0 && (await p.count('[data-testid=receipt-actions]')) > 0)
  await p.close()
  const p2 = await launch('admin', 1440)
  await br(p2)
  await p2.ev(`(()=>{const b=${rowQ('BOK', '[data-testid=open-deal-link]')};b?.click();return !!b})()`)
  await p2.wait(`[...document.querySelectorAll('[role=dialog]')].some(d=>d.innerText.includes('חשבון עסקה'))`, 8000)
  check('@1440 deal dialog bill block: "מספר הקצאה: <bill value>"', await p2.wait(`document.querySelector('[data-testid=deal-bill-allocation-value]')?.innerText===${JSON.stringify(TAX_BILL)}`, 6000))
  check('deal dialog RTL', await p2.ev(`[...document.querySelectorAll('[role=dialog]')].every(d=>d.getAttribute('dir')==='rtl')`))
  await p2.shot('r58-dealdialog-1440')
  await p2.close()
}

console.log('═══ מנהלה @1440 ═══')
{
  const p = await launch('administration', 1440)
  await br(p)
  check('מנהלה: no allocation tooltip / attribute', !(await p.ev(`${rowQ('BOK', '[data-testid=row-invoice-number]')}?.title`)) && (await p.ev(`${rowQ('BOK', '[data-testid=row-invoice-number]')}?.hasAttribute('data-allocation')`)) === false)
  await p.ev(`(()=>{const b=${rowQ('BOK', '[data-testid=open-deal-link]')};b?.click();return !!b})()`)
  await p.wait(`[...document.querySelectorAll('[role=dialog]')].length>0`, 8000); await sleep(1200)
  check('מנהלה: no allocation line in the deal dialog', (await p.count('[data-testid^=deal-bill-allocation]')) === 0 && (await p.count('[data-testid^=deal-receipt-allocation]')) === 0)
  await p.close()
}

await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
console.log(`\n${n - fails}/${n} passed${fails ? ` — ${fails} FAILED` : ''}`)
process.exit(fails ? 1 : 0)
