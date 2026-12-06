// Repair 55 QA (C2) — LIVE: the banner's "להשלמה ואישור" opens the full-height correction view.
// 1440: from the DASHBOARD, November (03/11 missing, 04/11 open pair, 10/11 missing) — fix each line in place, approve.
// 1024: from /attendance, October (15/10 missing) — fix in place, approve. [TEST-R55] recruiter R only.
import { launch } from './cdp.mjs'
import { check, done, sql, state } from './lib.mjs'
const s = state(); const R = s.users.R
const H = (t) => JSON.stringify(t)
const mouseClick = async (p, expr) => {
  const r = JSON.parse(await p.ev(`(()=>{const e=${expr};if(!e)return 'null';e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();return JSON.stringify({x:b.x+b.width/2,y:b.y+b.height/2})})()`))
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 })
  return true
}
const todo = (p) => p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=todo-line]')].map(l=>l.dataset.date+':'+l.dataset.kind))`).then(JSON.parse)
const D = `document.querySelector('[data-testid=correction-dialog]')`
const line = (d) => `${D}.querySelector('[data-testid=todo-line][data-date="${d}"]')`
const saveDialog = async (p, out) => {
  await p.wait(`!!document.querySelector('[data-testid=report-dialog]')`)
  if (out) await p.setInput('[data-testid=report-out]', out)
  await p.clickTid('report-save'); await p.sleep(2500)
}

async function flow(width, start, month, label, items) {
  const p = await launch('R', width)
  await p.nav(`https://app.banani-hr.com${start}`, 5000); await p.closePopups(); await p.sleep(600)
  check(`[${width}] banner on ${start}`, await p.wait(`!!document.querySelector('[data-testid=approval-banner-link][data-month="${month}"]')`, 12000))
  const url0 = await p.ev('location.pathname+location.search')
  await mouseClick(p, `document.querySelector('[data-testid=approval-banner-link][data-month="${month}"]')`)
  check(`[${width}] click opens the correction view (no navigation)`, await p.wait(`!!${D} && !!${D}.querySelector('[data-testid=correction-summary]')`) && (await p.ev('location.pathname+location.search')) === url0)
  await p.sleep(1500)
  check(`[${width}] title`, (await p.text('[data-testid=correction-title]')) === `השלמה ואישור — דוח נוכחות ${label}`, await p.text('[data-testid=correction-title]'))
  check(`[${width}] full-height, full-width, RTL`, (await p.ev(`(()=>{const r=${D}.getBoundingClientRect();return Math.abs(r.height-innerHeight)<2&&Math.abs(r.width-document.documentElement.clientWidth)<=16&&r.x===0&&r.y===0&&${D}.getAttribute('dir')==='rtl'})()`)) === true)
  check(`[${width}] no horizontal scroll in the view`, (await p.ev(`(()=>{const sc=${D}.querySelector('[data-testid=correction-scroll]');return sc.scrollWidth<=sc.clientWidth+1})()`)) === true)
  check(`[${width}] to-do list = ${items.map((i) => i.d + ':' + i.kind).join(', ')}`, JSON.stringify(await todo(p)) === JSON.stringify(items.map((i) => i.d + ':' + i.kind)), await todo(p))
  check(`[${width}] the full table is below, editable (table at ${width})`, (await p.ev(`${D}.querySelectorAll('[data-testid=month-table] [data-testid=day-row]').length`)) >= 28)
  check(`[${width}] approve button sticky at the bottom, disabled, lists the blockers`, (await p.ev(`(()=>{const b=${D}.querySelector('[data-testid=approve-bar]');const btn=b.querySelector('[data-testid=approve-btn]');const r=b.getBoundingClientRect();return getComputedStyle(b).position==='sticky'&&btn.disabled&&r.bottom<=innerHeight+1&&r.bottom>innerHeight-200&&!!b.querySelector('[data-testid=approve-blockers]')})()`)) === true)
  await p.shot(`c2-${width}-open`)
  for (const it of items) {
    if (it.kind === 'missing' && it.how === 'absence') {
      await mouseClick(p, `${line(it.d)}.querySelector('[data-testid=todo-absence]')`); await p.sleep(400)
      await mouseClick(p, `${line(it.d)}.querySelector('[data-testid=absence-kind-vacation]')`)
      await p.ev(`(()=>{const el=${line(it.d)}.querySelector('[data-testid=absence-note]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'[TEST-R55] חופש');el.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`)
      await mouseClick(p, `${line(it.d)}.querySelector('[data-testid=absence-save]')`); await p.sleep(2500)
    } else if (it.kind === 'missing') {
      await mouseClick(p, `${line(it.d)}.querySelector('[data-testid=todo-add]')`); await saveDialog(p)
    } else {
      await mouseClick(p, `${line(it.d)}.querySelector('[data-testid=edit-pair]')`); await saveDialog(p, '16:00')
    }
    check(`[${width}] fixed ${it.d} (${it.kind}${it.how ? '/' + it.how : ''}) in place → its line disappears`, await p.wait(`!${line(it.d)}`, 8000), await todo(p))
  }
  check(`[${width}] list empty → "הכל הושלם"`, !!(await p.ev(`!!${D}.querySelector('[data-testid=todo-empty]')`)))
  check(`[${width}] approve enabled`, (await p.ev(`${D}.querySelector('[data-testid=approve-btn]').disabled`)) === false)
  await mouseClick(p, `${D}.querySelector('[data-testid=approve-btn]')`); await p.sleep(400)
  check(`[${width}] confirmation step`, (await p.ev(`${D}.querySelector('[data-testid=approve-confirm]')?.innerText.includes('לאחר האישור לא ניתן יהיה לשנות את החודש')`)) === true)
  await p.shot(`c2-${width}-confirm`)
  await mouseClick(p, `${D}.querySelector('[data-testid=approve-confirm-yes]')`)
  check(`[${width}] "תודה, הדוח אושר"`, await p.wait(`${D}?.querySelector('[data-testid=correction-done]')?.innerText.includes('תודה, הדוח אושר')`, 10000))
  await p.shot(`c2-${width}-done`)
  check(`[${width}] the view closes back to the page`, await p.wait(`!${D}`, 6000))
  check(`[${width}] the banner for ${label} is gone`, await p.wait(`!document.querySelector('[data-testid=approval-banner-link][data-month="${month}"]')`, 8000))
  check(`[${width}] no horizontal page scroll`, await p.hscroll())
  await p.shot(`c2-${width}-after`)
  p.close()
}

