// Repair 53 QA — LIVE UI in headless Chrome (app.banani-hr.com), throwaway [TEST-R53] users only.
// node scripts/r53/qa-ui.mjs   (run seed.mjs first). Screenshots → %TEMP%/r53-qa, PDFs → %TEMP%/r53-dl
import { readdirSync, rmSync, mkdirSync, existsSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { launch } from './cdp.mjs'
import { state, check, done, todayJ } from './lib.mjs'

const s = state()
const UI = s.users.ui
const NM = s.users.nomodel
const BS = String.fromCharCode(92)
const DL = process.env.TEMP.split(BS).join('/') + '/r53-dl'
rmSync(DL, { recursive: true, force: true }); mkdirSync(DL, { recursive: true })
const files = () => (existsSync(DL) ? readdirSync(DL).filter((f) => f.endsWith('.pdf')) : [])
const waitFile = async (before, ms = 25000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const n = files().filter((f) => !before.includes(f)); if (n.length) return n[0]; await new Promise((r) => setTimeout(r, 300)) } return null }
const H = (t) => JSON.stringify(t)
const today = todayJ()
const curKey = today.slice(0, 7)
const HE = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
const curLabel = `${HE[+curKey.slice(5, 7) - 1]} ${curKey.slice(0, 4)}`
const daysInCur = new Date(Date.UTC(+curKey.slice(0, 4), +curKey.slice(5, 7), 0)).getUTCDate()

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
const setDates = async (p, from, to) => {
  await p.ev(`(()=>{const i=[...document.querySelectorAll('[data-testid=report-filters] input[type=date]')];const set=(el,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))};set(i[0],${H(from)});set(i[1],${H(to)});return 1})()`)
  await p.sleep(300)
}
const run = async (p) => { await p.clickText('הפק דוח'); await p.sleep(4500) }
const blocks = (p) => p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=admin-month-view]')].map(b=>({title:b.querySelector('[data-testid=approval-strip] .font-semibold')?.innerText.trim(),rows:[...b.querySelectorAll('[data-testid=day-row]')].map(r=>({d:r.dataset.date,s:r.dataset.status,t:r.dataset.type,st:r.cells[1].innerText.trim()})),range:b.querySelector('[data-testid=range-note]')?.innerText.trim()??null,missing:b.querySelector('[data-testid=tot-missing]')?.innerText})))`).then(JSON.parse)
const bonusOf = (p, scope = 'document') => p.ev(`(()=>{const b=${scope}.querySelector('[data-testid=month-bonus]');if(!b)return null;const t=(id)=>b.querySelector('[data-testid='+id+']')?.innerText.trim()??null;return JSON.stringify({text:b.innerText,total:t('month-bonus-total'),tier:t('month-bonus-tier'),ids:[...b.querySelectorAll('[data-testid]')].map(e=>e.dataset.testid).join(),bonus:t('month-bonus-amount'),sofar:!!b.querySelector('[data-testid=month-bonus-sofar]'),empty:t('month-bonus-empty'),nomodel:t('month-bonus-no-model'),asof:t('month-bonus-asof'),deals:[...b.querySelectorAll('[data-testid=month-bonus-deal]')].map(x=>x.innerText.trim())})})()`).then((x) => (x ? JSON.parse(x) : null))
const ils = (n) => new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n)
const dealLine = (tag, num) => `[TEST-R53] לקוח ${tag} · משרה ${num} משרת בדיקה ${tag} · מועמד ${tag}`
const overlap = (p) => p.ev(`(()=>{const f=document.querySelector('[data-testid=report-filters] .grid');const els=[...f.children].map(c=>c.querySelector('[role=combobox],input,button')??c);const r=els.map(e=>e.getBoundingClientRect());const bad=[];for(let i=0;i<r.length;i++)for(let j=i+1;j<r.length;j++){const a=r[i],b=r[j];if(a.left<b.right-0.5&&b.left<a.right-0.5&&a.top<b.bottom-0.5&&b.top<a.bottom-0.5)bad.push([i,j])}const cell=[...f.children].map((c,i)=>{const e=els[i].getBoundingClientRect(),cr=c.getBoundingClientRect();return e.left>=cr.left-0.5&&e.right<=cr.right+0.5});return JSON.stringify({bad,inside:cell.every(Boolean),cell})})()`).then(JSON.parse)

