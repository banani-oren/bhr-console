// Repair 52 QA — LIVE UI in headless Chrome (app.banani-hr.com), throwaway [TEST-R52] users only.
// node scripts/r52/qa-ui.mjs   (run seed-ui.mjs first). Screenshots → %TEMP%/r52-qa, PDF → %TEMP%/r52-dl
import { readdirSync, rmSync, mkdirSync, existsSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { launch } from './cdp.mjs'
import { state, svc, check, done } from './lib.mjs'

const s = state()
const UI = s.users.ui
const BS = String.fromCharCode(92)
const DL = process.env.TEMP.split(BS).join('/') + '/r52-dl'
rmSync(DL, { recursive: true, force: true }); mkdirSync(DL, { recursive: true })
const files = () => (existsSync(DL) ? readdirSync(DL).filter((f) => f.endsWith('.pdf')) : [])
const waitFile = async (before, ms = 25000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const n = files().filter((f) => !before.includes(f)); if (n.length) return n[0]; await new Promise((r) => setTimeout(r, 300)) } return null }
const H = (t) => JSON.stringify(t)

// base-ui Select needs real pointer events (element.click() does not select an option)
const mouseClick = async (p, expr) => {
  const r = JSON.parse(await p.ev(`(()=>{const e=${expr};if(!e)return 'null';e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();return JSON.stringify({x:b.x+b.width/2,y:b.y+b.height/2})})()`))
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 })
  return true
}
const pick = async (p, idx, text) => {
  await mouseClick(p, `document.querySelectorAll('[data-testid=report-filters] [role=combobox]')[${idx}]`)
  await p.sleep(500)
  const ok = await mouseClick(p, `[...document.querySelectorAll('[role=option]')].find(x=>x.innerText.trim()===${H(text)})`)
  await p.sleep(500)
  const now = await p.ev(`document.querySelectorAll('[data-testid=report-filters] [role=combobox]')[${idx}].innerText.trim()`)
  return ok && now === text
}
const runReport = async (p, emp, month) => {
  check(`select עובד = ${emp}`, await pick(p, 0, emp))
  check(`select בחר חודש = ${month}`, await pick(p, 1, month))
  await p.clickText('הפק דוח'); await p.sleep(3500)
}
const rows = (p) => p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=admin-month-view] [data-testid=day-row]')].map(r=>({d:r.dataset.date,s:r.dataset.status,t:r.dataset.type,txt:r.cells[0].innerText.trim(),st:r.cells[1].innerText.trim()})))`).then(JSON.parse)

