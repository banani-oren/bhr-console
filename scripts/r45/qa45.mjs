// Repair 45 browser QA — node qa45.mjs <admin|administration|recruiter> <width> [real]
// "real" additionally performs the ONE real Paperless preview of this phase (through the dialog). Real `issue` is impossible here
// (cdp.mjs never passes it through; the mocked-flow deals also point at a non-existent Paperless card).
import { readFileSync, existsSync } from 'node:fs'
import { launch, sleep } from './cdp.mjs'
import { svc, state, getEvent } from './lib.mjs'

const role = process.argv[2] ?? 'admin'
const width = Number(process.argv[3] ?? 1440)
const real = process.argv.includes('real')
const qa = state().qa
let fails = 0
const check = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + String(extra).slice(0, 300)}`) }
const todayJ = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const b = await launch(role, width)
const { ev } = b
const L = (label, n) => `[TEST-R45] ${label} אירוע ${n}`
// the row (tr) of a TEST event, found by its unique description
const rowSel = (label, n) => `[...document.querySelectorAll('tbody tr')].find(tr=>tr.innerText.includes(${JSON.stringify(L(label, n))}))`
const inRow = (label, n, expr) => ev(`(()=>{const tr=${rowSel(label, n)};if(!tr)return 'NOROW';return (${expr})(tr)})()`)
const btnInfo = (label, n, tid) => inRow(label, n, `tr=>{const x=tr.querySelector('[data-testid=${tid}]');if(!x)return null;const t=x.closest('span[title]')?.title||x.title||x.getAttribute('aria-label')||'';return {dis:x.disabled,title:t,text:x.innerText.trim()}}`)
const clickRow = (label, n, tid) => inRow(label, n, `tr=>{const x=tr.querySelector('[data-testid=${tid}]');if(!x||x.disabled)return false;x.click();return true}`)
const dlg = (expr) => ev(`(()=>{const d=document.querySelector('[data-testid=paperless-dialog]');if(!d)return null;return (${expr})(d)})()`)
const dtext = () => dlg('d=>d.innerText.replace(/\\s+/g," ")')
const tid = (id) => dlg(`d=>{const x=d.querySelector('[data-testid=${id}]');return x?{dis:!!x.disabled,text:x.innerText.trim()}:null}`)
const clickD = (id) => dlg(`d=>{const x=d.querySelector('[data-testid=${id}]');if(!x||x.disabled)return false;x.click();return true}`)
const waitD = async (id, ms = 8000) => { for (let t = 0; t < ms; t += 250) { if (await tid(id)) return true; await sleep(250) } return false }
const closeD = async () => { await clickD('paperless-close'); await sleep(400) }
const ok = (json) => ({ json: { ok: true, ...json } })
const err = (code, error, extra = {}) => ({ json: { ok: false, code, error, ...extra } })
const PREVIEW_IMG = 'data:image/png;base64,' + readFileSync(process.env.TEMP + '/r45-preview.jpg').toString('base64')
const prevOk = (n = 3) => ok({ preview_url: PREVIEW_IMG, expected_number: '10183', item_line: 'גיוס · משרה 1572 · מועמד 92966 · ' + ['מקדמה', '30%', '70%'][n - 1], amount_agorot: [100000, 60000, 140000][n - 1], vat_agorot: [18000, 10800, 25200][n - 1] })

await b.nav('https://app.banani-hr.com/billing-reports')
await b.closePopups()
console.log(`— ${role} @${width}px —`)
console.log('   path', await ev('location.pathname'))

if (role === 'recruiter') {
  check('recruiter is redirected away from /billing-reports', (await ev('location.pathname')) !== '/billing-reports')
  b.close(); process.exit(fails ? 1 : 0)
}

await b.search('TEST-R45')
const rowCount = await ev(`document.querySelectorAll('tbody tr').length`)
check('TEST rows loaded', rowCount >= 30, rowCount)
check('no horizontal page scroll', await b.hscroll())
check('dir=rtl on the page', (await ev('getComputedStyle(document.body).direction')) === 'rtl')
await b.shot(`list-${role}-${width}`)

if (role === 'administration') {
  const any = await ev(`document.querySelectorAll('[data-testid^=paperless-]').length`)
  check('מנהלה sees NO Paperless action / PDF button anywhere', any === 0, any)
  check('מנהלה: invoice-number inputs still editable (manual entry intact)', (await ev(`document.querySelectorAll('tbody tr input.h-7').length`)) > 5)
  b.close(); process.exit(fails ? 1 : 0)
}

// ── 1. eligibility ───────────────────────────────────────────────────────────
console.log('— D2 eligibility (UI) —')
for (const n of [1, 2, 3]) {
  const i = await btnInfo('REAL', n, 'paperless-issue-btn')
  check(`REAL #${n} (linked, numbers, approved, גיוס): enabled`, i && !i.dis, JSON.stringify(i))
}
const reasons = [['UNLINKED', 2, 'יש לקשר את הלקוח לפייפרלס (עמוד הלקוחות)'], ['NONUM', 2, 'חסר מספר מועמד בעסקה'], ['HAD', 1, 'לעסקאות גיוס בלבד'], ['UNAPP', 2, 'ממתינה לאישור'], ['ISSUING', 2, 'מתבצעת כרגע']]
for (const [l, n, txt] of reasons) {
  const i = await btnInfo(l, n, 'paperless-issue-btn')
  check(`${l}: disabled with the Hebrew reason "${txt}"`, i && i.dis && i.title.includes(txt), JSON.stringify(i))
}
check('INV (already has invoice number): no issue action', (await btnInfo('INV', 1, 'paperless-issue-btn')) === null)
const unk = await btnInfo('UNK', 2, 'paperless-reconcile-btn')
check('UNK: "בדוק בפייפרלס" action; issue is blocked', unk && unk.title.includes('בדוק בפייפרלס') && (await btnInfo('UNK', 2, 'paperless-issue-btn')) === null, JSON.stringify(unk))
check('ISS (issued, PDF stored): PDF icon, no issue button', (await btnInfo('ISS', 2, 'paperless-pdf-btn')) !== null && (await btnInfo('ISS', 2, 'paperless-issue-btn')) === null)
check('ISSNOPDF (issued, no PDF): "הורד PDF" action', (await btnInfo('ISSNOPDF', 2, 'paperless-fetch-pdf-btn')) !== null)
check('ISS row shows number 99201 + status חויב, נשלח ללקוח unchecked', await inRow('ISS', 2, `tr=>tr.querySelector('input.h-7').value==='99201' && tr.innerText.includes('חויב') && tr.querySelector('[data-testid=sent-checkbox]')?.getAttribute('aria-checked')==='false'`))
await b.shot(`eligibility-${role}-${width}`)