// ══ 1. ADMIN 1440 ══
{
  const p = await launch('admin', 1440)
  await p.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.split('/').join(BS) })
  await p.nav('https://app.banani-hr.com/attendance', 6000); await p.closePopups(); await p.sleep(500)
  check('[1440] report filters intact (עובד, בחר חודש, מתאריך, עד תאריך, הפק דוח)', await p.ev(`(()=>{const t=document.querySelector('[data-testid=report-filters]')?.innerText||'';return ['עובד','בחר חודש','מתאריך','עד תאריך','הפק דוח'].every(x=>t.includes(x))})()`))

  // כל העובדים → pair table unchanged
  check('pick כל העובדים', await pick(p, 0, 'כל העובדים'))
  check('pick נובמבר 2026', await pick(p, 1, 'נובמבר 2026'))
  await run(p)
  check('כל העובדים → the pair table (unchanged), no month view', (await p.count('[data-testid=pair-report]')) === 1 && (await p.count('[data-testid=admin-month-view]')) === 0 && (await p.count('[data-testid=pair-report] [data-testid=report-name]')) > 10)
  check('pair table headers unchanged', (await p.ev(`[...document.querySelectorAll('[data-testid=pair-report] th')].map(t=>t.innerText.trim()).join('|')`)) === 'שם עובד|תאריך|כניסה|יציאה|שעות|תיאור|פעולות')

  // long name: no overlap at 1440
  check(`pick the long-named employee`, await pick(p, 0, UI.name))
  const o1440 = await overlap(p)
  check('[1440] filter row: no overlapping controls, each inside its cell', o1440.bad.length === 0 && o1440.inside, o1440)
  check('[1440] employee select carries the full name as a title tooltip', (await p.ev(`document.querySelector('[data-testid=report-employee-trigger]').title`)) === UI.name)
  await p.shot('01-filters-long-name-1440')

  // 5b.1 default month (current) for one employee
  check(`pick ${curLabel}`, await pick(p, 1, curLabel))
  await run(p)
  let b = await blocks(p)
  check('default month: ONE day-by-day block', b.length === 1 && (await p.count('[data-testid=pair-report]')) === 0, b.length)
  check(`default month: every day 1..${daysInCur} incl. weekends`, b[0]?.rows.length === daysInCur && b[0].rows.filter((r) => r.t === 'weekend').length >= 8, b[0]?.rows.length)
  const curMissing = b[0].rows.filter((r) => r.s === 'missing')
  check('default month: missing workdays read "אין דיווח — יש לבחור סיבה" + picker', curMissing.length > 0 && curMissing.every((r) => r.st === 'אין דיווח — יש לבחור סיבה'), curMissing)
  check('default month: the picker is on the missing row', (await p.ev(`!!document.querySelector('[data-date="${curMissing[0]?.d}"] [data-testid=absence-open]')`)) === true)
  check('approval button DISABLED for the current month', (await p.ev(`document.querySelector('[data-testid=request-approval-btn]')?.disabled`)) === true)
  check('…with tooltip "ניתן לשלוח לאישור רק חודש שהסתיים"', (await p.ev(`document.querySelector('[data-testid=request-approval-wrap]')?.title`)) === 'ניתן לשלוח לאישור רק חודש שהסתיים')
  let bo = await bonusOf(p)
  check('current month bonus: "בונוס החודש (לידיעה)" + "עד כה"', bo?.text.includes('בונוס החודש (לידיעה)') && bo.sofar, bo)
  check(`current month bonus: no total / tier, bonus ${ils(0)}, deal D`, bo?.total === null && bo.tier === null && bo.bonus === ils(0) && bo.deals.length === 1 && bo.deals[0] === dealLine('D', '5304'), bo)
  await p.shot('02-admin-default-month-1440')

  // November (ended): bonus = /bonuses, missing 15 + 19 with the mandatory text, request enabled
  check('pick נובמבר 2026', await pick(p, 1, 'נובמבר 2026'))
  await run(p)
  b = await blocks(p)
  check('November: 30 rows ascending', b.length === 1 && b[0].rows.length === 30 && b[0].rows[0].d === '2026-11-01' && b[0].rows[29].d === '2026-11-30')
  check('November: 15/11 + 19/11 → "אין דיווח — יש לבחור סיבה"', ['2026-11-15', '2026-11-19'].every((d) => { const r = b[0].rows.find((x) => x.d === d); return r.s === 'missing' && r.st === 'אין דיווח — יש לבחור סיבה' }))
  check('November: Fri/Sat rows greyed and present', b[0].rows.filter((r) => r.t === 'weekend').length === 8)
  bo = await bonusOf(p)
  check(`November bonus: bonus ${ils(1000)}, only deal A, no "עד כה"; no נספר לבונוס / מדרגה`, bo?.total === null && bo.tier === null && !/נספר לבונוס|מדרגה|20,000|10,000/.test(bo.text) && bo.ids === 'month-bonus-amount,month-bonus-deals,month-bonus-deal,month-bonus-asof' && bo.bonus === ils(1000) && bo.deals.length === 1 && bo.deals[0] === dealLine('A', '5301') && !bo.sofar, bo)
  check('bonus block: "חושב נכון ל-" + not part of the approval', /חושב נכון ל-\d\d\/\d\d\/\d{4} \d\d:\d\d/.test(bo?.asof ?? ''))
  check('bonus block: no per-deal amount (₪6,000 / ₪14,000 / ₪4,500 absent)', !/6,000|14,000|4,500|10,500/.test(bo?.text ?? ''), bo?.text)
  check('approval button ENABLED for an ended month', (await p.ev(`document.querySelector('[data-testid=request-approval-btn]')?.disabled`)) === false && (await p.ev(`document.querySelector('[data-testid=request-approval-wrap]')?.title`)) === '')
  check('[1440] no horizontal page scroll', await p.hscroll())
  check('[1440] RTL month view', (await p.ev(`getComputedStyle(document.querySelector('[data-testid=admin-month-view]')).direction`)) === 'rtl')
  await p.shot('03-admin-november-1440')
  await p.ev(`document.querySelector('[data-testid=month-bonus]').scrollIntoView({block:'center'})`); await p.sleep(300); await p.shot('03b-admin-november-bonus-1440'); await p.ev('window.scrollTo(0,0)')

  // PDF (before approval)
  let before = files()
  await p.clickTid('attendance-pdf-btn')
  const f0 = await waitFile(before)
  check('PDF downloads', !!f0, f0)
  if (f0) { copyFileSync(`${DL}/${f0}`, `${DL}/november.pdf`); rmSync(`${DL}/${f0}`) }

  // 5b.2 mid-month range
  await setDates(p, '2026-11-10', '2026-11-20'); await run(p)
  b = await blocks(p)
  check('mid-month range 10/11–20/11: one block, 11 rows', b.length === 1 && b[0].rows.length === 11 && b[0].rows[0].d === '2026-11-10' && b[0].rows[10].d === '2026-11-20', b.map((x) => x.rows.length))
  check('mid-month: weekends + empty days shown, 15/11 + 19/11 with the mandatory text', b[0].rows.filter((r) => r.t === 'weekend').length === 3 && b[0].rows.filter((r) => r.st === 'אין דיווח — יש לבחור סיבה').length === 2)
  check('mid-month: note "הסיכומים, האישור וה-PDF מתייחסים לחודש כולו" + whole-month totals', b[0].range?.includes('10/11–20/11') && b[0].range.includes('מתייחסים לחודש כולו') && b[0].missing === '2', b[0])
  check('mid-month: strip names the whole month', b[0].title?.includes('נובמבר 2026'))
  await p.shot('04-admin-mid-month-1440')

  // 5b.3 two-month range, holiday (27/10/2026 election day) + weekends
  await setDates(p, '2026-10-20', '2026-11-10'); await run(p)
  b = await blocks(p)
  check('two-month range: two blocks, October then November', b.length === 2 && b[0].title?.includes('אוקטובר 2026') && b[1].title?.includes('נובמבר 2026'), b.map((x) => x.title))
  check('October block: 20/10–31/10 (12 rows), November block: 01/11–10/11 (10 rows)', b[0]?.rows.length === 12 && b[1]?.rows.length === 10)
  const hol = b[0]?.rows.find((r) => r.d === '2026-10-27')
  check('holiday 27/10 appears as a greyed row with its name', hol?.t === 'holiday' && hol.st.startsWith('חג'), hol)
  check('two-month: each block has its own strip + totals + bonus', (await p.count('[data-testid=approval-strip]')) === 2 && (await p.count('[data-testid=admin-month-totals]')) === 2 && (await p.count('[data-testid=month-bonus]')) === 2)
  const octBonus = await bonusOf(p, `document.querySelectorAll('[data-testid=admin-month-view]')[0]`)
  check(`October bonus: ${ils(0)}, deal C, no total`, octBonus?.total === null && !/8,000|מדרגה/.test(octBonus.text) && octBonus.bonus === ils(0) && octBonus.deals[0] === dealLine('C', '5303'), octBonus)
  check('[1440] two-month: no horizontal scroll', await p.hscroll())
  await p.shot('05-admin-two-months-1440')

  // zero deals → empty text
  await setDates(p, '2026-09-01', '2026-09-30'); await run(p)
  bo = await bonusOf(p)
  check(`zero deals (September): "לא נסגרו עסקאות לבונוס בחודש זה", bonus ${ils(0)}`, bo?.empty === 'לא נסגרו עסקאות לבונוס בחודש זה' && bo.bonus === ils(0), bo)

  // no model → admin notice
  check('pick the no-model employee', await pick(p, 0, NM.name))
  check('pick נובמבר 2026', await pick(p, 1, 'נובמבר 2026'))
  await run(p)
  bo = await bonusOf(p)
  check('no model → admin sees "לא הוגדר מודל בונוס"', bo?.nomodel === 'לא הוגדר מודל בונוס', bo)

  // request approval for November (ended) → success
  check(`pick ${UI.name}`, await pick(p, 0, UI.name))
  check('pick נובמבר 2026', await pick(p, 1, 'נובמבר 2026'))
  await run(p)
  await p.clickTid('request-approval-btn'); await p.sleep(2500)
  check('request for November → "ממתין לאישור"', (await p.text('[data-testid=approval-status]'))?.startsWith('ממתין לאישור'), await p.text('[data-testid=approval-msg]'))
  p.close()
}

