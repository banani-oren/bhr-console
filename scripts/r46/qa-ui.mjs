// Repair 46 — browser QA on the LIVE app (app.banani-hr.com) with throwaway [TEST-R46] users/data. Sending/issuing are mocked in the page.
import { writeFileSync } from 'node:fs'
import { launch, sleep, OUT } from './cdp.mjs'
import { svc, state, TAG } from './lib.mjs'

let fails = 0
const check = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + String(extra).slice(0, 300)}`) }
const s = state()
const adminId = s.users.admin.id
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const dmyToday = today.split('-').reverse().join('/')
const setConn = async (mode) => {
  await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
  if (mode === 'none') return
  await svc.from('ms_mail_connections').insert({ profile_id: adminId, ms_upn: 'oren@banani-hr.com', refresh_token_enc: 'QA-PLACEHOLDER', last_error: mode === 'broken' ? 'invalid_grant' : null })
}
const evId = (label, i = 0) => s.qa[label].ids[i]
const getEv = async (id) => (await svc.from('billing_events').select('*').eq('id', id).single()).data
const ROW = (label, n) => `[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${JSON.stringify(`${TAG} ${label} אירוע ${n}`)}))`
const rowHas = (label, n, tid) => `!!(${ROW(label, n)}?.querySelector('[data-testid="${tid}"]'))`
const rowClick = (label, n, tid) => `(()=>{const b=${ROW(label, n)}?.querySelector('[data-testid="${tid}"]');if(!b)return false;b.click();return true})()`
const rowDisabled = (label, n, tid) => `${ROW(label, n)}?.querySelector('[data-testid="${tid}"]')?.disabled`
const rowTitle = (label, n, tid) => `(()=>{const b=${ROW(label, n)}?.querySelector('[data-testid="${tid}"]');return b?.closest('span[title]')?.title ?? b?.title})()`
const st = (p, tid) => p.ev(`(()=>{const v=document.querySelector('[data-testid=${tid}]')?.getAttribute('aria-checked');return v==null?null:(v==='true'?'checked':'unchecked')})()`)

async function billingReports(p, clientId) {
  await p.nav(`https://app.banani-hr.com/billing-reports?client=${clientId}`, 4500)
  await p.closePopups()
  await p.wait(`document.querySelectorAll('tbody tr').length>0`, 10000)
}

