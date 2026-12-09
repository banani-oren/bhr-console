// ⚠ Repair 61 (2026-12-09): the receipt preview/issue flow this script walks was REMOVED (receipts are linked "מסמך המשך").
// The receipt UI is now covered by scripts/r61/qa-ui.mjs; kept for history only.
// Repair 56 — browser QA on the LIVE app with throwaway [TEST-R56] users/data. Paperless + Microsoft calls are scripted
// in the page (cdp.mjs guard); only the receipt "release" passes through (TEST rows only, never calls Paperless).
import { launch, sleep } from './cdp.mjs'
import { svc, state, TAG } from './lib.mjs'

let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + String(extra).slice(0, 300)}`) }
const s = state()
const adminId = s.users.admin.id
const getEv = async (id) => (await svc.from('billing_events').select('*').eq('id', id).single()).data
const IMG = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="#fff"/><text x="300" y="80" font-size="28" text-anchor="middle">חשבונית מס קבלה 30126 · טיוטה</text></svg>').toString('base64')
const ROW = (label) => `[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${JSON.stringify(`${TAG} ${label} אירוע 2`)}))`
const rowHas = (label, tid) => `!!(${ROW(label)}?.querySelector('[data-testid="${tid}"]'))`
const rowClick = (label, tid) => `(()=>{const b=${ROW(label)}?.querySelector('[data-testid="${tid}"]');if(!b)return false;b.click();return true})()`
// the payment-date input = the last date input of the row
const PD = (label) => `[...(${ROW(label)}?.querySelectorAll('input[type=date]') ?? [])].at(-1)`
const setDate = (p, elExpr, v) => p.ev(`(()=>{const el=${elExpr};if(!el)return 'no-input';if(el.disabled)return 'disabled';el.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(v)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.blur();el.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));return 'ok'})()`)
const dlgText = (p) => p.text('[data-testid=receipt-dialog]')
const preview = (num = '30126', delay = 600) => ({ delay, json: { ok: true, preview_url: IMG, expected_number: num, item_line: 'x', amount_agorot: 60000, vat_agorot: 10800, total_agorot: 70800, payment_date: '2026-12-07' } })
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
  await p.shot('r56-br-1440')
  check('no horizontal page scroll @1440', await p.hscroll())
  check('13 column headers unchanged', await p.ev(`document.querySelectorAll('thead th').length`) === 13, await p.ev(`document.querySelectorAll('thead th').length`))
  const heads = await p.ev(`[...document.querySelectorAll('thead th')].map(t=>t.innerText.replace(/[↕↓↑]/g,'').replace(/s+/g,' ').trim()).join('|')`)
  check('header order unchanged (canonical 13)', heads === '|לקוח|שירות|תיאור|סכום|סטטוס|תאריך חיוב מתוכנן|מספר חשבון עסקה|תאריך הפקה|נשלח ללקוח|תאריך תשלום צפוי|מספר חשבונית מס קבלה|תאריך תשלום', heads)
  check('existing row actions still there (bill cell: PDF? הורד דוח)', await p.ev(rowHas('INV', 'row-report-download-btn')))
  // no invoice → payment date disabled with the reason
  check('no חשבון עסקה: payment date disabled, title "יש להפיק חשבון עסקה תחילה"', await p.ev(`${PD('NOINV')}?.disabled===true && ${PD('NOINV')}?.title==='יש להפיק חשבון עסקה תחילה'`), await p.ev(`${PD('NOINV')}?.title`))
  check('no receipt actions on a row without invoice', !(await p.ev(rowHas('NOINV', 'receipt-issue-btn'))))
  // awaiting row: "הפק" receipt button
  check('invoiced + payment date: receipt "הפק" enabled', await p.ev(`${ROW('AWAIT')}?.querySelector('[data-testid=receipt-issue-btn]')?.disabled===false`))
  // issued row: marker + PDF + send + release; receipt input + payment date locked
  check('issued row: amber "לסגור בפייפרלס" marker', await p.ev(rowHas('ISS', 'bill-not-closed-marker')))
  check('issued row: PDF + send + release', await p.ev(rowHas('ISS', 'receipt-pdf-btn')) && await p.ev(rowHas('ISS', 'receipt-send-btn')) && await p.ev(rowHas('ISS', 'receipt-release-btn')))
  check('issued row: payment date locked', await p.ev(`${PD('ISS')}?.disabled===true`))
  check('unknown row: "בדוק"', await p.ev(rowHas('UNK', 'receipt-reconcile-btn')) && !(await p.ev(rowHas('UNK', 'receipt-issue-btn'))))

  console.log('— entering the payment date opens the dialog (preview error first, then retry) —')
  await p.clearReqs()
  await p.q('paperless-receipt', { delay: 1200, json: { ok: false, code: 'paperless_error', error: 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות', iCode: 5 } }, preview('30126'))
  const r = await setDate(p, PD('INV'), '2026-12-07')
  check('date entered', r === 'ok', r)
  check('dialog opened after the save', await p.wait(`!!document.querySelector('[data-testid=receipt-dialog]')`, 10000))
  check('loading state "טוען תצוגה מקדימה"', await p.wait(`!!document.querySelector('[data-testid=receipt-previewing]')`, 3000))
  check('issue disabled while loading', await p.ev(`document.querySelector('[data-testid=receipt-confirm-issue]').disabled`) === true)
  check('DB: payment date saved, still billed, no receipt', await (async () => { const e = await getEv(s.qa.INV.id); return e.payment_date === '2026-12-07' && e.status === 'billed' && e.receipt_number === null })())
  check('preview error shown + "נסה שוב"', await p.wait(`document.querySelector('[data-testid=receipt-error]')?.innerText.includes('עמוסה')`, 6000) && !!(await p.ev(`!!document.querySelector('[data-testid=receipt-retry-preview]')`)))
  await p.shot('r56-preview-error')
  await p.clickTid('receipt-retry-preview')
  check('retry → preview image + "מספר צפוי: 30126"', await p.wait(`!!document.querySelector('[data-testid=receipt-preview-img]')`, 6000) && (await p.text('[data-testid=receipt-expected-number]')).includes('מספר צפוי: 30126'))
  const reqs = await p.reqs('paperless-receipt')
  check('exactly 2 preview requests (1 on open + 1 manual retry), default lines = transfer ₪708', reqs.length === 2 && reqs.every((x) => x.body.action === 'preview') && reqs[0].body.payments.main.method === 2 && reqs[0].body.payments.main.amount_agorot === 70800 && reqs[0].body.payments.withholding_agorot === null, JSON.stringify(reqs))
  const t = await dlgText(p)
  check('summary: ח.פ, item line (30%), ₪600 / ₪108 / ₪708, payment date 07/12/2026', t.includes('513921429') && t.includes('גיוס · משרה R45001 · מועמד C45001 · 30%') && t.includes('600') && t.includes('108') && t.includes('708') && t.includes('07/12/2026'), t)
  check('dialog RTL', await p.ev(`document.querySelector('[data-testid=receipt-dialog]').getAttribute('dir')==='rtl'`))
  check('issue enabled once the preview loaded', await p.ev(`document.querySelector('[data-testid=receipt-confirm-issue]').disabled`) === false)
  await p.shot('r56-dialog-1440')
  // payment-lines editor
  await p.ev(`(()=>{const s=document.querySelector('[data-testid=receipt-method]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'1');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`)
  await sleep(300)
  check("צ'ק: fields appear + Hebrew error + issue disabled", await p.ev(`!!document.querySelector('[data-testid=receipt-check-fields]')`) && (await p.text('[data-testid=receipt-lines-error]')).includes("צ'ק") && await p.ev(`document.querySelector('[data-testid=receipt-confirm-issue]').disabled`) === true)
  await p.ev(`(()=>{const s=document.querySelector('[data-testid=receipt-method]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'2');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`)
  await p.clickTid('receipt-withholding-check'); await sleep(200)
  await p.setInput('[data-testid=receipt-withholding-amount]', '108')
  await sleep(300)
  check('withholding ₪108 → main line auto ₪600.00, no error', await p.ev(`document.querySelector('[data-testid=receipt-main-amount]').value`) === '600.00' && (await p.count('[data-testid=receipt-lines-error]')) === 0, await p.ev(`document.querySelector('[data-testid=receipt-main-amount]').value`))
  check('stale-preview note + "רענן תצוגה מקדימה"', await p.ev(`!!document.querySelector('[data-testid=receipt-preview-stale]')`))
  await p.setInput('[data-testid=receipt-main-amount]', '500')
  await sleep(300)
  check('sum mismatch → Hebrew error with ₪ amounts, issue disabled', (await p.text('[data-testid=receipt-lines-error]')).includes('שונה מסך המסמך') && await p.ev(`document.querySelector('[data-testid=receipt-confirm-issue]').disabled`) === true)
  await p.shot('r56-lines-error')
  // close without issuing
  await p.clickTid('receipt-close'); await sleep(800)
  check('closed without issuing: no issue request', (await p.reqs('paperless-receipt')).every((x) => x.body.action === 'preview'))
  const inv = await getEv(s.qa.INV.id)
  check('closing keeps the payment date, no receipt', inv.payment_date === '2026-12-07' && inv.receipt_number === null && inv.paperless_receipt_status === null)
  check('row now offers "הפק" for the receipt', await p.wait(rowHas('INV', 'receipt-issue-btn'), 6000))

  console.log('— issue from the row → success step —')
  await p.clearReqs()
  await p.q('paperless-receipt', preview('30127', 200), { delay: 400, json: { ok: true, receipt_number: '39200', receipt_date: '2026-12-08', payment_date: '2026-12-07', pdf_path: `receipts/${s.fakeClientId}/39200.pdf`, pdf_message: null, bill_document_id: null } })
  await p.ev(rowClick('AWAIT', 'receipt-issue-btn'))
  await p.wait(`document.querySelector('[data-testid=receipt-confirm-issue]')?.disabled===false`, 8000)
  await p.clickTid('receipt-confirm-issue')
  check('success step', await p.wait(`!!document.querySelector('[data-testid=receipt-success]')`, 8000))
  const st = await p.text('[data-testid=receipt-success]')
  check('success: number, dates, "לא נשלח ללקוח"', st.includes('חשבונית מס/קבלה 39200 הופקה בפייפרלס') && st.includes('07/12/2026') && st.includes('המסמך לא נשלח ללקוח'), st)
  check('success: "הורד חשבונית מס/קבלה" + "שלח ללקוח"', await p.ev(`!!document.querySelector('[data-testid=receipt-download]') && !!document.querySelector('[data-testid=receipt-send-to-client]')`))
  check('success: "נשאר לסגור את חשבון העסקה 56102 בפייפרלס" + link + checkbox', (await p.text('[data-testid=receipt-close-bill]')).includes('נשאר לסגור את חשבון העסקה 56102 בפייפרלס') && (await p.ev(`document.querySelector('[data-testid=receipt-bill-link]').href`)).startsWith('https://www.paperless.tax/') && await p.ev(`!!document.querySelector('[data-testid=receipt-bill-closed]')`))
  const issueReq = (await p.reqs('paperless-receipt')).find((x) => x.body.action === 'issue')
  check('issue request carries the lines (transfer ₪708)', issueReq?.body.payments.main.amount_agorot === 70800, JSON.stringify(issueReq))
  await p.shot('r56-success')
  await p.clickTid('receipt-close'); await sleep(500)

  console.log('— marker → "סגרתי בפייפרלס" (real RPC on a TEST row) —')
  await p.ev(rowClick('ISS', 'bill-not-closed-marker'))
  check('bill-closed dialog', await p.wait(`!!document.querySelector('[data-testid=bill-closed-dialog]')`, 4000) && (await p.text('[data-testid=bill-closed-dialog]')).includes('נשאר לסגור את חשבון העסקה 56103 בפייפרלס'))
  await p.shot('r56-bill-closed')
  await p.clickTid('bill-closed-mark')
  await p.wait(`!document.querySelector('[data-testid=bill-closed-dialog]')`, 8000)
  check('DB: paperless_bill_closed_manually_at set', !!(await getEv(s.qa.ISS.id)).paperless_bill_closed_manually_at)
  check('marker gone after refresh', await p.wait(`!(${rowHas('ISS', 'bill-not-closed-marker')})`, 6000))

  console.log('— send dialog (scripted send) —')
  await p.clearReqs()
  await p.q('send-billing-email', { delay: 400, json: { ok: true, sent: true, marked: false, to: ['test-r56-client@example.com'] } })
  await p.ev(rowClick('ISS', 'receipt-send-btn'))
  check('send dialog loads', await p.wait(`!!document.querySelector('[data-testid=receipt-send-body]')`, 8000))
  check('subject "BANANI HR | חשבונית מס/קבלה 39103"', (await p.text('[data-testid=receipt-send-subject]')) === 'BANANI HR | חשבונית מס/קבלה 39103')
  check('ONE attachment "חשבונית מס-קבלה 39103 - BANANI HR.pdf"', (await p.text('[data-testid=receipt-send-attachments]')) === 'חשבונית מס-קבלה 39103 - BANANI HR.pdf')
  const body = await p.ev(`document.querySelector('[data-testid=receipt-send-body]').value`)
  check('body: "תודה, התשלום התקבל. מצורפת חשבונית מס/קבלה 39103." + first-split line + signature', body.startsWith('שלום,') && body.includes('תודה, התשלום התקבל. מצורפת חשבונית מס/קבלה 39103.') && body.includes('אנחנו ממשיכים במלוא המרץ בתהליך הגיוס') && body.includes('BANANI HR | 052-2331135'), body)
  check('upsell checked by default (no e-mail in 60 days), recipients prefilled', await p.ev(`document.querySelector('[data-testid=receipt-send-upsell-check]').getAttribute('aria-checked')`) === 'true' && (await p.count('[data-testid=receipt-send-chip]')) >= 2)
  await p.setInput('[data-testid=receipt-send-body]', body + '\nשורה')
  check('"אפס לנוסח המקורי" appears after an edit', await p.wait(`!!document.querySelector('[data-testid=receipt-send-reset-body]')`, 2000))
  await p.clickTid('receipt-send-reset-body'); await sleep(300)
  check('reset restores the generated body', await p.ev(`document.querySelector('[data-testid=receipt-send-body]').value`) === body)
  check('send dialog RTL', await p.ev(`document.querySelector('[data-testid=receipt-send-dialog]').getAttribute('dir')==='rtl'`))
  await p.shot('r56-send-dialog')
  await p.clickTid('receipt-send-submit')
  check('send → "נשלח"', await p.wait(`!!document.querySelector('[data-testid=receipt-send-done]')`, 6000))
  const sreq = (await p.reqs('send-billing-email'))[0]
  check("request: kind 'receipt', event id, upsell jobs, no report PDF", sreq?.body.kind === 'receipt' && sreq.body.event_id === s.qa.ISS.id && sreq.body.upsell_key === 'jobs' && !('report_pdf_b64' in sreq.body), JSON.stringify(sreq?.body).slice(0, 200))
  await p.clickTid('receipt-send-close'); await sleep(300)
  // a logged send → "נשלח ללקוח ב-dd/MM/yyyy" line (the log row the server would write)
  await svc.from('billing_event_emails').insert({ billing_event_id: s.qa.ISS.id, client_id: s.fakeClientId, to_emails: ['test-r56-client@example.com'], subject: `${TAG} receipt`, body: `${TAG}`, upsell_key: 'jobs', graph_status: 'sent', sent_at: new Date().toISOString(), sent_by: adminId, kind: 'receipt' })
  await br(p)
  const dmy = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date())
  check(`row line "נשלח ללקוח ב-${dmy}"`, await p.wait(`${ROW('ISS')}?.querySelector('[data-testid=receipt-sent-line]')?.innerText==='נשלח ללקוח ב-${dmy}'`, 6000), await p.ev(`${ROW('ISS')}?.querySelector('[data-testid=receipt-sent-line]')?.innerText`))
  check('the bill "נשלח ללקוח" checkbox of the row is untouched by the receipt send', (await getEv(s.qa.ISS.id)).invoice_sent === false)

  console.log('— unknown → בדוק → זה המסמך (scripted) —')
  await p.clearReqs()
  await p.q('paperless-receipt', { delay: 500, json: { ok: true, matches: [{ document_id: 'm1', number: '39301', date: '2026-12-08', amount_agorot: 60000, vat_agorot: 10800, url: null }], warning: null } },
    { json: { ok: true, receipt_number: '39301', receipt_date: '2026-12-08', payment_date: '2026-12-07', pdf_path: null, pdf_message: 'ה-PDF לא התקבל מפייפרלס', bill_document_id: null } })
  await p.ev(rowClick('UNK', 'receipt-reconcile-btn'))
  await p.wait(`!!document.querySelector('[data-testid=receipt-check]')`, 4000)
  check('reconcile dialog explains the ONE search', (await dlgText(p)).includes('פעם אחת'))
  await p.clickTid('receipt-check')
  check('searching state', await p.wait(`!!document.querySelector('[data-testid=receipt-searching]')`, 2000))
  check('one match listed', await p.wait(`!!document.querySelector('[data-testid=receipt-matches]')`, 5000) && (await p.text('[data-testid=receipt-matches]')).includes('39301'))
  await p.shot('r56-reconcile')
  await p.clickTid('receipt-confirm-match')
  check('confirmed → success step with "הורד PDF מפייפרלס" (no PDF yet)', await p.wait(`!!document.querySelector('[data-testid=receipt-fetch-pdf]')`, 5000))
  const rr = await p.reqs('paperless-receipt')
  check('requests: search then confirm (no other call)', rr.length === 2 && rr[0].body.action === 'reconcile' && !rr[0].body.resolution && rr[1].body.resolution === 'confirm' && rr[1].body.number === '39301', JSON.stringify(rr))
  await p.clickTid('receipt-close'); await sleep(300)

  console.log('— release of a receipt (deployed function, TEST row) —')
  await p.ev(rowClick('REL', 'receipt-release-btn'))
  check('release dialog text', await p.wait(`!!document.querySelector('[data-testid=receipt-release-dialog]')`, 4000) && (await p.text('[data-testid=receipt-release-dialog]')).includes('היא לא מבטלת דבר בפייפרלס'))
  check('submit disabled until confirmed', await p.ev(`document.querySelector('[data-testid=receipt-release-submit]').disabled`) === true)
  await p.clickTid('receipt-release-confirm'); await sleep(200)
  await p.clickTid('receipt-release-submit')
  check('released', await p.wait(`!!document.querySelector('[data-testid=receipt-release-done]')`, 15000))
  const rel = await getEv(s.qa.REL.id)
  check('DB: receipt cleared, payment date kept, billed', rel.receipt_number === null && rel.paperless_receipt_status === null && rel.payment_date === '2026-12-07' && rel.status === 'billed', JSON.stringify([rel.receipt_number, rel.payment_date, rel.status]))
  const moved = (await svc.storage.from('paperless-invoices').list(`released/receipts/${s.fakeClientId}`)).data ?? []
  check('PDF moved to released/receipts/', moved.some((o) => o.name.startsWith('39104-')), JSON.stringify(moved.map((o) => o.name)))
  await p.close()
}

console.log('═══ ADMIN @1024 — דוחות חיוב + deal-dialog entry point ═══')
{
  const p = await launch('admin', 1024)
  await br(p)
  check('no horizontal PAGE scroll @1024 (table scrolls in its card)', await p.hscroll())
  await p.shot('r56-br-1024')
  // deal dialog: open the DLG deal
  await p.ev(`(()=>{const b=${ROW('DLG')}?.querySelector('[data-testid=open-deal-link]');b?.click();return !!b})()`)
  check('deal dialog open', await p.wait(`[...document.querySelectorAll('[role=dialog]')].some(d=>d.innerText.includes('חשבונית מס קבלה'))`, 8000))
  await sleep(1000)
  const DLG_PD = `(()=>{const h=[...document.querySelectorAll('h4')].filter(x=>x.innerText.includes('חשבונית מס קבלה'));for(const x of h){const c=x.parentElement;const i=[...c.querySelectorAll('input[type=date]')].at(-1);if(i&&!i.disabled&&!i.value)return i}return null})()`
  check('green block: payment date enabled on the invoiced event', await p.ev(`!!${DLG_PD}`))
  await p.clearReqs()
  await p.q('paperless-receipt', preview('30128', 300))
  const r = await setDate(p, DLG_PD, '2026-12-06')
  check('date entered in the deal dialog', r === 'ok', r)
  check('receipt dialog opens from the deal dialog', await p.wait(`!!document.querySelector('[data-testid=receipt-preview-img]')`, 10000))
  check('DB: DLG payment date saved', (await getEv(s.qa.DLG.id)).payment_date === '2026-12-06')
  await p.shot('r56-dealdialog-1024')
  check('receipt dialog RTL @1024', await p.ev(`document.querySelector('[data-testid=receipt-dialog]').getAttribute('dir')==='rtl'`))
  await p.clickTid('receipt-close'); await sleep(500)
  check('deal dialog: receipt "קשר חשבונית מס/קבלה" label (Repair 61) shown', await p.wait(`[...document.querySelectorAll('[data-testid=receipt-issue-btn]')].some(b=>b.innerText.includes('קשר חשבונית מס/קבלה'))`, 6000))
  check('deal dialog: bill actions block still present (PaperlessEventActions)', (await p.count('[data-testid=paperless-actions]')) > 0)
  await p.close()
}

console.log('═══ מנהלה @1440 ═══')
{
  const p = await launch('administration', 1440)
  await br(p)
  check('no receipt buttons for מנהלה', (await p.count('[data-testid=receipt-issue-btn]')) === 0 && (await p.count('[data-testid=receipt-send-btn]')) === 0 && (await p.count('[data-testid=bill-not-closed-marker]')) === 0)
  check('passive "ממתין להפקת חשבונית מס/קבלה" on the awaiting row', await p.ev(`${ROW('INV')}?.querySelector('[data-testid=receipt-awaiting-label]')?.innerText==='ממתין להפקת חשבונית מס/קבלה'`))
  await p.clearReqs()
  const r = await setDate(p, PD('ADM'), '2026-12-05')
  await sleep(2500)
  check('מנהלה can enter a payment date', r === 'ok' && (await getEv(s.qa.ADM.id)).payment_date === '2026-12-05', r)
  check('no dialog and no Paperless request for מנהלה', (await p.count('[data-testid=receipt-dialog]')) === 0 && (await p.reqs('paperless-receipt')).length === 0)
  check('label appears on that row after the save', await p.wait(`${ROW('ADM')}?.querySelector('[data-testid=receipt-awaiting-label]')!=null`, 6000))
  await p.shot('r56-admin-role-1440')
  await p.close()
}

console.log('═══ recruiter ═══')
{
  const p = await launch('recruiter', 1440)
  await p.nav('https://app.banani-hr.com/billing-reports', 4000)
  check('recruiter is redirected away from דוחות חיוב', !(await p.ev('location.pathname')).startsWith('/billing-reports'))
  check('recruiter sees no receipt UI', (await p.count('[data-testid=receipt-actions]')) === 0 && (await p.count('[data-testid=receipt-awaiting-label]')) === 0)
  await p.close()
}

await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
console.log(`\n${n - fails}/${n} passed${fails ? ` — ${fails} FAILED` : ''}`)
process.exit(fails ? 1 : 0)
