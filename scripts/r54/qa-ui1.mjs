// Repair 54 QA — LIVE UI (app.banani-hr.com), throwaway [TEST-R54] admin. Deactivate A from the Users page at 1440,
// reassigning ONLY the open placement P to B. Also: filter, badges, delete gating, dialog loading/error/empty states, 1024.
import { launch } from './cdp.mjs'
import { state, check, done } from './lib.mjs'
const s = state()
const { A, B, C } = s.users
const H = (t) => JSON.stringify(t)
const mouseClick = async (p, expr) => {
  const r = JSON.parse(await p.ev(`(()=>{const e=${expr};if(!e)return 'null';e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();return JSON.stringify({x:b.x+b.width/2,y:b.y+b.height/2})})()`))
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 })
  return true
}
const row = (id) => `document.querySelector('[data-testid="user-row-${id}"]')`
const pickOption = async (p, triggerExpr, text) => {
  await mouseClick(p, triggerExpr); await p.sleep(500)
  const ok = await mouseClick(p, `[...document.querySelectorAll('[role=option]')].find(x=>x.innerText.trim()===${H(text)})`)
  await p.sleep(600); return ok
}

const p = await launch('admin', 1440)
await p.nav('https://app.banani-hr.com/users', 5000); await p.closePopups(); await p.sleep(800)
check('[1440] Users page RTL', (await p.ev(`document.querySelector('[data-testid=users-status-filter]')?.closest('[dir]')?.getAttribute('dir')`)) === 'rtl')
check('filter default = פעילים', (await p.ev(`document.querySelector('[data-testid=users-status-filter]').innerText.includes('פעילים')`)) === true)
const heads = await p.ev(`[...document.querySelectorAll('thead th')].map(t=>t.innerText.trim()).join('|')`)
check('columns: אימייל|שם|תפקיד|סטטוס|(actions)', heads === 'אימייל|שם|תפקיד|סטטוס|', heads)
check('A, B, C listed with badge פעיל', (await p.ev(`[${H(A.id)},${H(B.id)},${H(C.id)}].every(i=>document.querySelector('[data-testid="user-row-'+i+'"] [data-testid=user-status-badge]')?.innerText==='פעיל')`)) === true)
check('existing row actions intact on A: התחבר בתור, ערוך, איפוס סיסמה, מחק + השבת משתמש', (await p.ev(`(()=>{const r=${row(A.id)};return ['התחבר בתור','השבת משתמש'].every(t=>r.innerText.includes(t))&&!!r.querySelector('[title="ערוך פרטי משתמש"]')&&!!r.querySelector('[title="שלח איפוס סיסמה"]')&&!!r.querySelector('[data-testid=delete-btn]')})()`)) === true)
check('invite button intact', (await p.ev(`[...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='הזמן משתמש')`)) === true)
check('מחק משתמש DISABLED for A (has records) with tooltip', (await p.ev(`(()=>{const r=${row(A.id)};return r.querySelector('[data-testid=delete-btn]').disabled && r.querySelector('[data-testid=delete-btn-wrap]').title==='יש למשתמש רשומות — ניתן רק להשבית'})()`)) === true)
check('מחק משתמש ENABLED for C (no records)', (await p.ev(`${row(C.id)}.querySelector('[data-testid=delete-btn]').disabled`)) === false)
check('[1440] no horizontal page scroll', await p.hscroll())
await p.shot('01-users-1440')

// empty state of the dialog (C has nothing)
await p.ev(`${row(C.id)}.querySelector('[data-testid=deactivate-btn]').click()`)
await p.wait(`!!document.querySelector('[data-testid=no-open-placements]')`)
check('dialog (C): empty states — אין השמות פתוחות / אין עסקאות שממתינות לגבייה / no reassign block', (await p.ev(`!!document.querySelector('[data-testid=no-open-placements]')&&!!document.querySelector('[data-testid=no-awaiting]')&&!document.querySelector('[data-testid=reassign-block]')`)) === true)
check('dialog RTL', (await p.ev(`document.querySelector('[data-testid=deactivate-dialog]').getAttribute('dir')`)) === 'rtl')
await p.shot('02-dialog-empty-C')
await p.clickText('ביטול'); await p.sleep(600)

// error state (summary RPC fails) → נסה שוב
await p.inject('rpc/user_offboarding_summary')
await p.ev(`${row(B.id)}.querySelector('[data-testid=deactivate-btn]').click()`)
check('dialog error state shown', await p.wait(`!!document.querySelector('[data-testid=offboarding-error]')`))
check('השבת disabled while in error', (await p.ev(`document.querySelector('[data-testid=deactivate-confirm]').disabled`)) === true)
await p.shot('03-dialog-error')
await p.inject(null, 'rpc/user_offboarding_summary', 2500)
await p.clickText('נסה שוב')
check('dialog loading state shown on retry', await p.wait(`!!document.querySelector('[data-testid=offboarding-loading]')`, 2000))
await p.shot('04-dialog-loading')
check('…then loads', await p.wait(`!!document.querySelector('[data-testid=offboarding-note]')`, 8000))
await p.inject(null)
await p.clickText('ביטול'); await p.sleep(600)