console.log('═══ ADMIN @1440 — דוחות חיוב + release ═══')
{
  const p = await launch('admin', 1440)
  await setConn('connected')
  await billingReports(p, s.fakeClientId)
  await p.shot('br-1440')
  check('no horizontal page scroll @1440', await p.hscroll())
  check('issue button on an eligible row (ELIG #2), enabled', await p.ev(rowHas('ELIG', 2, 'paperless-issue-btn')) === true && await p.ev(rowDisabled('ELIG', 2, 'paperless-issue-btn')) === false)
  check('issued rows (VAR) show PDF + שלח ללקוח + בטל הפקה', await p.ev(rowHas('VAR', 1, 'paperless-pdf-btn')) && await p.ev(rowHas('VAR', 1, 'paperless-send-btn')) && await p.ev(rowHas('VAR', 1, 'paperless-release-btn')))
  check('unissued eligible row has NO send / release', !(await p.ev(rowHas('ELIG', 2, 'paperless-send-btn'))) && !(await p.ev(rowHas('ELIG', 2, 'paperless-release-btn'))))
  check('paid + issued row: release DISABLED with the paid reason', await p.ev(rowDisabled('PAID', 1, 'paperless-release-btn')) === true && (await p.ev(rowTitle('PAID', 1, 'paperless-release-btn'))) === 'לא ניתן לבטל הפקה של חיוב ששולם', await p.ev(rowTitle('PAID', 1, 'paperless-release-btn')))
  check('unknown row: בדוק + release; failed row: issue + release', await p.ev(rowHas('UNK', 1, 'paperless-reconcile-btn')) && await p.ev(rowHas('UNK', 1, 'paperless-release-btn')) && await p.ev(rowHas('FAILED', 1, 'paperless-release-btn')) && await p.ev(rowHas('FAILED', 1, 'paperless-issue-btn')))

  await p.ev(rowClick('UNK', 1, 'paperless-release-btn'))
  await p.wait(`!!document.querySelector('[data-testid=release-dialog]')`)
  check('dialog text + unknown warning', (await p.text('[data-testid=release-dialog]')).includes('הפעולה מנקה את מספר חשבון העסקה מהשורה ומשחררת אותה להפקה חוזרת. היא לא מבטלת דבר בפייפרלס.') && (await p.text('[data-testid=release-unknown-warning]')) === 'ודא בפייפרלס שלא הופק מסמך')
  check('submit disabled until the checkbox is ticked', await p.ev(`document.querySelector('[data-testid=release-submit]').disabled`) === true)
  check('RTL dialog', await p.ev(`document.querySelector('[data-testid=release-dialog]').getAttribute('dir')==='rtl'`))
  await p.shot('release-dialog')
  await p.ev(`document.querySelector('[data-testid=release-confirm]').click()`)
  check('checkbox label + submit enabled', (await p.text('[data-testid=release-dialog]')).includes('ביטלתי / מחקתי את המסמך בפייפרלס') && await p.ev(`document.querySelector('[data-testid=release-submit]').disabled`) === false)
  await p.ev(`document.querySelector('[data-testid=release-submit]').click()`)
  await p.wait(`!!document.querySelector('[data-testid=release-done]')`, 15000)
  check('released: success message', !!(await p.text('[data-testid=release-done]')))
  const ue = await getEv(evId('UNK'))
  check('DB: unknown cleared', ue.paperless_issue_status === null && ue.paperless_issue_error === null)
  await p.clickTid('release-close'); await sleep(1500)
  check('list refreshed: UNK now offers "הפק", no release button', await p.ev(rowHas('UNK', 1, 'paperless-issue-btn')) && !(await p.ev(rowHas('UNK', 1, 'paperless-release-btn'))))

  await p.ev(rowClick('REL', 1, 'paperless-release-btn'))
  await p.wait(`!!document.querySelector('[data-testid=release-dialog]')`)
  check('issued row: no unknown warning', (await p.count('[data-testid=release-unknown-warning]')) === 0)
  await p.ev(`document.querySelector('[data-testid=release-confirm]').click()`); await sleep(300)
  await p.ev(`document.querySelector('[data-testid=release-submit]').click()`)
  await p.wait(`!!document.querySelector('[data-testid=release-done]')`, 15000)
  const re = await getEv(evId('REL'))
  check('DB: REL number cleared, status to_bill/pending, sent flags cleared', re.invoice_number === null && re.invoice_date === null && re.invoice_sent === false && ['to_bill', 'pending'].includes(re.status), JSON.stringify(re).slice(0, 200))
  const moved = await svc.storage.from('paperless-invoices').list(`released/${s.fakeClientId}`)
  check('PDF moved (not deleted) to released/<client>/86301-<ts>.pdf', (moved.data ?? []).some((o) => o.name.startsWith('86301-')), JSON.stringify(moved.data?.map((o) => o.name)))
  check('original path empty', !!(await svc.storage.from('paperless-invoices').download(`${s.fakeClientId}/86301.pdf`)).error)
  await p.clickTid('release-close')
  await p.close()
}