// ══ 2. ADMIN 1024 ══
{
  const p = await launch('admin', 1024, { height: 900 })
  await p.nav('https://app.banani-hr.com/attendance', 6000); await p.closePopups(); await p.sleep(500)
  check('[1024] pick the long-named employee', await pick(p, 0, UI.name))
  check('[1024] pick נובמבר 2026', await pick(p, 1, 'נובמבר 2026'))
  const o = await overlap(p)
  check('[1024] filter row: no overlapping controls, each inside its cell', o.bad.length === 0 && o.inside, o)
  check('[1024] the long name is truncated inside its select', (await p.ev(`(()=>{const t=document.querySelector('[data-testid=report-employee-trigger]');const sp=t.querySelector('span');return sp.scrollWidth>sp.clientWidth && t.getBoundingClientRect().width < 260})()`)) === true)
  await p.ev(`document.querySelector('[data-testid=report-filters]').scrollIntoView()`)
  await p.shot('06-filters-long-name-1024')
  await run(p)
  check('[1024] month view + bonus render', (await p.count('[data-testid=admin-month-view]')) === 1 && (await p.count('[data-testid=month-bonus]')) === 1)
  check('[1024] no horizontal page scroll', await p.hscroll())
  await p.shot('07-admin-november-1024')
  p.close()
}

