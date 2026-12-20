// node scripts/r84/qa.mjs — live QA of the desktop hours dialog layout (Repair 84) at 1440 / 1280 / 1024, [TEST-R84] only.
import { launch, sleep } from './cdp.mjs'
import { svc, check, summary, state, TAG } from './lib.mjs'
const s = state()
const DESC = `${TAG} בדיקת פריסה`

const GEOM = `(()=>{const d=[...document.querySelectorAll('[role=dialog]')].find(x=>/דיווח שעות|עריכת דיווח/.test(x.innerText));if(!d)return null
  const r=(e)=>{const b=e.getBoundingClientRect();return {l:Math.round(b.left),r:Math.round(b.right),t:Math.round(b.top),b:Math.round(b.bottom),w:Math.round(b.width)}}
  const date=d.querySelector('input[type=date]'),times=[...d.querySelectorAll('input[type=time]')],num=d.querySelector('input[type=number]')
  const lab=(i)=>i.closest('.space-y-1')?.querySelector('label')?.innerText
  const hint=[...d.querySelectorAll('p')].find(p=>p.innerText.includes('מתחשב אוטומטית'))
  const cells=[date,...times,num].map(i=>i.closest('.space-y-1'))
  return {title:d.querySelector('h2')?.innerText,dialog:r(d),dialogOverflow:d.scrollWidth>d.clientWidth,
    date:{...r(date),v:date.value,lab:lab(date),cell:r(cells[0])},
    t1:{...r(times[0]),v:times[0].value,lab:lab(times[0]),cell:r(cells[1])},
    t2:{...r(times[1]),v:times[1].value,lab:lab(times[1]),cell:r(cells[2])},
    n:{...r(num),v:num.value,lab:lab(num),cell:r(cells[3])},
    hint:hint?r(hint):null,
    order:[...d.querySelectorAll('label')].map(l=>l.innerText.trim()),
    hit:[date,...times].map(i=>{const b=i.getBoundingClientRect();const x=i.type==='date'||true?b.left+14:0;return document.elementFromPoint(b.left+12,b.top+b.height/2)===i}),
    hscroll:document.documentElement.scrollWidth<=document.documentElement.clientWidth}})()`

const inside = (a, c) => a.l >= c.l - 1 && a.r <= c.r + 1
const apart = (a, b) => a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t

function checkGeom(tag, g, expect) {
  check(`${tag} dialog open (${g?.title})`, !!g)
  if (!g) return
  check(`${tag} labels in order`, JSON.stringify(g.order) === JSON.stringify(['לקוח', 'תאריך', 'משעה', 'עד שעה', 'שעות', 'תיאור']), JSON.stringify(g.order))
  check(`${tag} date on its own full-width row`, g.date.b <= g.t1.t && g.date.w >= g.t1.w * 2.5, `date w=${g.date.w} t1 w=${g.t1.w}`)
  check(`${tag} three time/hours fields on one row`, Math.abs(g.t1.t - g.t2.t) <= 1 && Math.abs(g.t1.t - g.n.t) <= 1)
  check(`${tag} RTL order משעה → עד שעה → שעות (right to left)`, g.t1.l > g.t2.l && g.t2.l > g.n.l)
  check(`${tag} every input inside its own cell`, ['date', 't1', 't2', 'n'].every((k) => inside(g[k], g[k].cell)))
  check(`${tag} no field overlaps another`, apart(g.date, g.t1) && apart(g.date, g.t2) && apart(g.date, g.n) && apart(g.t1, g.t2) && apart(g.t2, g.n) && apart(g.t1, g.n))
  check(`${tag} time inputs wide enough (≥140px)`, g.t1.w >= 140 && g.t2.w >= 140, `${g.t1.w}/${g.t2.w}/${g.n.w}`)
  check(`${tag} inputs own their pointer area (no overlay)`, g.hit.every(Boolean), JSON.stringify(g.hit))
  check(`${tag} hint under the row`, g.hint && g.hint.t >= g.n.b)
  check(`${tag} no dialog / page horizontal overflow`, !g.dialogOverflow && g.hscroll)
  for (const [k, v] of Object.entries(expect)) check(`${tag} ${k} value = ${v}`, g[k].v === v || g[k].v === v + ':00', g[k].v)
}

const openDialog = async (p, edit) => {
  if (edit) await p.ev(`(()=>{const b=[...document.querySelectorAll('button[title="עריכה"]')][0];b?.click();return !!b})()`)
  else await p.clickText('הוסף דיווח')
  await p.wait(`!![...document.querySelectorAll('[role=dialog]')].find(x=>/דיווח שעות|עריכת דיווח/.test(x.innerText))`)
  await sleep(500)
}
const typeTime = async (p, idx, v) => {
  // a real keystroke path: focus the time input and type HHMM via CDP
  await p.ev(`(()=>{const i=[...document.querySelectorAll('[role=dialog] input[type=time]')][${idx}];i.focus();return 1})()`)
  for (const ch of v.replace(':', '')) {
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, code: 'Digit' + ch })
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code: 'Digit' + ch })
  }
  await sleep(300)
}
await svc.from('hours_log').delete().eq('profile_id', s.users.recruiter.id)
const LANG = process.env.R84_LANG ?? 'he-IL'
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())