console.log('═══ ADMIN @1440 — send dialog ═══')
{
  const p = await launch('admin', 1440)
  await setConn('none')
  await billingReports(p, s.fakeClientId)
  await p.ev(rowClick('VAR', 1, 'paperless-send-btn'))
  await p.wait(`!!document.querySelector('[data-testid=send-dialog]') && !document.querySelector('[data-testid=send-loading]')`, 15000)
  check('not connected: banner + connect button, send disabled', (await p.text('[data-testid=send-not-connected]') ?? '').includes('אאוטלוק לא מחובר') && await p.ev(`document.querySelector('[data-testid=send-submit]').disabled`) === true)
  await p.shot('send-not-connected')
  await p.clickTid('outlook-connect-btn'); await sleep(2500)
  check('connect button calls ms-oauth-start (stubbed URL) and navigates', (await p.ev('location.pathname + location.search')) === '/profile?qa_stub=1', await p.ev('location.href'))
  await setConn('connected')
  await billingReports(p, s.fakeClientId)
  await p.ev(rowClick('VAR', 1, 'paperless-send-btn'))
  await p.wait(`!!document.querySelector('[data-testid=send-recipients]')`, 15000); await sleep(500)
  const chips = JSON.parse(await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=send-chip]')].map(c=>c.innerText.trim()))`))
  check('recipients prefilled (split, de-duped)', chips.length === 2 && chips[0] === 'test-r46-client@example.com' && chips[1] === 'second-r46@example.com', JSON.stringify(chips))
  check('subject + attachment names', (await p.text('[data-testid=send-subject]')) === 'BANANI HR | חשבון עסקה 86101' && (await p.text('[data-testid=send-attachments]')).includes('חשבון עסקה 86101 - BANANI HR.pdf') && (await p.text('[data-testid=send-attachments]')).includes('דוח חיוב - 86101.pdf'))
  const bodyA = await p.ev(`document.querySelector('[data-testid=send-body]').value`)
  check('variant A, first name', bodyA.startsWith('היי דנה,\n\nמצורפים חשבון עסקה מספר 86101 ודוח חיוב מפורט עבור תהליך הגיוס למשרת ') && bodyA.includes('התחלנו לעבוד, ואעדכן אותך בהתקדמות.'), bodyA.slice(0, 120))
  check('upsell checked by default with option 1', (await st(p, 'send-upsell-check')) === 'checked' && bodyA.includes('אם יש עוד משרות שאתם מתכננים לפתוח בתקופה הקרובה'), await st(p, 'send-upsell-check'))
  await p.shot('send-A')
  await p.ev(`document.querySelectorAll('[data-testid=send-chip-remove]')[1].click()`); await sleep(200)
  check('chip removed', (await p.count('[data-testid=send-chip]')) === 1)
  await p.setInput('[data-testid=send-add-input]', 'bad address'); await p.clickTid('send-add-btn'); await sleep(200)
  check('invalid address → inline error', !!(await p.text('[data-testid=send-add-error]')) && (await p.count('[data-testid=send-chip]')) === 1)
  await p.setInput('[data-testid=send-add-input]', 'extra-r46@example.com'); await p.clickTid('send-add-btn'); await sleep(200)
  check('valid address added', (await p.count('[data-testid=send-chip]')) === 2)
  await p.ev(`document.querySelectorAll('[data-testid=send-chip-remove]').forEach(b=>b.click())`); await sleep(300)
  check('empty recipients: message + send disabled', !!(await p.text('[data-testid=send-no-recipients]')) && await p.ev(`document.querySelector('[data-testid=send-submit]').disabled`) === true)
  await p.setInput('[data-testid=send-add-input]', 'one-r46@example.com'); await p.clickTid('send-add-btn')
  await p.clickTid('send-upsell-training'); await sleep(200)
  const b2 = await p.ev(`document.querySelector('[data-testid=send-body]').value`)
  check('option 2 text inserted, option 1 gone', b2.includes('מעבר לגיוס, אני מעביר הדרכות') && !b2.includes('אם יש עוד משרות שאתם'))
  await p.ev(`document.querySelector('[data-testid=send-upsell-check]').click()`); await sleep(250)
  const noUp = await p.ev(`document.querySelector('[data-testid=send-body]').value`)
  check('unchecked: nothing inserted, no empty line left', !noUp.includes('מעבר לגיוס') && !/\n\n\n/.test(noUp) && noUp.includes('בהתקדמות.\n\nאם יש שאלה'), JSON.stringify(noUp.slice(0, 260)))
  await p.ev(`document.querySelector('[data-testid=send-upsell-check]').click()`); await sleep(150)
  await p.setInput('[data-testid=send-body]', 'ערוך ידנית [TEST-R46]\n\nשורה'); await sleep(200)
  await p.ev(`document.querySelector('[data-testid=send-upsell-check]').click()`); await sleep(200)
  check('hand edit survives a toggle; reset link offered', (await p.ev(`document.querySelector('[data-testid=send-body]').value`)).startsWith('ערוך ידנית') && !!(await p.text('[data-testid=send-reset-body]')))
  await p.clickTid('send-reset-body'); await sleep(200)
  check('reset regenerates the text', (await p.ev(`document.querySelector('[data-testid=send-body]').value`)).startsWith('היי דנה,'))
  await p.q('send-billing-email', { json: { ok: false, code: 'send_failed', error: 'השליחה נכשלה — המייל לא נשלח ושום דבר לא סומן בשורה' } })
  await p.clickTid('send-submit')
  await p.wait(`!!document.querySelector('[data-testid=send-error]')`, 20000)
  check('failure: Hebrew error, dialog open, send re-enabled, nothing marked', (await p.text('[data-testid=send-error]')).includes('השליחה נכשלה') && await p.ev(`document.querySelector('[data-testid=send-submit]').disabled`) === false && (await getEv(evId('VAR', 0))).invoice_sent === false)
  await p.shot('send-failure')
  await p.clearReqs()
  await p.q('send-billing-email', { json: { ok: true, sent: true, marked: true, send_date: today, to: ['one-r46@example.com'] } })
  await p.clickTid('send-submit')
  await p.wait(`!!document.querySelector('[data-testid=send-done]')`, 20000)
  check('success: "נשלח" shown', (await p.text('[data-testid=send-done]')).includes('נשלח'))
  const sent = (await p.reqs('send-billing-email'))[0].body
  check('request body: event, recipients, body, upsell, report PDF; no subject', sent.event_id === evId('VAR', 0) && sent.to.join() === 'one-r46@example.com' && sent.body.startsWith('היי דנה,') && sent.upsell_key === null && !('subject' in sent) && typeof sent.report_pdf_b64 === 'string', JSON.stringify(Object.keys(sent)))
  const pdf = Buffer.from(sent.report_pdf_b64, 'base64')
  check('browser-generated report is a real PDF < 2 MB', pdf.subarray(0, 5).toString() === '%PDF-' && pdf.length < 2 * 1024 * 1024 && pdf.length > 5000, pdf.length)
  writeFileSync(`${OUT}/browser-report.pdf`, pdf)
  await p.shot('send-done')
  await p.clickTid('send-close')
  await p.close()
}