// ══ 1. ADMIN desktop 1440 ══
{
  const p = await launch('admin', 1440)
  await p.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.split('/').join(BS) })
  await p.nav('https://app.banani-hr.com/attendance', 6000); await p.closePopups(); await p.sleep(500)
  check('[1440] admin report filters intact (עובד, בחר חודש, מתאריך, עד תאריך, הפק דוח)',
    await p.ev(`(()=>{const t=document.querySelector('[data-testid=report-filters]')?.innerText||'';return ['עובד','בחר חודש','מתאריך','עד תאריך','הפק דוח'].every(x=>t.includes(x))})()`))
  // all employees, November → pair table ascending, date + name on every row
  check('pick כל העובדים', await pick(p, 0, 'כל העובדים'))
  check('pick נובמבר 2026', await pick(p, 1, 'נובמבר 2026'))
  await p.clickText('הפק דוח'); await p.sleep(4000)
  const pr = JSON.parse(await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=pair-report] tbody tr')].map(r=>({n:r.querySelector('[data-testid=report-name]')?.innerText.trim(),d:r.querySelector('[data-testid=report-date]')?.innerText.trim()})))`))
  const iso = (t) => { const m = /(\d\d)\/(\d\d)\/(\d{4})/.exec(t ?? ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : '' }
  check('all-employees pair table has rows', pr.length > 10, pr.length)
  check('all-employees table is ASCENDING by date', pr.every((r, i) => i === 0 || iso(r.d) >= iso(pr[i - 1].d)), pr.slice(0, 5))
  check('date AND name on EVERY row (no orphan rows)', pr.every((r) => r.n && r.n !== '' && iso(r.d) !== ''), pr.filter((r) => !r.n || !iso(r.d)).slice(0, 3))
  const twoPair = pr.filter((r) => r.n === UI.name && iso(r.d) === '2026-11-02')
  check('the two pairs of 02/11 both carry date + name', twoPair.length === 2, twoPair)
  await p.shot('01-admin-all-employees-1440')

  // single employee + November → month view
  await runReport(p, UI.name, 'נובמבר 2026')
  check('single employee + month → month view (not the pair table)', (await p.count('[data-testid=admin-month-view]')) === 1 && (await p.count('[data-testid=pair-report]')) === 0)
  let r = await rows(p)
  check('month view: 30 day rows', r.length === 30, r.length)
  check('month view: ascending 01/11 → 30/11', r[0]?.d === '2026-11-01' && r[29]?.d === '2026-11-30' && r.every((x, i) => i === 0 || x.d > r[i - 1].d))
  check('date + weekday on EVERY row', r.every((x) => /^(יום [א-ו]׳|שבת)\s+\d\d\/\d\d$/.test(x.txt)), r.filter((x) => !/^(יום [א-ו]׳|שבת)\s+\d\d\/\d\d$/.test(x.txt)).slice(0, 3))
  check('Fridays + Saturdays shown, greyed "שישי" / "שבת"', r.filter((x) => x.t === 'weekend').length === 8 && r.find((x) => x.d === '2026-11-06').st === 'שישי' && r.find((x) => x.d === '2026-11-14').st === 'שבת')
  check('Saturday entry 07/11 shows as reported', r.find((x) => x.d === '2026-11-07').s === 'present')
  check('15/11 (Sun) + 19/11 (Thu) are amber "אין דיווח"', ['2026-11-15', '2026-11-19'].every((d) => { const x = r.find((y) => y.d === d); return x.s === 'missing' && x.st === 'אין דיווח' }))
  check('10/11 open pair → "פתוח — חסרה יציאה" in red', r.find((x) => x.d === '2026-11-10').s === 'open_pair' && (await p.ev(`document.querySelector('[data-date="2026-11-10"] [data-testid=open-pair]')?.innerText`)) === 'פתוח — חסרה יציאה')
  check('02/11: two pairs stacked inside ONE day row + day total', (await p.ev(`document.querySelectorAll('[data-testid=admin-month-view] [data-date="2026-11-02"]').length`)) === 1 && (await p.ev(`document.querySelector('[data-date="2026-11-02"] [data-testid=day-total]')?.innerText`)) === 'סה״כ 8.25 ש׳')
  check('missing rows offer the absence picker + "הוסף דיווח" (admin)', (await p.ev(`!!document.querySelector('[data-date="2026-11-15"] [data-testid=absence-open]') && !!document.querySelector('[data-date="2026-11-15"] [data-testid=report-missing]')`)) === true)
  check('open-pair row keeps the existing admin pencil', (await p.ev(`!!document.querySelector('[data-date="2026-11-10"] button[title="ערוך"]')`)) === true)
  const tot = JSON.parse(await p.ev(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('[data-testid=admin-month-totals] [data-testid]')].map(e=>[e.dataset.testid,e.innerText])))`))
  check('totals bar: missing 3 (15, 19 + open-only 10/11), open 1, present 20 incl. the Saturday', tot['tot-missing'] === '3' && tot['tot-open'] === '1' && tot['tot-present'] === '20', tot)
  check('approval strip: "טרם נשלח לאישור" + send + PDF buttons', (await p.text('[data-testid=approval-status]')) === 'טרם נשלח לאישור' && (await p.count('[data-testid=request-approval-btn]')) === 1 && (await p.count('[data-testid=attendance-pdf-btn]')) === 1 && (await p.count('[data-testid=reopen-btn]')) === 0)
  check('[1440] no horizontal page scroll', await p.hscroll())
  check('[1440] RTL', (await p.ev(`getComputedStyle(document.querySelector('[data-testid=admin-month-view]')).direction`)) === 'rtl')
  check('no ₪ on the month view', (await p.ev(`document.querySelector('[data-testid=admin-month-view]').innerText.includes('₪')`)) === false)
  await p.shot('02-admin-month-view-1440')
  await p.ev(`window.scrollTo(0, 99999)`); await p.sleep(300); await p.shot('02b-admin-month-view-1440-bottom'); await p.ev(`window.scrollTo(0,0)`)

  // PDF before approval ("טרם אושר")
  let before = files()
  await p.clickTid('attendance-pdf-btn')
  const f0 = await waitFile(before)
  check('PDF downloads, file name "דוח נוכחות - <name> - 11-2026.pdf"', f0 === `דוח נוכחות - ${UI.name} - 11-2026.pdf`, f0)
  if (f0) { copyFileSync(`${DL}/${f0}`, `${DL}/before-approval.pdf`); rmSync(`${DL}/${f0}`) }

  // October: a holiday row (27/10, election day)
  await runReport(p, UI.name, 'אוקטובר 2026')
  r = await rows(p)
  const hol = r.find((x) => x.d === '2026-10-27')
  check('October month view shows the holiday row with its name (27/10)', hol?.t === 'holiday' && /יום הבחירות לכנסת/.test(hol?.st ?? ''), hol)
  check('October: 31 rows ascending', r.length === 31 && r[0].d === '2026-10-01')
  await p.shot('03-admin-october-holiday-1440')

  // 1024
  await runReport(p, UI.name, 'נובמבר 2026')
  await p.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false }); await p.sleep(1200)
  check('[1024] no horizontal page scroll (month view)', await p.hscroll())
  await p.shot('04-admin-month-view-1024')
  await p.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false }); await p.sleep(800)

  // request approval
  await p.clickTid('request-approval-btn'); await p.sleep(3000)
  check('request → strip shows "ממתין לאישור {name} מ-dd/MM"', /^ממתין לאישור .*נועה בדיקה מ-\d\d\/\d\d$/.test((await p.text('[data-testid=approval-status]')) ?? ''), await p.text('[data-testid=approval-status]'))
  check('request → success message, send button gone', /נשלח/.test((await p.text('[data-testid=approval-msg]')) ?? '') && (await p.count('[data-testid=request-approval-btn]')) === 0)
  await p.shot('05-admin-requested-1440')
  p.close()
}

// ══ 2. EMPLOYEE (recruiter) desktop 1440 ══
{
  const p = await launch('ui', 1440)
  await p.nav('https://app.banani-hr.com/', 6000)
  check('recruiter dashboard: banner "דוח הנוכחות של נובמבר 2026 ממתין לאישורך"', (await p.text('[data-testid=approval-banner]'))?.includes('דוח הנוכחות של נובמבר 2026 ממתין לאישורך'))
  check('dashboard attendance cards still there ("ימי נוכחות חסרים")', (await p.ev(`document.body.innerText.includes('ימי נוכחות חסרים')`)) === true)
  await p.shot('06-recruiter-dashboard-banner')
  await p.clickTid('approval-banner-link'); await p.sleep(4000)
  check('banner links to /attendance?month=2026-11', (await p.ev('location.pathname+location.search')) === '/attendance?month=2026-11')
  check('/attendance shows the banner too', (await p.count('[data-testid=approval-banner]')) === 1)
  check('month label = נובמבר 2026', (await p.text('[data-testid=month-label]')) === 'נובמבר 2026')
  check('requested past month is EDITABLE: "הוספת דיווח" shown, "פתוח להשלמה" note', (await p.count('[data-testid=add-report]')) === 1 && (await p.count('[data-testid=month-open-note]')) === 1)
  check('"החודש נסגר — לא ניתן לדווח" is NOT shown in a requested month', (await p.count('[data-testid=month-closed-note]')) === 0)
  check('approve button disabled while anything is missing', (await p.ev(`document.querySelector('[data-testid=approve-btn]').disabled`)) === true)
  check('approve button text "אני מאשר/ת את דוח הנוכחות של נובמבר 2026"', (await p.text('[data-testid=approve-btn]')) === 'אני מאשר/ת את דוח הנוכחות של נובמבר 2026')
  const bl = JSON.parse(await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=blocker-date]')].map(b=>b.innerText))`))
  check('blockers list exactly 10/11, 15/11, 19/11 (missing) + 10/11 (open)', JSON.stringify(bl) === JSON.stringify(['10/11', '15/11', '19/11', '10/11']), bl)
  await p.ev(`[...document.querySelectorAll('[data-testid=blocker-date]')].find(b=>b.innerText==='19/11').click()`); await p.sleep(900)
  check('clicking a blocker date jumps to (highlights) its row', (await p.ev(`document.querySelector('[data-date="2026-11-19"]').className.includes('ring-2')`)) === true)
  await p.ev('window.scrollTo(0,0)'); await p.sleep(200)
  await p.shot('07-recruiter-requested-1440')
  check('[1440] recruiter: no horizontal scroll', await p.hscroll())
  check('recruiter: no ₪ anywhere on /attendance', (await p.ev(`document.body.innerText.includes('₪')`)) === false)

  // 15/11 → חופש
  await p.ev(`document.querySelector('[data-date="2026-11-15"] [data-testid=absence-open]').click()`); await p.sleep(300)
  await p.ev(`document.querySelector('[data-date="2026-11-15"] [data-testid=absence-kind-vacation]').click()`)
  await p.ev(`document.querySelector('[data-date="2026-11-15"] [data-testid=absence-save]').click()`); await p.sleep(2500)
  check('15/11 marked חופש', (await p.ev(`document.querySelector('[data-date="2026-11-15"]').dataset.status`)) === 'absence:vacation')
  // 19/11 → מחלה with a note
  await p.ev(`document.querySelector('[data-date="2026-11-19"] [data-testid=absence-open]').click()`); await p.sleep(300)
  await p.ev(`document.querySelector('[data-date="2026-11-19"] [data-testid=absence-kind-sick]').click()`)
  await p.setInput('[data-date="2026-11-19"] [data-testid=absence-note]', 'חום — [TEST-R52]')
  await p.ev(`document.querySelector('[data-date="2026-11-19"] [data-testid=absence-save]').click()`); await p.sleep(2500)
  check('19/11 marked מחלה with its note', (await p.ev(`document.querySelector('[data-date="2026-11-19"]').dataset.status`)) === 'absence:sick' && (await p.ev(`document.querySelector('[data-date="2026-11-19"]').innerText.includes('חום')`)) === true)
  // fix the open pair 10/11
  await p.ev(`document.querySelector('[data-date="2026-11-10"] [data-testid=edit-pair]').click()`); await p.sleep(700)
  await p.setInput('[data-testid=report-out]', '17:00'); await p.sleep(100)
  await p.clickTid('report-save'); await p.sleep(3000)
  check('10/11 open pair fixed → present', (await p.ev(`document.querySelector('[data-date="2026-11-10"]').dataset.status`)) === 'present', await p.ev(`document.querySelector('[data-testid=report-error]')?.innerText`))
  check('approve button unlocked ("כל הימים הושלמו")', (await p.ev(`document.querySelector('[data-testid=approve-btn]').disabled`)) === false && (await p.count('[data-testid=approval-ready]')) === 1)
  await p.clickTid('approve-btn'); await p.sleep(400)
  check('confirmation step: "לאחר האישור לא ניתן יהיה לשנות את החודש"', (await p.text('[data-testid=approve-confirm]'))?.includes('לאחר האישור לא ניתן יהיה לשנות את החודש'))
  await p.shot('08-recruiter-confirm')
  await p.clickTid('approve-confirm-yes'); await p.sleep(3500)
  check('approved: "אושר ב-dd/MM/yyyy HH:mm" line', /אושר ב-\d\d\/\d\d\/\d{4} \d\d:\d\d/.test((await p.text('[data-testid=approved-line]')) ?? ''), await p.text('[data-testid=approved-line]'))
  check('after approval the month is read-only (no add / edit / absence controls)', (await p.count('[data-testid=add-report]')) === 0 && (await p.count('[data-testid=edit-pair]')) === 0 && (await p.count('[data-testid=absence-open]')) === 0 && (await p.count('[data-testid=absence-change]')) === 0)
  check('banner gone after approval', (await p.count('[data-testid=approval-banner]')) === 0)
  await p.shot('09-recruiter-approved')
  // older non-requested month stays closed
  await p.nav('https://app.banani-hr.com/attendance?month=2026-10', 4500)
  check('October (no request) stays read-only for her', (await p.count('[data-testid=add-report]')) === 0)
  // current month still editable
  await p.nav('https://app.banani-hr.com/attendance', 4500)
  check('current month (December) still editable', (await p.count('[data-testid=add-report]')) === 1)
  check('check-in card unchanged (סטטוס נוכחי + כניסה/יציאה button)', (await p.ev(`document.body.innerText.includes('סטטוס נוכחי') && [...document.querySelectorAll('button')].some(b=>/^(כניסה|יציאה)$/.test(b.innerText.trim()))`)) === true)
  p.close()
}