// the real flow: A
await p.ev(`${row(A.id)}.querySelector('[data-testid=deactivate-btn]').click()`)
check('dialog (A) loads', await p.wait(`document.querySelectorAll('[data-testid=offboarding-deal]').length===2`))
const txt = await p.ev(`document.querySelector('[data-testid=deactivate-dialog]').innerText`)
check('dialog shows the two groups + amounts', txt.includes('השמות פתוחות') && txt.includes('עסקאות שממתינות לגבייה') && txt.includes('משרה P') && txt.includes('משרה W') && txt.includes('12,000'), txt)
check('note "המשתמש לא יוכל להתחבר. כל הנתונים שלו נשמרים."', txt.includes('המשתמש לא יוכל להתחבר. כל הנתונים שלו נשמרים.'))
check('awaiting-collection bonus note', txt.includes('העברת עסקה שממתינה לגבייה תעביר את הבונוס עליה למוביל החדש.'))
check('unbilled hours line (1 · 2.5) + stays with employee', txt.includes('1 רשומות · 2.5 שעות') && txt.includes('נשארות על שם העובד/ת וניתן לחייב אותן כרגיל'), txt)
check('pending edit requests line', txt.includes('1 בקשות — נשארות ממתינות לבדיקת מנהל.'))
check('defaults: P checked, W unchecked', (await p.ev(`document.querySelector('[data-testid="reassign-check-${s.tx.P}"]').checked && !document.querySelector('[data-testid="reassign-check-${s.tx.W}"]').checked`)) === true)
check('confirm blocked until a target is chosen (needs-target)', (await p.ev(`!!document.querySelector('[data-testid=needs-target]') && document.querySelector('[data-testid=deactivate-confirm]').disabled`)) === true)
const opts = await (async () => { await mouseClick(p, `document.querySelector('[data-testid=reassign-target]')`); await p.sleep(500); const o = await p.ev(`[...document.querySelectorAll('[role=option]')].map(x=>x.innerText.trim())`); await p.key('Escape'); await p.sleep(300); return o })()
check('target list: active only, without A', opts.includes(B.name) && !opts.includes(A.name), opts)
check('pick B as the new lead', await pickOption(p, `document.querySelector('[data-testid=reassign-target]')`, B.name))
check('confirm enabled', (await p.ev(`document.querySelector('[data-testid=deactivate-confirm]').disabled`)) === false)
await p.shot('05-dialog-A-ready')
await p.ev(`document.querySelector('[data-testid=deactivate-confirm]').click()`)
check('dialog closes after השבת', await p.wait(`!document.querySelector('[data-testid=deactivate-dialog]')`, 15000))
await p.sleep(1500)
check('A left the פעילים list', (await p.ev(`!${row(A.id)}`)) === true)

// inactive view
await p.nav('https://app.banani-hr.com/users?status=inactive', 4500); await p.closePopups(); await p.sleep(600)
const heads2 = await p.ev(`[...document.querySelectorAll('thead th')].map(t=>t.innerText.trim()).join('|')`)
check('inactive view columns add תאריך השבתה', heads2 === 'אימייל|שם|תפקיד|סטטוס|תאריך השבתה|', heads2)
const r = await p.ev(`(()=>{const r=${row(A.id)};if(!r)return null;return JSON.stringify({badge:r.querySelector('[data-testid=user-status-badge]').innerText,date:r.cells[4].innerText,imp:r.innerText.includes('התחבר בתור'),reset:!!r.querySelector('[title="שלח איפוס סיסמה"]'),role:r.querySelector('[role=combobox]')?.getAttribute('data-disabled')!==null||r.querySelector('[role=combobox]')?.disabled,react:!!r.querySelector('[data-testid=reactivate-btn]'),del:!!r.querySelector('[data-testid=delete-btn]')})})()`).then((x) => (x ? JSON.parse(x) : null))
const todayIL = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date())
check('A in לא פעילים: badge לא פעיל, תאריך השבתה today dd/MM/yyyy', r?.badge === 'לא פעיל' && r?.date === todayIL, r)
check('inactive row: no התחבר בתור, no password reset, role locked; הפעל מחדש + מחק kept', r && !r.imp && !r.reset && r.role && r.react && r.del, r)
await p.shot('06-users-inactive-1440')

// 1024
await p.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false }); await p.sleep(800)
check('[1024] inactive view: no horizontal page scroll', await p.hscroll())
await p.shot('07-users-inactive-1024')
await p.nav('https://app.banani-hr.com/users', 4000); await p.closePopups(); await p.sleep(500)
check('[1024] active view: no horizontal page scroll', await p.hscroll())
await p.ev(`${row(B.id)}.querySelector('[data-testid=deactivate-btn]').click()`)
await p.wait(`!!document.querySelector('[data-testid=offboarding-note]')`)
check('[1024] dialog fits the viewport', (await p.ev(`(()=>{const b=document.querySelector('[data-testid=deactivate-dialog]').getBoundingClientRect();return b.left>=0&&b.right<=innerWidth})()`)) === true)
await p.shot('08-dialog-1024')
await p.clickText('ביטול')
p.close()
done()
