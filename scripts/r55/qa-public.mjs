// Repair 55 QA — LIVE public page /fill/:token (no login), DEACTIVATED [TEST-R55] employee N, November 2026.
//   375 iPhone (link created by the admin UI in qa-admin create): opens without login, no /m or /login redirect, cards,
//     fix 03/11 with a reason, add a pair on 10/11, fix the open pair 04/11, approve → thanks + read-only; reload → used.
//   375 Android: reset N → new link → the same full flow.
//   1440 + 1024: reset N → new link → table layout, one change, approve, no h-scroll; expired / revoked / invalid pages.
import { randomBytes, createHash } from 'node:crypto'
import { launch } from './cdp.mjs'
import { check, done, sql, state, signIn } from './lib.mjs'
const s = state(); const N = s.users.N
const BASE = 'https://app.banani-hr.com'
const admin = await signIn('admin')
const newLink = async () => {
  const t = randomBytes(32).toString('base64url')
  const r = await admin.client.rpc('create_attendance_fill_link', { p_profile_id: N.id, p_month: '2026-11-01', p_token_hash: createHash('sha256').update(t).digest('hex') })
  if (r.error) throw new Error(r.error.message)
  return `${BASE}/fill/${t}`
}
// back to the seeded state: 03/11 + 10/11 missing, 04/11 open, month requested (service role; test data only)
const resetN = async () => {
  for (const q of [
    `delete from attendance_absences where profile_id='${N.id}' and work_date in ('2026-11-03','2026-11-10')`,
    `delete from attendance_log where profile_id='${N.id}' and work_date in ('2026-11-03','2026-11-10')`,
    `delete from attendance_log where profile_id='${N.id}' and work_date='2026-11-04' and action='check_out'`,
    `update attendance_log set logged_at='2026-11-04T07:00:00Z' where profile_id='${N.id}' and work_date='2026-11-04'`,
    `update attendance_month_approvals set status='requested', approved_at=null, approved_snapshot=null where profile_id='${N.id}' and month='2026-11-01'`,
  ]) { const r = await sql(q); if (r.status >= 300) throw new Error(JSON.stringify(r.body)) }
}
const todo = (p) => p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=todo-line]')].map(l=>l.dataset.date+':'+l.dataset.kind))`).then(JSON.parse)
const line = (d) => `document.querySelector('[data-testid=todo-line][data-date="${d}"]')`
const jsClick = (p, expr) => p.ev(`(()=>{const e=${expr};if(!e)return false;e.scrollIntoView({block:'center'});e.click();return true})()`)
const saveDialog = async (p, out) => {
  await p.wait(`!!document.querySelector('[data-testid=report-dialog]')`)
  if (out) await p.setInput('[data-testid=report-out]', out)
  await p.clickTid('report-save'); await p.sleep(3000)
}