// ── 2. REAL preview (once) ────────────────────────────────────────────────────
if (real) {
  console.log('— D4 REAL Paperless preview (the 3rd and last real call of the phase) —')
  await ev('window.__r45.allowRealPreview=true;1')
  await clickRow('REAL', 3, 'paperless-issue-btn')
  await sleep(600)
  check('loading state shown while the preview loads', (await dtext())?.includes('טוען תצוגה מקדימה'))
  const c0 = await tid('paperless-confirm-issue')
  check('"הפק חשבון עסקה" disabled while loading', c0 && c0.dis, JSON.stringify(c0))
  let loaded = false
  for (let t = 0; t < 60000 && !loaded; t += 500) { loaded = await dlg(`d=>{const i=d.querySelector('[data-testid=paperless-preview-img]');return !!(i&&i.complete&&i.naturalWidth>0)}`); if (!loaded) await sleep(500) }
  const text = await dtext()
  console.log('   dialog text:', text)
  check('console summary: card, item line, amounts (₪1,400 + ₪252 = ₪1,652), no-notify line', text.includes('גיוס · משרה 1572 · מועמד 92966 · 70%') && /1,400\.00/.test(text) && /252\.00/.test(text) && /1,652\.00/.test(text) && text.includes('המסמך יופק בפייפרלס ולא יישלח ללקוח'), text)
  check('Paperless preview image loaded', loaded, text)
  check('"מספר צפוי: N" label (never presented as the real number)', /מספר צפוי: \d+/.test(text) && text.includes('תצוגה בלבד'), text)
  const c1 = await tid('paperless-confirm-issue')
  check('"הפק חשבון עסקה" enabled only after the preview loaded', loaded && c1 && !c1.dis, JSON.stringify(c1))
  check('dialog is RTL', (await dlg(`d=>getComputedStyle(d).direction`)) === 'rtl')
  await b.shot(`REAL-preview-${role}-${width}`)
  check('event NOT claimed by a preview (DB)', (await getEvent(qa.REAL[2])).paperless_issue_status === null)
  console.log('   function calls:', JSON.stringify(await b.log()))
  await closeD()
  await ev('window.__r45.allowRealPreview=false;1')
}