// ══ 3. ADMIN: approved → changed after approval → PDF → reopen; empty / error / loading ══
{
  const p = await launch('admin', 1440)
  await p.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.split('/').join(BS) })
  await p.nav('https://app.banani-hr.com/attendance', 6000); await p.closePopups(); await p.sleep(400)
  await runReport(p, UI.name, 'נובמבר 2026')
  check('admin sees "אושר ב-dd/MM/yyyy HH:mm" + "פתח מחדש לתיקון"', /^אושר ב-\d\d\/\d\d\/\d{4} \d\d:\d\d$/.test((await p.text('[data-testid=approval-status]')) ?? '') && (await p.count('[data-testid=reopen-btn]')) === 1)
  // PDF of the approved month
  let before = files()
  await p.clickTid('attendance-pdf-btn')
  const f1 = await waitFile(before)
  if (f1) { copyFileSync(`${DL}/${f1}`, `${DL}/approved.pdf`); rmSync(`${DL}/${f1}`) }
  check('approved-month PDF downloaded', !!f1, f1)
  // admin changes an absence → שונה אחרי אישור
  await p.ev(`document.querySelector('[data-date="2026-11-15"] [data-testid=absence-change]').click()`); await p.sleep(300)
  await p.ev(`document.querySelector('[data-date="2026-11-15"] [data-testid=absence-kind-unexcused]').click()`)
  await p.ev(`document.querySelector('[data-date="2026-11-15"] [data-testid=absence-save]').click()`); await p.sleep(3000)
  check('admin changed 15/11 → היעדרות ללא אישור', (await p.ev(`document.querySelector('[data-date="2026-11-15"]').dataset.status`)) === 'absence:unexcused')
  check('strip shows "שונה אחרי אישור"', (await p.text('[data-testid=changed-after-approval]')) === 'שונה אחרי אישור')
  await p.shot('10-admin-changed-after-approval')
  // reopen
  await p.clickTid('reopen-btn'); await p.sleep(3000)
  check('reopen → "ממתין לאישור …" again, flag cleared', /^ממתין לאישור/.test((await p.text('[data-testid=approval-status]')) ?? '') && (await p.count('[data-testid=changed-after-approval]')) === 0)
  await p.shot('11-admin-reopened')
  // empty: an employee with no reports in November
  await runReport(p, s.users.administration.name, 'נובמבר 2026')
  const er = await rows(p)
  check('empty month: 30 rows, all 22 workdays "אין דיווח"', er.length === 30 && er.filter((x) => x.s === 'missing').length === 22, er.filter((x) => x.s === 'missing').length)
  await p.shot('12-admin-empty-employee')
  // error + loading
  await p.inject('/rest/v1/attendance_absences'); await runReport(p, UI.name, 'אוקטובר 2026')
  check('error state: "שגיאה בטעינת הדוח — נסה שוב."', (await p.count('[data-testid=admin-month-error]')) === 1)
  await p.shot('13-admin-error')
  await p.inject(null, '/rest/v1/attendance_log', 3000)
  check('pick ספטמבר (not cached)', await pick(p, 1, 'ספטמבר 2026')); await p.clickText('הפק דוח'); await p.sleep(900)
  check('loading state: "טוען..."', (await p.count('[data-testid=month-loading]')) === 1)
  await p.shot('14-admin-loading')
  await p.inject(null); await p.sleep(3000)
  p.close()
}