// ══ 3. מנהלה (read-only month view; bonus is admin-only) ══
{
  const p = await launch('administration', 1440)
  await p.nav('https://app.banani-hr.com/attendance', 6000); await p.closePopups(); await p.sleep(500)
  check('מנהלה: pick employee', await pick(p, 0, UI.name))
  check('מנהלה: pick נובמבר 2026', await pick(p, 1, 'נובמבר 2026'))
  await run(p)
  check('מנהלה: month view read-only, no bonus block, plain "אין דיווח"', (await p.count('[data-testid=admin-month-view]')) === 1 && (await p.count('[data-testid=month-bonus]')) === 0 && (await p.count('[data-testid=request-approval-btn]')) === 0 && (await p.ev(`document.querySelector('[data-date="2026-11-15"] [data-testid=status-missing]')?.innerText`)) === 'אין דיווח')
  p.close()
}

// ══ 4. mobile 375 (unchanged; banner for the requested month) ══
{
  const p = await launch('ui', 375, { height: 812, mobile: true })
  await p.nav('https://app.banani-hr.com/m/attendance', 5000)
  check('[375] /m/attendance banner (November requested)', (await p.text('[data-testid=approval-banner-mobile]'))?.includes('נובמבר 2026'))
  check('[375] no ₪ on /m for the recruiter', (await p.ev(`document.body.innerText.includes('₪')`)) === false)
  check('[375] no horizontal scroll', await p.hscroll())
  await p.shot('08-m-attendance-375')
  p.close()
}