// ── 3. mocked flows (fake card; fetch guard) ──────────────────────────────────
console.log('— D4/D8 preview rate limit (iCode 5): message + manual retry, no auto-retry —')
await b.clearLog()
await b.q('preview', err('paperless_error', 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות', { iCode: 5 }))
await clickRow('FAKE', 3, 'paperless-issue-btn'); await sleep(900)
check('busy message shown', (await dtext())?.includes('פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות'))
check('manual "נסה שוב" button present, issue disabled/hidden', !!(await tid('paperless-retry-preview')) && !(await tid('paperless-confirm-issue')))
await b.shot(`preview-busy-${role}-${width}`)
await sleep(3000)
check('NO automatic retry (exactly 1 preview call after 3s)', JSON.stringify(await b.log()) === '["preview"]', JSON.stringify(await b.log()))
await b.q('preview', prevOk(3))
await clickD('paperless-retry-preview'); await sleep(900)
check('after the manual retry the preview + enabled issue button show', !!(await tid('paperless-preview-img')) && (await tid('paperless-confirm-issue'))?.dis === false)
await closeD()

console.log('— D8 issue errors: iCode 5 / 11 / other — nothing written to the row —')
await b.q('preview', prevOk(2))
await clickRow('FAKE', 2, 'paperless-issue-btn'); await sleep(900)
const e5 = 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות'
const e11 = 'שגיאת מספר הקצאה — יש לחדש את החיבור לחשבונית ישראל בפייפרלס'
const e7 = 'שגיאה מפייפרלס (קוד 7): הלקוח לא יכול להיות שולח'
for (const [code, msg] of [[5, e5], [11, e11], [7, e7]]) {
  await b.q('issue', err('paperless_error', msg, { iCode: code }))
  await clickD('paperless-confirm-issue'); await sleep(900)
  const t = await dtext()
  check(`iCode ${code} → "${msg}"`, t?.includes(msg), t)
  check('  retry button "נסה שוב להפיק" offered', (await tid('paperless-confirm-issue'))?.text.includes('נסה שוב להפיק'))
}
await b.shot(`issue-error-${role}-${width}`)
const ev2 = await getEvent(qa.FAKE[1])
check('DB: nothing written to the row (no number/date)', ev2.invoice_number === null && ev2.invoice_date === null && ev2.paperless_issue_status === null)
console.log('— ambiguous result → amber "לא ודאי" —')
await b.q('issue', err('unknown', 'תוצאת ההפקה אינה ודאית — ייתכן שהמסמך הופק בפייפרלס. לחץ "בדוק בפייפרלס" לפני כל פעולה נוספת.'))
await clickD('paperless-confirm-issue'); await sleep(900)
check('unknown block shown, issue button gone', !!(await tid('paperless-unknown')) && !(await tid('paperless-confirm-issue')))
await b.shot(`issue-unknown-${role}-${width}`)
await closeD()

console.log('— issue success screen (mocked response) —')
await b.q('preview', prevOk(1))
await clickRow('FAKE', 1, 'paperless-issue-btn'); await sleep(900)
const fakeClient = state().fakeClientId
await b.q('issue', ok({ invoice_number: '99301', invoice_date: todayJ, pdf_path: `${fakeClient}/99301.pdf`, pdf_message: null }))
await clickD('paperless-confirm-issue'); await sleep(1200)
const st = await dtext()
check('success: number + date + "לא נשלח ללקוח"', st?.includes('חשבון עסקה 99301 הופק בפייפרלס') && st.includes('המסמך לא נשלח ללקוח'), st)
check('buttons "הורד חשבון עסקה" and "דוח חיוב ללקוח"', !!(await tid('paperless-download')) && !!(await tid('paperless-report-btn')))
await b.shot(`issue-success-${role}-${width}`)
await clickD('paperless-download'); await sleep(2500)
const files = b.downloads()
check('download via a short-lived signed URL, file named "חשבון עסקה 99301 - <client>.pdf"', files.some((f) => f.startsWith('חשבון עסקה 99301 - ') && f.endsWith('.pdf')), JSON.stringify(files))
await ev(`window.__html=null;window.open=function(){return {document:{write:h=>{window.__html=h},close(){}}}};1`)
await clickD('paperless-report-btn'); await sleep(3000)
const html = await ev('window.__html')
check('"דוח חיוב ללקוח" opens the Repair 44 report with the new number', !!html && html.includes('99301') && html.includes('דוח חיוב'), html ? html.length : 'no html')
await closeD()

console.log('— success without a stored PDF → "הורד PDF מפייפרלס" —')
await b.q('preview', prevOk(3))
await clickRow('FAKE', 3, 'paperless-issue-btn'); await sleep(900)
await b.q('issue', ok({ invoice_number: '99302', invoice_date: todayJ, pdf_path: null, pdf_message: 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות' }))
await clickD('paperless-confirm-issue'); await sleep(1200)
check('amber note + "הורד PDF מפייפרלס"; number write not blocked', !!(await tid('paperless-pdf-missing')) && !!(await tid('paperless-fetch-pdf')))
await b.q('fetch_pdf', ok({ pdf_path: `${fakeClient}/99301.pdf` }))
await clickD('paperless-fetch-pdf'); await sleep(1200)
check('after fetching: "הורד חשבון עסקה" appears', !!(await tid('paperless-download')))
await closeD()

console.log('— D7 reconcile UI —')
await clickRow('UNK', 2, 'paperless-reconcile-btn'); await sleep(700)
check('reconcile dialog: explanation + "בדוק בפייפרלס"', !!(await tid('paperless-check')) && (await dtext())?.includes('בדיקת הפקה בפייפרלס'))
await b.shot(`reconcile-idle-${role}-${width}`)
await b.q('reconcile', ok({ matches: [], warning: 'ודא בפייפרלס שלא הופק מסמך לפני הפקה חוזרת' }))
await clickD('paperless-check'); await sleep(900)
check('0 matches: message + warning + "לא הופק מסמך" button', !!(await tid('paperless-no-match')) && (await dtext())?.includes('ודא בפייפרלס שלא הופק מסמך לפני הפקה חוזרת') && !!(await tid('paperless-mark-failed')))
await b.q('reconcile', ok({ status: 'failed', warning: 'ודא בפייפרלס שלא הופק מסמך לפני הפקה חוזרת' }))
await clickD('paperless-mark-failed'); await sleep(900)
check('marking failed closes the dialog', (await dlg('d=>1')) === null)
await clickRow('UNK', 2, 'paperless-reconcile-btn'); await sleep(500)
await b.q('reconcile', ok({ matches: [{ document_id: 'd1', number: '88101', date: todayJ, amount_agorot: 60000, vat_agorot: 10800, url: null }, { document_id: 'd2', number: '88102', date: todayJ, amount_agorot: 60000, vat_agorot: 10800, url: null }], warning: null }))
await clickD('paperless-check'); await sleep(900)
check('2 matches listed with "זה המסמך" each', (await dlg(`d=>d.querySelectorAll('[data-testid=paperless-confirm-match]').length`)) === 2)
await b.shot(`reconcile-2-${role}-${width}`)
await b.q('reconcile', ok({ invoice_number: '88101', invoice_date: todayJ, pdf_path: null, pdf_message: 'ה-PDF לא התקבל מפייפרלס' }))
await dlg(`d=>{d.querySelector('[data-testid=paperless-confirm-match]').click();return 1}`); await sleep(1100)
check('confirming a match shows the success screen', (await dtext())?.includes('חשבון עסקה 88101 הופק'))
await closeD()
await b.q('reconcile', err('paperless_error', e5, { iCode: 5 }))
await clickRow('UNK', 2, 'paperless-reconcile-btn'); await sleep(500)
await clickD('paperless-check'); await sleep(900)
check('reconcile rate-limited → Hebrew message, "בדוק" can be retried manually', (await dtext())?.includes(e5) && !!(await tid('paperless-check')))
await closeD()

console.log('— row actions: stored PDF + fetch-later —')
await clickRow('ISS', 2, 'paperless-pdf-btn'); await sleep(2500)
check('PDF icon downloads the stored file', b.downloads().filter((f) => f.startsWith('חשבון עסקה 99201 - ')).length >= 1, JSON.stringify(b.downloads()))
await b.clearLog()
await b.q('fetch_pdf', err('paperless_error', e5, { iCode: 5 }))
await clickRow('ISSNOPDF', 2, 'paperless-fetch-pdf-btn'); await sleep(1200)
check('"הורד PDF" row action: ONE call, Hebrew error inline on the row', JSON.stringify(await b.log()) === '["fetch_pdf"]' && (await ev(`document.body.innerText.includes(${JSON.stringify(e5)})`)), JSON.stringify(await b.log()))

console.log('— manual invoice-number entry unchanged —')
await inRow('MANUAL', 2, `tr=>{const i=tr.querySelector('input.h-7');i.focus();return document.activeElement===i}`)
await b.send('Input.insertText', { text: '55601' })
await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
await sleep(2500)
const man = await getEvent(qa.MANUAL[1])
check('typed number saved: billed, invoice_date set, paperless_* untouched', man.invoice_number === '55601' && man.status === 'billed' && !!man.invoice_date && man.paperless_issue_status === null, JSON.stringify(man))
check('row shows status חויב and the issue button is gone', await inRow('MANUAL', 2, `tr=>tr.innerText.includes('חויב') && !tr.querySelector('[data-testid=paperless-issue-btn]')`))

check('no horizontal page scroll at the end', await b.hscroll())
console.log('   log of function calls this session:', JSON.stringify(await b.log()))
console.log(fails === 0 ? `\nQA ${role}@${width}: ALL PASS` : `\nQA ${role}@${width}: ${fails} FAIL`)
b.close()
process.exit(fails ? 1 : 0)
