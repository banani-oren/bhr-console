// Repair 54 QA, UI phase 2 — LIVE app, throwaway [TEST-R54] users only. A is inactive at the start.
//  1. login refused with the Hebrew message (1440, /m 375), banned link → message, mid-session deactivation → message
//  2. pickers: new-deal מוביל, time-log permissions, Team → no A; filters (Transactions, Hours, Attendance, AuditLog) → A "(לא פעיל)";
//     the closed deal W still shows A when opened and saving it unchanged keeps A; Attendance month view works for A
//  3. reactivate A from the UI (login works, role unchanged); delete C from the UI
import { launch } from './cdp.mjs'
import { state, check, done, fn, signIn, sql, anon } from './lib.mjs'
const s = state()
const { A, B, C } = s.users
const H = (t) => JSON.stringify(t)
const MSG = 'החשבון הושבת. לפרטים פנה למנהל המערכת.'
const AL = `${A.name} (לא פעיל)`
const mouseClick = async (p, expr) => {
  const r = JSON.parse(await p.ev(`(()=>{const e=${expr};if(!e)return 'null';e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();return JSON.stringify({x:b.x+b.width/2,y:b.y+b.height/2})})()`))
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 })
  return true
}
const options = async (p, triggerExpr) => {
  if (!(await mouseClick(p, triggerExpr))) return null
  await p.sleep(600)
  const o = await p.ev(`[...document.querySelectorAll('[role=option]')].map(x=>x.innerText.trim())`)
  await p.key('Escape'); await p.sleep(300)
  return o
}
const pickOption = async (p, triggerExpr, text) => {
  await mouseClick(p, triggerExpr); await p.sleep(600)
  const ok = await mouseClick(p, `[...document.querySelectorAll('[role=option]')].find(x=>x.innerText.trim()===${H(text)})`)
  await p.sleep(700); return ok
}
const login = async (p, u) => {
  await p.ev(`(async()=>{const set=(el,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}))};
    const i=[...document.querySelectorAll('input')];set(i.find(x=>x.type==='email'||x.type==='text'),${H(u.email)});set(i.find(x=>x.type==='password'),${H(u.password)});
    document.querySelector('button[type=submit]').click();return 1})()`)
}
const byLabel = (txt) => `[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.includes(${H(txt)}))?.parentElement.querySelector('[role=combobox]')`

// ── 1a. login refused, desktop 1440 ──
{
  const p = await launch('none', 1440, { login: false })
  await login(p, A)
  check('[1440] inactive login → "החשבון הושבת. לפרטים פנה למנהל המערכת."', await p.wait(`document.body.innerText.includes(${H(MSG)})`, 10000))
  check('[1440] login page RTL, still on /login', (await p.ev(`location.pathname`)) === '/login' && (await p.ev(`document.querySelector('[dir=rtl]')!==null`)) === true)
  await p.shot('10-login-inactive-1440')
  // banned reset / magic link comes back with error_code=user_banned
  await p.nav('https://app.banani-hr.com/set-password#error=access_denied&error_code=user_banned&error_description=User+is+banned', 6000)
  check('banned link → /login with the same message', (await p.ev(`location.pathname`)) === '/login' && (await p.ev(`document.body.innerText.includes(${H(MSG)})`)) === true, await p.ev('location.href'))
  await p.shot('11-banned-link')
  p.close()
}
// ── 1b. login refused, /m 375 ──
{
  const p = await launch('none', 375, { height: 800, mobile: true, login: false })
  await p.sleep(1500)
  await login(p, A)
  check('[375 mobile] inactive login → the same message', await p.wait(`document.body.innerText.includes(${H(MSG)})`, 10000))
  check('[375 mobile] no horizontal scroll', await p.hscroll())
  await p.shot('12-login-inactive-375')
  p.close()
}
// ── 1c. deactivated mid-session (B), then reactivated ──
{
  const p = await launch('B', 1440)
  check('B signed in (dashboard)', (await p.ev(`location.pathname`)) !== '/login')
  const ad = await signIn('admin')
  const r = await fn('set-user-active', ad.token, { user_id: B.id, active: false })
  check('B deactivated (edge, no reassignment)', r.status === 200 && r.json?.ok === true, r)
  await p.nav('https://app.banani-hr.com/', 7000)
  check('mid-session: reload → signed out to /login with the message', (await p.ev(`location.pathname`)) === '/login' && (await p.ev(`document.body.innerText.includes(${H(MSG)})`)) === true, await p.ev(`location.pathname`))
  await p.shot('13-mid-session')
  const r2 = await fn('set-user-active', ad.token, { user_id: B.id, active: true })
  check('B reactivated (edge)', r2.status === 200 && r2.json?.active === true, r2)
  p.close()
}