// ══ 5. RECRUITER 1440: bonus section, no accounting data, approval gated by reasons ══
{
  const p = await launch('ui', 1440)
  await p.nav('https://app.banani-hr.com/attendance?month=2026-11', 7000)
  const bo = await bonusOf(p)
  check(`recruiter November: same section (${ils(1000)} / deal A, no total / tier)`, bo?.total === null && bo.tier === null && !/נספר לבונוס|מדרגה|20,000|10,000/.test(bo.text) && bo.bonus === ils(1000) && bo.deals.length === 1 && bo.deals[0] === dealLine('A', '5301'), bo)
  const rest = JSON.parse(await p.ev('JSON.stringify(window.__r52.rest)'))
  check('recruiter: no REST read of billing_events / transactions / clients', !rest.some((u) => /\/rest\/v1\/(billing_events|transactions|clients)\b/.test(u)), rest.filter((u) => /billing|transactions|clients/.test(u)))
  const page = await p.ev('document.body.innerText')
  check('recruiter DOM: no per-deal amount / invoice / payment date / הכנסה / ספק', !/6,000|14,000|4,500|10,500|חשבון עסקה|חשבונית|תאריך תשלום|הכנסה|ספק/.test(page))
  const blockersBefore = await p.ev(`[...document.querySelectorAll('[data-testid=blocker-date]')].map(b=>b.innerText).join(',')`)
  check('approval blocked while 15/11 + 19/11 have no reason (list of dates)', (await p.ev(`document.querySelector('[data-testid=approve-btn]')?.disabled`)) === true && blockersBefore === '15/11,19/11', blockersBefore)
  check('recruiter: missing rows read "אין דיווח — יש לבחור סיבה" with the picker', (await p.ev(`document.querySelector('[data-date="2026-11-15"] [data-testid=status-missing]')?.innerText`)) === 'אין דיווח — יש לבחור סיבה' && (await p.count('[data-date="2026-11-15"] [data-testid=absence-open]')) === 1)
  await p.shot('09-recruiter-november-1440')
  // reason for 15/11 → still blocked by 19/11
  await p.ev(`document.querySelector('[data-date="2026-11-15"] [data-testid=absence-open]').click()`); await p.sleep(300)
  await p.ev(`document.querySelector('[data-date="2026-11-15"] [data-testid=absence-kind-vacation]').click()`); await p.sleep(200)
  await p.ev(`document.querySelector('[data-date="2026-11-15"] [data-testid=absence-save]').click()`); await p.sleep(2500)
  check('after 15/11 = חופש: still blocked (19/11)', (await p.ev(`document.querySelector('[data-testid=approve-btn]')?.disabled`)) === true && (await p.ev(`[...document.querySelectorAll('[data-testid=blocker-date]')].map(b=>b.innerText).join(',')`)) === '19/11')
  await p.ev(`document.querySelector('[data-date="2026-11-19"] [data-testid=absence-open]').click()`); await p.sleep(300)
  await p.ev(`document.querySelector('[data-date="2026-11-19"] [data-testid=absence-kind-sick]').click()`); await p.sleep(200)
  await p.ev(`document.querySelector('[data-date="2026-11-19"] [data-testid=absence-save]').click()`); await p.sleep(2500)
  check('after 19/11 = מחלה: approval allowed', (await p.ev(`document.querySelector('[data-testid=approve-btn]')?.disabled`)) === false)
  await p.clickTid('approve-btn'); await p.sleep(400); await p.clickTid('approve-confirm-yes'); await p.sleep(3000)
  check('approved → "אושר ב-…"', (await p.count('[data-testid=approved-line]')) === 1)
  check('bonus block still shown after approval (information only, not locked)', (await p.count('[data-testid=month-bonus]')) === 1)
  await p.shot('10-recruiter-approved-1440')
  // current month: "עד כה"
  await p.nav('https://app.banani-hr.com/attendance', 6000)
  const cb = await bonusOf(p)
  check('recruiter current month: "עד כה", 1 deal (D), no total', cb?.sofar && cb.deals.length === 1 && cb.total === null && !/5,000/.test(cb.text), cb)
  p.close()
}
{
  const p = await launch('nomodel', 1440)
  await p.nav('https://app.banani-hr.com/attendance?month=2026-11', 7000)
  check('employee with no bonus model: section hidden', (await p.count('[data-testid=month-bonus]')) === 0 && (await p.count('[data-testid=recruiter-attendance-month]')) === 1)
  p.close()
}

// ══ 6. admin PDF after approval ══
{
  const p = await launch('admin', 1440)
  await p.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.split('/').join(BS) })
  await p.nav('https://app.banani-hr.com/attendance', 6000); await p.closePopups(); await p.sleep(500)
  await pick(p, 0, UI.name); await pick(p, 1, 'נובמבר 2026'); await run(p)
  check('admin sees "אושר ב-" for November', (await p.text('[data-testid=approval-status]'))?.startsWith('אושר ב-'))
  const before = files()
  await p.clickTid('attendance-pdf-btn')
  const f1 = await waitFile(before)
  check('approved PDF downloads', !!f1)
  if (f1) { copyFileSync(`${DL}/${f1}`, `${DL}/approved.pdf`); rmSync(`${DL}/${f1}`) }
  p.close()
}
for (const f of ['november', 'approved']) {
  if (!existsSync(`${DL}/${f}.pdf`)) continue
  try { execFileSync('node', ['scripts/r46/raster.mjs', `${DL}/${f}.pdf`, `${DL}/${f}.png`], { stdio: 'inherit' }) } catch (e) { check('rasterize ' + f, false, e.message) }
}
done()