// ══ 4. מנהלה (administration): report read-only + her own month view ══
{
  const p = await launch('administration', 1440)
  await p.nav('https://app.banani-hr.com/attendance', 6000); await p.closePopups(); await p.sleep(400)
  check('מנהלה /attendance: her own "הדיווחים שלי לפי חודש" + the report section', (await p.count('[data-testid=recruiter-attendance-month]')) === 1 && (await p.count('[data-testid=report-filters]')) === 1)
  await runReport(p, UI.name, 'נובמבר 2026')
  check('מנהלה month view: read-only (no send/reopen, no absence picker, PDF available)', (await p.count('[data-testid=request-approval-btn]')) === 0 && (await p.count('[data-testid=reopen-btn]')) === 0 && (await p.count('[data-testid=admin-month-view] [data-testid=absence-change]')) === 0 && (await p.count('[data-testid=attendance-pdf-btn]')) === 1)
  check('[1440] מנהלה no horizontal scroll', await p.hscroll())
  await p.shot('15-administration-1440')
  p.close()
}

// ══ 5. mobile 375 ══
{
  const p = await launch('ui', 375, { height: 812, mobile: true })
  await p.nav('https://app.banani-hr.com/m', 5000)
  check('/m landing: mobile banner + "היכנס/י מהמחשב כדי להשלים ולאשר"', (await p.text('[data-testid=approval-banner-mobile]'))?.includes('היכנס/י מהמחשב כדי להשלים ולאשר'))
  check('/m landing: no link to /attendance (no approval on mobile)', (await p.count('[data-testid=approval-banner-link]')) === 0)
  await p.shot('16-m-landing-375')
  await p.nav('https://app.banani-hr.com/m/attendance', 5000)
  check('/m/attendance: banner', (await p.count('[data-testid=approval-banner-mobile]')) === 1)
  check('/m/attendance: check-in/out flow unchanged (button present, no approve button)', (await p.ev(`[...document.querySelectorAll('button')].some(b=>/כניסה|יציאה/.test(b.innerText))`)) === true && (await p.count('[data-testid=approve-btn]')) === 0)
  check('[375] /m/attendance no horizontal scroll', await p.hscroll())
  check('[375] no ₪ for the recruiter on /m', (await p.ev(`document.body.innerText.includes('₪')`)) === false)
  await p.shot('17-m-attendance-375')
  p.close()
}
{
  const p = await launch('admin', 375, { height: 812, mobile: true })
  await p.nav('https://app.banani-hr.com/m', 7000)
  check('admin /m → /m/dashboard unchanged (no attendance banner)', (await p.ev('location.pathname')) === '/m/dashboard' && (await p.count('[data-testid=approval-banner-mobile]')) === 0)
  await p.shot('18-m-admin-dashboard-375')
  p.close()
}

// PDFs → PNG
for (const f of ['before-approval', 'approved']) {
  if (!existsSync(`${DL}/${f}.pdf`)) continue
  try { execFileSync('node', ['scripts/r46/raster.mjs', `${DL}/${f}.pdf`, `${DL}/${f}.png`], { stdio: 'inherit' }) } catch (e) { check('rasterize ' + f, false, e.message) }
}
const appr = (await svc.from('attendance_month_approvals').select('status').eq('profile_id', UI.id).eq('month', '2026-11-01').single()).data
check('DB: November back to requested after reopen', appr?.status === 'requested')
done()