console.log('═══ variants B/C, "נשלח כבר", 60-day rule ═══')
{
  const p = await launch('admin', 1440)
  await setConn('connected')
  await billingReports(p, s.fakeClientId)
  const open = async (label, n) => { await p.ev(rowClick(label, n, 'paperless-send-btn')); await p.wait(`!!document.querySelector('[data-testid=send-recipients]')`, 15000); await sleep(600) }
  const body = () => p.ev(`document.querySelector('[data-testid=send-body]').value`)
  const closeSend = async () => { await p.clickTid('send-close'); await sleep(400) }
  await open('VAR', 2)
  let b = await body()
  check('2nd event → variant B', b.includes('איך הולך עם') && b.includes('אשמח לשמוע איך עוברת הקליטה לתפקיד.') && !b.includes('החלק האחרון'), b.slice(0, 200))
  await closeSend()
  await open('VAR', 3)
  b = await body()
  check('3rd event (last split) → variant C', b.includes('עבור החלק האחרון של תהליך הגיוס.') && b.includes('ואיך משתלבים בצוות.'), b.slice(0, 200))
  await p.shot('send-C')
  await closeSend()
  const { data: logRow } = await svc.from('billing_event_emails').insert({ billing_event_id: evId('VAR', 0), client_id: s.fakeClientId, to_emails: ['x@y.zz'], subject: 's', body: `${TAG} b`, upsell_key: 'jobs', graph_status: 'sent', sent_at: new Date(Date.now() - 10 * 86400000).toISOString() }).select('id').single()
  await open('VAR', 2)
  check('upsell sent 10 days ago → unchecked by default', (await st(p, 'send-upsell-check')) === 'unchecked', await st(p, 'send-upsell-check'))
  await p.ev(`document.querySelector('[data-testid=send-upsell-check]').click()`); await sleep(300)
  check('  ticked → default option is the one NOT used last (הדרכות)', await p.ev(`document.querySelector('[data-testid=send-upsell-training]').checked`) === true)
  check('no "נשלח כבר" for an event never sent (#3 of VAR)', (await p.count('[data-testid=send-already-sent]')) === 0)
  await closeSend()
  await open('VAR', 1)
  const al = await p.text('[data-testid=send-already-sent]')
  check('"נשלח כבר ב־dd/MM/yyyy" for the sent event', (al ?? '').startsWith('נשלח כבר ב־') && /\d\d\/\d\d\/\d{4}/.test(al), al)
  await closeSend()
  await svc.from('billing_event_emails').update({ sent_at: new Date(Date.now() - 61 * 86400000).toISOString() }).eq('id', logRow.id)
  await open('VAR', 3)
  check('upsell 61 days ago → checked again', (await st(p, 'send-upsell-check')) === 'checked')
  await closeSend()
  await svc.from('billing_event_emails').delete().eq('id', logRow.id)
  await p.close()
}