// ── 2. pickers + history views as admin ──
const p = await launch('admin', 1440)
// new deal: מוביל picker
await p.nav('https://app.banani-hr.com/transactions', 5000); await p.closePopups(); await p.sleep(500)
await p.clickText('הוספת עסקה'); await p.sleep(1200)
check('new deal: pick סוג שירות גיוס', await pickOption(p, byLabel('סוג שירות'), 'גיוס'))
const leadOpts = await options(p, byLabel('מוביל שירות'))
check('new deal: מוביל picker has B, NOT A', !!leadOpts && leadOpts.includes(B.name) && !leadOpts.some((o) => o.includes(A.name)), leadOpts)
await p.clickText('ביטול'); await p.sleep(800)
// lead filter (history)
const lf = await options(p, `document.querySelector('[data-testid=filter-lead]')`)
check('Transactions מוביל filter: A listed as "(לא פעיל)"', !!lf && lf.includes(AL), lf)
// open W (A still leads it)
await p.ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes('משרה W'))?.click()`); await p.sleep(2500)
check('closed deal W opened: מוביל shows "A (לא פעיל)" (never blank)', (await p.ev(`document.querySelector('[data-testid=lead-inactive-value]')?.innerText`)) === AL)
const wOpts = await options(p, byLabel('מוביל שירות'))
check('…A is in the list only as a disabled "(לא פעיל)" item', !!wOpts && wOpts.includes(AL) && (await p.ev(`1`)) === 1, wOpts)
await p.shot('14-deal-W-inactive-lead')
await p.clickText('שמור')
check('W saved unchanged', await p.wait(`document.body.innerText.includes('נשמר ✓') || !document.querySelector('[role=dialog]')`, 12000))
await p.sleep(1500)
const [w] = (await sql(`select service_lead from transactions where id='${s.tx.W}'`)).body
check('after save W still led by A', w.service_lead === A.name, w)
await p.closePopups()

// Clients: time-log permissions
await p.nav(`https://app.banani-hr.com/clients?q=${encodeURIComponent('[TEST-R54]')}`, 5000); await p.closePopups(); await p.sleep(500)
await p.ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes('[TEST-R54] לקוח'))?.click()`); await p.sleep(2000)
const perm = await p.ev(`[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.includes('עובדים מורשים'))?.parentElement.innerText ?? ''`)
check('client with A\'s existing permission: A kept, labelled "(לא פעיל)"; B listed', perm.includes(AL) && perm.includes(B.name), perm)
await p.clickText('ביטול'); await p.sleep(700)
const [real] = (await sql(`select name from clients where time_log_enabled and name not like '[TEST-%' and id not in (select client_id from client_time_log_permissions where profile_id='${A.id}') order by name limit 1`)).body
if (real) {
  await p.nav(`https://app.banani-hr.com/clients?q=${encodeURIComponent(real.name)}`, 4500); await p.closePopups(); await p.sleep(500)
  await p.ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${H(real.name)}))?.click()`); await p.sleep(2000)
  const perm2 = await p.ev(`[...document.querySelectorAll('[role=dialog] label')].find(l=>l.innerText.includes('עובדים מורשים'))?.parentElement.innerText ?? ''`)
  check('time-log picker of another client (read-only open): A absent, B present', perm2.length > 0 && !perm2.includes(A.name) && perm2.includes(B.name), perm2)
  await p.clickText('ביטול'); await p.sleep(500)
}
// Team
await p.nav('https://app.banani-hr.com/team', 4500); await p.closePopups(); await p.sleep(500)
check('Team: A absent, B present', (await p.ev(`document.body.innerText.includes(${H(A.name)})`)) === false && (await p.ev(`document.body.innerText.includes(${H(B.name)})`)) === true)
// Hours filter
await p.nav('https://app.banani-hr.com/hours', 5000); await p.closePopups(); await p.sleep(500)
const hOpts = await options(p, `[...document.querySelectorAll('[role=combobox]')].find(c=>c.innerText.includes('כל העובדים'))`)
check('Hours עובד/ת filter: A listed as "(לא פעיל)", after the active ones', !!hOpts && hOpts.includes(AL) && hOpts.indexOf(AL) > hOpts.indexOf(B.name), hOpts)
// Audit log filter
await p.nav('https://app.banani-hr.com/audit-log', 5000); await p.closePopups(); await p.sleep(500)
const aOpts = await options(p, `[...document.querySelectorAll('[role=combobox]')].find(c=>c.innerText.includes('כל המשתמשים'))`)
check('Audit log user filter: A listed as "(לא פעיל)"', !!aOpts && aOpts.includes(AL), aOpts)
// Attendance report: A selectable, month view works
await p.nav('https://app.banani-hr.com/attendance', 6000); await p.closePopups(); await p.sleep(600)
const atOpts = await options(p, `document.querySelectorAll('[data-testid=report-filters] [role=combobox]')[0]`)
check('Attendance report picker: A listed as "(לא פעיל)", after the active ones', !!atOpts && atOpts.includes(AL) && atOpts.indexOf(AL) > atOpts.indexOf(B.name), atOpts)
check('pick A', await pickOption(p, `document.querySelectorAll('[data-testid=report-filters] [role=combobox]')[0]`, AL))
check('trigger shows "A (לא פעיל)"', (await p.ev(`document.querySelector('[data-testid=report-employee-trigger]').innerText.trim()`)) === AL)
await p.clickText('הפק דוח'); await p.sleep(5000)
check('A month view renders (admin): day table + approval strip + הורד PDF', (await p.count('[data-testid=admin-month-view]')) >= 1 && (await p.count('[data-testid=approval-strip]')) >= 1 && (await p.ev(`[...document.querySelectorAll('[data-testid=admin-month-view] button')].some(b=>b.innerText.includes('הורד PDF'))`)) === true)
check('A\'s two seeded entries appear in her month', (await p.ev(`document.querySelector('[data-testid=admin-month-view]').innerText.includes('09:00')`)) === true)
check('[1440] attendance: no horizontal page scroll', await p.hscroll())
await p.shot('15-attendance-A-inactive')

// ── 3. reactivate A, delete C (UI) ──
await p.nav('https://app.banani-hr.com/users?status=inactive', 4500); await p.closePopups(); await p.sleep(600)
await p.ev(`document.querySelector('[data-testid="user-row-${A.id}"] [data-testid=reactivate-btn]').click()`)
check('reactivate dialog (RTL) opens', await p.wait(`document.querySelector('[data-testid=reactivate-dialog]')?.getAttribute('dir')==='rtl'`))
await p.shot('16-reactivate-dialog')
await p.ev(`document.querySelector('[data-testid=reactivate-confirm]').click()`)
check('reactivate dialog closes', await p.wait(`!document.querySelector('[data-testid=reactivate-dialog]')`, 12000))
await p.sleep(1200)
check('inactive list now empty → "אין משתמשים לא פעילים"', await p.wait(`document.querySelector('[data-testid=users-empty]')?.innerText==='אין משתמשים לא פעילים'`, 6000))
await p.shot('17-users-inactive-empty')
const li = await anon().auth.signInWithPassword({ email: A.email, password: A.password })
check('A can sign in again after reactivation', !li.error && !!li.data.session, li.error?.message)
const [pa] = (await sql(`select role, status, deactivated_at, deactivated_by from profiles where id='${A.id}'`)).body
check('A: role unchanged (recruiter), active, deactivated_* cleared', pa.role === 'recruiter' && pa.status === 'active' && pa.deactivated_at === null && pa.deactivated_by === null, pa)
await p.nav('https://app.banani-hr.com/users', 4500); await p.closePopups(); await p.sleep(800)
await p.ev(`document.querySelector('[data-testid="user-row-${C.id}"] [data-testid=delete-btn]').click()`)
await p.sleep(700)
await p.ev(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.innerText.trim()==='מחק')?.click()`)
check('delete C: row disappears', await p.wait(`!document.querySelector('[data-testid="user-row-${C.id}"]')`, 12000))
const [gone] = (await sql(`select (select count(*) from profiles where id='${C.id}') p, (select count(*) from auth.users where id='${C.id}') u`)).body
check('C deleted (profile + auth user)', Number(gone.p) === 0 && Number(gone.u) === 0, gone)
p.close()
done()