async function fullFlow(tag, url, width, opts) {
  const p = await launch(null, width, { login: false, ...opts })
  await p.nav(url, 6000)
  check(`[${tag}] opens without login: stays on /fill/… (no /m, no /login)`, (await p.ev('location.pathname')).startsWith('/fill/') && (await p.ev(`document.querySelector('[data-testid=fill-page]')?.dataset.phase`)) === 'ready', await p.ev('location.href'))
  check(`[${tag}] no sidebar, no login form`, (await p.count('aside, nav, input[type=password]')) === 0)
  check(`[${tag}] logo + title + greeting`, (await p.count('img[alt="Banani HR"]')) === 1 && (await p.text('[data-testid=fill-title]')) === 'דוח נוכחות — נובמבר 2026' && (await p.text('[data-testid=fill-greeting]')) === 'שלום [TEST-R55], נא לעבור על הדוח, להשלים ימים חסרים ולאשר.', await p.text('[data-testid=fill-greeting]'))
  check(`[${tag}] RTL`, (await p.ev(`document.querySelector('[data-testid=fill-page]').getAttribute('dir')`)) === 'rtl')
  check(`[${tag}] meta robots noindex`, (await p.ev(`document.querySelector('meta[name=robots]')?.content`)) === 'noindex, nofollow')
  const narrow = width < 768
  check(`[${tag}] ${narrow ? 'cards (no table)' : 'table'} layout`, narrow ? (await p.count('[data-testid=month-cards] [data-testid=day-row]')) === 30 && (await p.count('table')) === 0 : (await p.count('[data-testid=month-table] [data-testid=day-row]')) === 30)
  check(`[${tag}] weekends greyed, holiday-free month, missing/open texts`, (await p.ev(`(()=>{const r=[...document.querySelectorAll('[data-testid=day-row]')];return r.filter(x=>x.dataset.type==='weekend').length===8&&r.find(x=>x.dataset.date==='2026-11-03').innerText.includes('אין דיווח — יש לבחור סיבה')&&r.find(x=>x.dataset.date==='2026-11-04').innerText.includes('פתוח — חסרה יציאה')})()`)) === true)
  check(`[${tag}] to-do list 03/11, 04/11 open, 10/11`, JSON.stringify(await todo(p)) === JSON.stringify(['2026-11-03:missing', '2026-11-04:open', '2026-11-10:missing']), await todo(p))
  check(`[${tag}] approve disabled with the missing dates`, (await p.ev(`document.querySelector('[data-testid=approve-btn]').disabled && document.querySelector('[data-testid=approve-blockers]').innerText.includes('03/11')`)) === true)
  check(`[${tag}] no horizontal scroll`, await p.hscroll())
  await p.shot(`public-${tag}-open`)
  // 03/11: reason
  await jsClick(p, `${line('2026-11-03')}.querySelector('[data-testid=todo-absence]')`); await p.sleep(400)
  await jsClick(p, `${line('2026-11-03')}.querySelector('[data-testid=absence-kind-sick]')`)
  await jsClick(p, `${line('2026-11-03')}.querySelector('[data-testid=absence-save]')`)
  check(`[${tag}] 03/11 sick (reason) → line gone`, await p.wait(`!${line('2026-11-03')}`, 8000))
  // 10/11: add a pair (09:00–17:00 defaults)
  await jsClick(p, `${line('2026-11-10')}.querySelector('[data-testid=todo-add]')`)
  if (narrow) { await p.sleep(600); check(`[${tag}] pair dialog fits the screen`, (await p.ev(`(()=>{const r=document.querySelector('[data-testid=report-dialog]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()`)) === true); await p.shot(`public-${tag}-dialog`) }
  await saveDialog(p)
  check(`[${tag}] 10/11 pair added → line gone`, await p.wait(`!${line('2026-11-10')}`, 8000))
  // 04/11: complete the open pair
  await jsClick(p, `${line('2026-11-04')}.querySelector('[data-testid=edit-pair]')`)
  await saveDialog(p, '16:30')
  check(`[${tag}] 04/11 open pair fixed → line gone`, await p.wait(`!${line('2026-11-04')}`, 8000))
  check(`[${tag}] "הכל הושלם", approve enabled`, (await p.ev(`!!document.querySelector('[data-testid=todo-empty]') && !document.querySelector('[data-testid=approve-btn]').disabled`)) === true)
  check(`[${tag}] summary: 0 missing, 0 open`, (await p.text('[data-testid=sum-missing]')) === '0' && (await p.text('[data-testid=sum-open]')) === '0')
  await jsClick(p, `document.querySelector('[data-testid=approve-btn]')`); await p.sleep(300)
  check(`[${tag}] confirmation asked`, (await p.count('[data-testid=approve-confirm]')) === 1)
  await jsClick(p, `document.querySelector('[data-testid=approve-confirm-yes]')`)
  check(`[${tag}] "תודה, הדוח אושר ונשלח"`, await p.wait(`document.querySelector('[data-testid=fill-approved]')?.innerText.trim()==='תודה, הדוח אושר ונשלח'`, 10000))
  check(`[${tag}] read-only: no approve, no to-do, no edit/delete/add/absence controls`, (await p.count('[data-testid=approve-btn], [data-testid=todo-list], [data-testid=edit-pair], [data-testid=delete-pair], [data-testid=report-missing], [data-testid=absence-open], [data-testid=absence-change]')) === 0)
  check(`[${tag}] no horizontal scroll (approved)`, await p.hscroll())
  await p.shot(`public-${tag}-approved`)
  await p.nav(url, 5000)
  check(`[${tag}] reopen the used link → "הקישור כבר שומש", no data`, (await p.text('[data-testid=fill-message]')) === 'הקישור כבר שומש' && (await p.count('[data-testid=day-row]')) === 0)
  await p.shot(`public-${tag}-used`)
  p.close()
}

const mode = process.argv[2] ?? 'all'
if (mode === 'iphone' || mode === 'all') await fullFlow('375-iphone', s.liveUrl, 375, { mobile: true, ua: 'iphone', height: 812 })
if (mode === 'rest' || mode === 'all') {
  await resetN(); await fullFlow('375-android', await newLink(), 375, { mobile: true, ua: 'android', height: 800 })
  for (const w of [1440, 1024]) { await resetN(); await fullFlow(String(w), await newLink(), w, {}) }
  // message pages
  const p = await launch(null, 375, { login: false, mobile: true, ua: 'android', height: 800 })
  await resetN()
  const exp = await newLink()
  await sql(`update attendance_fill_links set expires_at = now() - interval '1 minute' where profile_id='${N.id}' and used_at is null and revoked_at is null`)
  await p.nav(exp, 5000)
  check('[375] expired link → "הקישור פג תוקף — בקש קישור חדש", no data', (await p.text('[data-testid=fill-message]')) === 'הקישור פג תוקף — בקש קישור חדש' && (await p.count('[data-testid=day-row]')) === 0)
  await p.shot('public-expired')
  const rv1 = await newLink(); await newLink() // the second revokes the first
  await p.nav(rv1, 5000)
  check('[375] revoked link → "הקישור בוטל", no data', (await p.text('[data-testid=fill-message]')) === 'הקישור בוטל' && (await p.count('[data-testid=day-row]')) === 0)
  await p.nav(`${BASE}/fill/${randomBytes(32).toString('base64url')}`, 5000)
  check('[375] random token → "הקישור אינו תקין", no data', (await p.text('[data-testid=fill-message]')) === 'הקישור אינו תקין' && (await p.count('[data-testid=day-row]')) === 0)
  await p.nav(`${BASE}/fill/x`, 5000)
  check('[375] malformed token → same message', (await p.text('[data-testid=fill-message]')) === 'הקישור אינו תקין')
  check('[375] message pages: no horizontal scroll, no redirect', (await p.hscroll()) && (await p.ev('location.pathname')) === '/fill/x')
  await p.shot('public-invalid')
  p.close()
}
done()