console.log('═══ ADMIN — the deal dialog (Part A) ═══')
{
  const p = await launch('admin', 1440)
  await setConn('connected')
  await billingReports(p, s.fakeClientId)
  await p.ev(`${ROW('ELIG', 2)}.querySelector('[data-testid=open-deal-link]').click()`)
  await p.wait(`document.querySelectorAll('[role=dialog] [data-testid=paperless-actions]').length>0`, 15000)
  await sleep(800)
  const inDlg = (sel) => `document.querySelectorAll('[role=dialog] ${sel}')`
  check('deal dialog: "הפק" per billing event (3)', (await p.ev(`${inDlg('[data-testid=paperless-issue-btn]')}.length`)) === 3)
  check('  all enabled for the eligible deal', await p.ev(`[...${inDlg('[data-testid=paperless-issue-btn]')}].every(b=>!b.disabled)`))
  await p.ev(`${inDlg('[data-testid=paperless-issue-btn]')}[1].scrollIntoView({block:'center'})`); await sleep(400)
  await p.shot('deal-dialog')
  check('RTL dialog; billing section present', await p.ev(`document.querySelector('[role=dialog]').getAttribute('dir')==='rtl'`) && (await p.text('[role=dialog]')).includes('חיובים ותשלומים'))
  await p.q('paperless-invoice',
    { json: { ok: true, preview_url: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="%23eee"/><text x="20" y="100">QA preview</text></svg>', expected_number: '86999', item_line: 'גיוס · משרה 1572 · מועמד 92966 · 30%', amount_agorot: 60000, vat_agorot: 10800 } },
    { json: { ok: true, invoice_number: '86999', invoice_date: today, pdf_path: `${s.fakeClientId}/86101.pdf`, pdf_message: null } })
  const beforeEv = await p.ev(`performance.getEntriesByType('resource').filter(r=>r.name.includes('billing_events')).length`)
  await p.ev(`${inDlg('[data-testid=paperless-issue-btn]')}[1].click()`)
  await p.wait(`!!document.querySelector('[data-testid=paperless-confirm-issue]') && !document.querySelector('[data-testid=paperless-confirm-issue]').disabled`, 15000)
  check('same PaperlessIssueDialog: expected number', (await p.text('[data-testid=paperless-expected-number]') ?? '').includes('86999'))
  await p.clickTid('paperless-confirm-issue')
  await p.wait(`!!document.querySelector('[data-testid=paperless-success]')`, 15000)
  check('success step: "שלח ללקוח" present', (await p.count('[data-testid=paperless-send-to-client]')) === 1)
  await p.shot('issue-success')
  const afterEv = await p.ev(`performance.getEntriesByType('resource').filter(r=>r.name.includes('billing_events')).length`)
  check('after issue both views refetch billing_events', afterEv >= beforeEv + 2, `${beforeEv}→${afterEv}`)
  await p.clickTid('paperless-send-to-client')
  await p.wait(`!!document.querySelector('[data-testid=send-recipients]')`, 15000)
  check('"שלח ללקוח" opens the send dialog for 86999', (await p.text('[data-testid=send-subject]')) === 'BANANI HR | חשבון עסקה 86999')
  await p.clickTid('send-close')
  await p.close()
}
{
  const p = await launch('admin', 1440)
  await billingReports(p, s.unlinkedClientId)
  const reason = 'יש לקשר את הלקוח לפייפרלס (עמוד הלקוחות)'
  check('unlinked client: issue disabled with the exact reason', await p.ev(rowDisabled('UNLINK', 2, 'paperless-issue-btn')) === true && (await p.ev(rowTitle('UNLINK', 2, 'paperless-issue-btn'))) === reason, await p.ev(rowTitle('UNLINK', 2, 'paperless-issue-btn')))
  await p.ev(`${ROW('UNLINK', 2)}.querySelector('[data-testid=open-deal-link]').click()`)
  await p.wait(`document.querySelectorAll('[role=dialog] [data-testid=paperless-issue-btn]').length>0`, 15000)
  check('same reason inside the deal dialog', await p.ev(`document.querySelector('[role=dialog] [data-testid=paperless-issue-btn]').disabled`) === true && (await p.ev(`(()=>{const b=document.querySelector('[role=dialog] [data-testid=paperless-issue-btn]');return b.closest('span[title]')?.title ?? b.title})()`)) === reason)
  await p.close()
}

console.log('═══ ADMIN @1024 ═══')
{
  const p = await launch('admin', 1024)
  await setConn('connected')
  await billingReports(p, s.fakeClientId)
  await p.shot('br-1024')
  check('דוחות חיוב: no horizontal PAGE scroll @1024', await p.hscroll())
  await p.ev(rowClick('VAR', 2, 'paperless-send-btn'))
  await p.wait(`!!document.querySelector('[data-testid=send-recipients]')`, 15000); await sleep(500)
  await p.shot('send-1024')
  check('send dialog fits @1024', await p.ev(`(()=>{const r=document.querySelector('[data-testid=send-dialog]').getBoundingClientRect();return r.left>=0&&r.right<=window.innerWidth})()`) && await p.hscroll())
  await p.clickTid('send-close')
  await p.nav('https://app.banani-hr.com/profile', 3500)
  check('Profile @1024: no horizontal page scroll', await p.hscroll())
  await p.close()
}

console.log('═══ Profile — Outlook section ═══')
{
  const p = await launch('admin', 1440)
  const prof = async (q = '') => { await p.nav('https://app.banani-hr.com/profile' + q, 3500); await p.wait(`!!document.querySelector('[data-testid=outlook-status]')`, 10000) }
  await setConn('none'); await prof()
  check('not connected', (await p.text('[data-testid=outlook-status]')) === 'לא מחובר' && (await p.text('[data-testid=outlook-connect-btn]')) === 'חבר את אאוטלוק')
  await p.shot('profile-none')
  await setConn('connected'); await prof()
  check('connected: text + "חבר מחדש"', (await p.text('[data-testid=outlook-status]')) === `מחובר כ־oren@banani-hr.com מתאריך ${dmyToday}` && (await p.text('[data-testid=outlook-connect-btn]')) === 'חבר מחדש', await p.text('[data-testid=outlook-status]'))
  await p.shot('profile-connected')
  await setConn('broken'); await prof()
  check('broken: reconnect text', (await p.text('[data-testid=outlook-status]')) === 'החיבור לאאוטלוק פג — יש לחבר מחדש')
  await prof('?outlook=connected')
  check('?outlook=connected → banner, param removed', (await p.text('[data-testid=outlook-banner]')) === 'אאוטלוק חובר בהצלחה' && !(await p.ev('location.search')).includes('outlook'), await p.text('[data-testid=outlook-banner]'))
  await prof('?outlook=error&reason=wrong_account')
  check('?outlook=error&reason=wrong_account → Hebrew error', (await p.text('[data-testid=outlook-banner]') ?? '').includes('oren@banani-hr.com'), await p.text('[data-testid=outlook-banner]'))
  await p.shot('profile-error-banner')
  await p.close()
}

console.log('═══ ROLES: מנהלה + recruiter see none of it ═══')
for (const role of ['administration', 'recruiter']) {
  const p = await launch(role, 1440)
  if (role === 'administration') {
    await billingReports(p, s.fakeClientId)
    check('מנהלה: דוחות חיוב shows NO paperless actions', (await p.count('[data-testid=paperless-actions]')) === 0 && (await p.count('[data-testid=paperless-issue-btn]')) === 0)
    await p.ev(`${ROW('ELIG', 2)}.querySelector('[data-testid=open-deal-link]')?.click()`)
    await p.wait(`!!document.querySelector('[role=dialog]')`, 15000); await sleep(1500)
    check('מנהלה: deal dialog shows NO paperless actions', (await p.count('[role=dialog] [data-testid=paperless-actions]')) === 0)
  }
  await p.nav('https://app.banani-hr.com/profile', 3500)
  check(`${role}: Profile has no "חיבור לאאוטלוק"`, (await p.count('[data-testid=outlook-section]')) === 0 && !(await p.text('body')).includes('חיבור לאאוטלוק'))
  await p.close()
}
await setConn('none')
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exit(fails ? 1 : 0)