for (const W of [1440, 1280, 1024]) {
  const p = await launch('recruiter', W, { height: 900, lang: LANG })
  await p.nav('/hours', 5000)
  const tag = `[${W}]`
  // ---- new
  await openDialog(p, false)
  checkGeom(`${tag} new`, JSON.parse(JSON.stringify(await p.ev(GEOM))), { date: today, t1: '09:00' })
  await typeTime(p, 1, '17:30')
  let g = await p.ev(GEOM)
  check(`${tag} new: typed end 17:30 → hours auto-calc 8.5`, g.t2.v === '17:30' && g.n.v === '8.5', `${g.t2.v} → ${g.n.v}`)
  checkGeom(`${tag} new (filled)`, g, { t1: '09:00', t2: '17:30' })
  // picker: a real mouse click on the date control's calendar indicator lands on the date input itself
  const pt = await p.ev(`(()=>{const b=document.querySelector('[role=dialog] input[type=date]').getBoundingClientRect();return {x:b.right-14,y:b.top+b.height/2}})()`)
  check(`${tag} calendar icon point belongs to the date input`, await p.ev(`document.elementFromPoint(${pt.x},${pt.y})===document.querySelector('[role=dialog] input[type=date]')`))
  const tpt = await p.ev(`(()=>{const b=[...document.querySelectorAll('[role=dialog] input[type=time]')][0].getBoundingClientRect();return {x:b.right-14,y:b.top+b.height/2}})()`)
  check(`${tag} clock icon point belongs to משעה`, await p.ev(`document.elementFromPoint(${tpt.x},${tpt.y})===[...document.querySelectorAll('[role=dialog] input[type=time]')][0]`))
  check(`${tag} showPicker available on date/time inputs`, await p.ev(`[...document.querySelectorAll('[role=dialog] input[type=date],[role=dialog] input[type=time]')].every(i=>typeof i.showPicker==='function')`))
  await p.shot(`r84-${LANG}-${W}-new`)
  if (W === 1440) {
    // pick the TEST client if it is not locked
    const hasPicker = await p.ev(`!!document.querySelector('[role=dialog] input[placeholder="חפש לקוח..."]')`)
    if (hasPicker) {
      await p.ev(`(()=>{const i=document.querySelector('[role=dialog] input[placeholder="חפש לקוח..."]');i.closest('div.flex').click();return 1})()`)
      await sleep(600)
      await p.ev(`(()=>{const b=[...document.querySelectorAll('[role=dialog] button')].find(x=>x.innerText.includes(${JSON.stringify(TAG)}));b?.click();return !!b})()`)
      await sleep(300)
    }
    await p.setInput('[role=dialog] textarea', DESC)
    await p.ev(`(()=>{const b=[...document.querySelectorAll('[role=dialog] button')].find(x=>x.innerText.trim()==='שמור');b.click();return 1})()`)
    const ok = await p.wait(`[...document.querySelectorAll('[role=dialog] p')].some(x=>x.innerText.includes('נשמר ✓'))`, 10000)
    check(`${tag} save shows נשמר ✓`, ok)
    await sleep(2500)
    const { data } = await svc.from('hours_log').select('*').eq('profile_id', s.users.recruiter.id)
    check(`${tag} DB: one [TEST-R84] row, 09:00–17:30, 8.5h, today`, data.length === 1 && data[0].start_time.startsWith('09:00') && data[0].end_time.startsWith('17:30') && Number(data[0].hours) === 8.5 && data[0].visit_date === today && data[0].description === DESC, JSON.stringify(data.map((r) => [r.visit_date, r.start_time, r.end_time, r.hours])))
  } else await p.escape()
  // ---- edit
  await sleep(800)
  await openDialog(p, true)
  checkGeom(`${tag} edit`, await p.ev(GEOM), { date: today, t1: '09:00', t2: '17:30', n: '8.5' })
  await p.shot(`r84-${LANG}-${W}-edit`)
  if (W === 1440) {
    await typeTime(p, 1, '18:00')
    g = await p.ev(GEOM)
    check(`${tag} edit: end 18:00 → hours 9`, g.n.v === '9', g.n.v)
    await p.ev(`(()=>{const b=[...document.querySelectorAll('[role=dialog] button')].find(x=>x.innerText.trim()==='עדכן');b.click();return 1})()`)
    check(`${tag} update shows עודכן ✓`, await p.wait(`[...document.querySelectorAll('[role=dialog] p')].some(x=>x.innerText.includes('עודכן ✓'))`, 10000))
    await sleep(2500)
    const { data } = await svc.from('hours_log').select('*').eq('profile_id', s.users.recruiter.id)
    check(`${tag} DB: row updated to 18:00 / 9h`, data.length === 1 && data[0].end_time.startsWith('18:00') && Number(data[0].hours) === 9)
    // restore 17:30 for the narrower widths' edit check
    await svc.from('hours_log').update({ end_time: '17:30', hours: 8.5 }).eq('id', data[0].id)
  } else await p.escape()
  const gd = await p.guard()
  check(`${tag} guard: no blocked call, writes only hours_log`, gd.blocked.length === 0 && gd.writes.every((w) => w.table === 'hours_log'), JSON.stringify(gd))
  p.close()
}
summary()