if (!process.env.ONLY_1024) await flow(1440, '/', '2026-11', 'נובמבר 2026', [
  { d: '2026-11-03', kind: 'missing', how: 'absence' }, { d: '2026-11-04', kind: 'open' }, { d: '2026-11-10', kind: 'missing', how: 'report' },
])
await flow(1024, '/attendance', '2026-10', 'אוקטובר 2026', [{ d: '2026-10-15', kind: 'missing', how: 'report' }])
const db = (await sql(`select to_char(month,'YYYY-MM') m, status, approved_snapshot->>'via' via from attendance_month_approvals where profile_id='${R.id}' order by month`)).body
if (!process.env.ONLY_1024) check('DB: both months approved through the console (no via)', db.length === 2 && db.every((x) => x.status === 'approved' && x.via === null), db)
const ab = (await sql(`select kind, note from attendance_absences where profile_id='${R.id}' and work_date='2026-11-03'`)).body[0]
const pr = (await sql(`select count(*)::int n from attendance_log where profile_id='${R.id}' and work_date in ('2026-11-04','2026-11-10','2026-10-15')`)).body[0]
if (!process.env.ONLY_1024) check('DB: 03/11 vacation with the note; 04/11 closed + 10/11 + 15/10 reported (2+2+2 rows)', ab?.kind === 'vacation' && ab.note === '[TEST-R55] חופש' && pr.n === 6, { ab, pr })
done()
