// Repair 79 QA — /m/hours list + entry sheet at 375×812, 390×844, 430×932 (real iPhone UA + touch), [TEST-R79] recruiter only.
// node scripts/r79/qa.mjs   (R79_BASE=http://localhost:4179 for a local preview)
import { execFileSync } from 'node:child_process'
import { launch } from './cdp.mjs'
import { state, sql, TAG } from './lib.mjs'
const BASE = process.env.R79_BASE ?? 'https://app.banani-hr.com'
let fails = 0, passes = 0
const check = (n, c, x = '') => { c ? passes++ : fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + String(x).slice(0, 600)}`) }
const seed = (...a) => execFileSync('node', ['scripts/r79/seed.mjs', ...a], { stdio: 'pipe' }).toString().trim()
const s = state()
const SIZES = [[375, 812], [390, 844], [430, 932]]

const geoList = (p) => p.ev(`JSON.stringify((()=>{const R=(e)=>{const r=e.getBoundingClientRect();return {t:r.top,b:r.bottom,l:r.left,r:r.right}};
  const days=[...document.querySelectorAll('[data-testid=m-hours-day]')].map(R);
  const rows=[...document.querySelectorAll('[data-testid=m-hours-row]')].map(row=>{const btn=row.querySelector('button');const txt=btn.children[0];const amt=row.querySelector('[data-testid=m-hours-amount]');return {row:R(row),txt:R(txt),amt:R(amt)}});
  const main=document.querySelector('main');
  return {days,rows,doc:document.documentElement.scrollWidth<=document.documentElement.clientWidth,main:main.scrollWidth<=main.clientWidth,dir:document.querySelector('[data-testid=mobile-nav]').closest('[dir]').dir}})())`).then(JSON.parse)

async function listChecks(p, w, n) {
  const g = await geoList(p)
  const L = `[${w}] ${n} entries`
  check(`${L}: rendered ${g.rows.length} rows`, g.rows.length === n, g.rows.length)
  const overlapDays = g.days.slice(1).map((d, i) => d.t - g.days[i].b).filter((gap) => gap < 4)
  check(`${L}: day cards are a vertical stack, none overlaps the previous (gap ≥ 4px)`, overlapDays.length === 0, JSON.stringify(overlapDays))
  const overlapRows = g.rows.slice(1).filter((r, i) => r.row.t < g.rows[i].row.b - 0.5 && r.row.t > g.rows[i].row.t)
  check(`${L}: rows never overlap`, overlapRows.length === 0)
  const clash = g.rows.filter((r) => !(r.amt.r <= r.txt.l + 0.5 || r.amt.l >= r.txt.r - 0.5))
  check(`${L}: the hours amount never overlaps the client/description text (RTL: amount on the left)`, clash.length === 0 && g.rows.every((r) => r.amt.r <= r.txt.l + 0.5), JSON.stringify(clash[0]))
  check(`${L}: everything inside the viewport`, g.days.every((d) => d.l >= 0 && d.r <= w) && g.rows.every((r) => r.amt.l >= 0 && r.txt.r <= w))
  check(`${L}: no horizontal scroll (document + main: scrollWidth <= clientWidth)`, g.doc && g.main)
  check(`${L}: RTL`, g.dir === 'rtl')
}

const sheetGeo = (p) => p.ev(`JSON.stringify((()=>{const sh=document.querySelector('[data-testid=m-hours-sheet]'); if(!sh) return null; const R=(e)=>{const r=e.getBoundingClientRect();return {t:r.top,b:r.bottom,l:r.left,r:r.right,w:r.width}};
  const title=sh.querySelector('[data-testid=m-hours-sheet-header] h2, [data-testid=m-hours-sheet-header] [id]'); const close=sh.querySelector('[data-testid=m-hours-sheet-close]');
  const ins=[...sh.querySelectorAll('input')].map(i=>({type:i.type,...R(i),fs:parseFloat(getComputedStyle(i).fontSize),sw:i.scrollWidth,cw:i.clientWidth,v:i.value}));
  return {sheet:R(sh),dir:sh.getAttribute('dir'),title:title&&R(title),titleText:title?.innerText,close:close&&R(close),ins,hs:sh.scrollWidth<=sh.clientWidth,doc:document.documentElement.scrollWidth<=document.documentElement.clientWidth,
    pb:getComputedStyle(sh).paddingBottom, defaultClose:[...sh.querySelectorAll('[data-slot=sheet-close]')].filter(e=>e.dataset.testid!=='m-hours-sheet-close').length}})())`).then((x) => (x ? JSON.parse(x) : null))

const setTimes = (p, a, b) => p.ev(`(()=>{const t=[...document.querySelectorAll('[data-testid=m-hours-sheet] input[type=time]')];const set=(el,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}))};set(t[0],${JSON.stringify(a)});set(t[1],${JSON.stringify(b)});return 1})()`)
const setDesc = (p, v) => p.ev(`(()=>{const i=[...document.querySelectorAll('[data-testid=m-hours-sheet] input')].find(x=>x.placeholder==='תיאור קצר...');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(v)});i.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`)
async function pickClient(p) {
  await p.ev(`(()=>{const i=document.querySelector('[data-testid=m-hours-sheet] input[placeholder^="חיפוש"]');i.focus();i.click();return 1})()`)
  await p.setInput('[data-testid=m-hours-sheet] input[placeholder^="חיפוש"]', 'TEST-R79')
  const ok = await p.wait(`[...document.querySelectorAll('[data-testid=m-hours-sheet] button')].some(b=>b.innerText.includes('TEST-R79'))`, 8000)
  await p.ev(`(()=>{const b=[...document.querySelectorAll('[data-testid=m-hours-sheet] button')].find(b=>b.innerText.includes('TEST-R79'));b.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));b.click();return 1})()`)
  await p.sleep(400)
  return ok
}
const openAdd = async (p) => { await p.ev(`document.querySelector('[aria-label="דווח שעות"]').click()`); return p.wait(`!!document.querySelector('[data-testid=m-hours-sheet]')`, 4000) }
const saveBtn = (p) => p.ev(`[...document.querySelectorAll('[data-testid=m-hours-sheet] button')].find(b=>/^(שמור|שומר)/.test(b.innerText.trim()))?.innerText.trim() ?? null`)
const clickSave = (p) => p.ev(`(()=>{const b=[...document.querySelectorAll('[data-testid=m-hours-sheet] button')].find(b=>b.innerText.trim()==='שמור');if(!b||b.disabled)return false;b.click();return true})()`)

for (const [w, h] of SIZES) {
  console.log(`\n===== ${w}x${h} =====`)
  for (const n of [1, 5, 30]) {
    seed('entries', String(n))
    const p = await launch('recruiter', w, { height: h, mobile: true })
    await p.nav(BASE + '/m/hours', 4500)
    await p.wait(`document.querySelectorAll('[data-testid=m-hours-row]').length===${n}`, 8000)
    await listChecks(p, w, n)
    if (n === 30) {
      // expand a long row: description wraps, buttons visible, still no overlap
      await p.ev(`document.querySelectorAll('[data-testid=m-hours-row] button')[0].click()`); await p.sleep(400)
      await listChecks(p, w, n)
      check(`[${w}] expanded row shows עריכה + מחיקה`, await p.ev(`['עריכה','מחיקה'].every(t=>[...document.querySelectorAll('[data-testid=m-hours-row] button')].some(b=>b.innerText.trim()===t))`))
      await p.ev('window.scrollTo(0,0)')
      await p.shot(`after-${w}-list-30-expanded`)
      await p.ev(`document.querySelector('main').scrollTop=99999; window.scrollTo(0, document.body.scrollHeight)`); await p.sleep(300)
      const lastVisible = await p.ev(`(()=>{const rows=document.querySelectorAll('[data-testid=m-hours-row]');const r=rows[rows.length-1].getBoundingClientRect();const nav=document.querySelector('[data-testid=mobile-nav]').getBoundingClientRect();return r.bottom<=nav.top})()`)
      check(`[${w}] the last row scrolls clear of the bottom nav`, lastVisible)
      await p.shot(`after-${w}-list-30-bottom`)
    }
    if (n === 5) {
      await p.shot(`after-${w}-list-5`)
      // ── the sheet ──
      check(`[${w}] the add sheet opens`, await openAdd(p)); await p.sleep(500)
      const sg = await sheetGeo(p)
      check(`[${w}] sheet RTL`, sg.dir === 'rtl')
      check(`[${w}] header: title "דיווח שעות" on the right, ✕ on the left, no overlap`, sg.titleText === 'דיווח שעות' && sg.close.r <= sg.title.l && sg.title.r > sg.close.r && sg.title.r >= w - 20, JSON.stringify([sg.title, sg.close]))
      check(`[${w}] the default absolute ✕ is gone (exactly one close control)`, sg.defaultClose === 0 && (await p.count('[data-testid=m-hours-sheet-close]')) === 1)
      check(`[${w}] every input sits inside 16px side padding`, sg.ins.every((i) => i.l >= 15.5 && i.r <= w - 15.5), JSON.stringify(sg.ins.map((i) => [i.type, i.l, i.r])))
      check(`[${w}] every input has font-size ≥ 16px (no iOS zoom)`, sg.ins.every((i) => i.fs >= 16), JSON.stringify(sg.ins.map((i) => [i.type, i.fs])))
      const d = sg.ins.find((i) => i.type === 'date'), t = sg.ins.filter((i) => i.type === 'time')
      if (w < 420) {
        check(`[${w}] date on its own full-width row`, d.b <= t[0].t && Math.abs(d.w - (w - 32)) < 2, JSON.stringify(d))
        check(`[${w}] משעה | עד שעה two equal columns on one row (משעה on the right)`, Math.abs(t[0].w - t[1].w) < 1 && Math.abs(t[0].t - t[1].t) < 1 && t[0].l > t[1].r, JSON.stringify(t))
      } else {
        check(`[${w}] ≥ 420px: תאריך · משעה · עד שעה in one row of equal columns`, Math.abs(d.t - t[0].t) < 1 && Math.abs(d.w - t[0].w) < 1 && Math.abs(t[0].w - t[1].w) < 1 && d.l > t[0].r && t[0].l > t[1].r, JSON.stringify([d, t]))
      }
      await setTimes(p, '15:00', '17:30'); await p.sleep(200)
      check(`[${w}] "משך: 2.5 שעות" computed`, await p.ev(`document.querySelector('[data-testid=m-hours-sheet]').innerText.includes('משך: 2.5 שעות')`))
      const sg2 = await sheetGeo(p)
      check(`[${w}] no input content overflows its box (scrollWidth <= clientWidth), "17:30" fully inside`, sg2.ins.every((i) => i.sw <= i.cw + 1) && t[1].l >= 15.5, JSON.stringify(sg2.ins.map((i) => [i.type, i.sw, i.cw])))
      check(`[${w}] no horizontal scroll in the sheet or behind it`, sg2.hs && sg2.doc)
      check(`[${w}] bottom padding honours the safe area (≥ 16px)`, parseFloat(sg2.pb) >= 16, sg2.pb)
      check(`[${w}] sheet fits the viewport`, sg2.sheet.t >= 0 && sg2.sheet.b <= h + 1, JSON.stringify(sg2.sheet))
      await p.shot(`after-${w}-sheet`)
      // close with ✕
      await p.ev(`document.querySelector('[data-testid=m-hours-sheet-close]').click()`)
      check(`[${w}] ✕ closes the sheet`, await p.wait(`!document.querySelector('[data-testid=m-hours-sheet]')`, 3000))
      // close with ביטול
      await openAdd(p); await p.sleep(400)
      await p.clickText('ביטול', `document.querySelector('[data-testid=m-hours-sheet]')`)
      check(`[${w}] ביטול closes the sheet`, await p.wait(`!document.querySelector('[data-testid=m-hours-sheet]')`, 3000))

      if (w === 375) {
        // ── save failure (mocked 500 on the insert) ──
        await openAdd(p); await p.sleep(400)
        check(`[${w}] client picker finds the [TEST-R79] client`, await pickClient(p))
        await setTimes(p, '15:00', '17:30'); await setDesc(p, `${TAG} שמירה נכשלת`); await p.sleep(200)
        await p.ev(`(()=>{const s=window.__r79;s.failMatch='/rest/v1/hours_log';s.failMethod='POST';return 1})()`)
        check(`[${w}] save (mocked 500) clicked`, await clickSave(p))
        const errShown = await p.wait(`!!document.querySelector('[data-testid=m-hours-save-error]')`, 5000)
        const errText = await p.text('[data-testid=m-hours-save-error]')
        check(`[${w}] save failure: Hebrew error shown`, errShown && /שגיאה בשמירה/.test(errText) && /נסה\/י שוב/.test(errText), errText)
        const kept = await sheetGeo(p)
        check(`[${w}] save failure: form stays open and filled (client, 15:00–17:30, description)`, kept && kept.ins.some((i) => i.v.includes('TEST-R79')) && kept.ins.filter((i) => i.type === 'time').map((i) => i.v).join() === '15:00,17:30' && kept.ins.some((i) => i.v.includes('שמירה נכשלת')), JSON.stringify(kept?.ins.map((i) => i.v)))
        check(`[${w}] save failure: button back to "שמור"`, (await saveBtn(p)) === 'שמור')
        await p.shot(`after-${w}-save-error`)
        // ── save hang (the request never answers; the abort signal is ignored) → ≤ 10 s ──
        await p.ev(`(()=>{const s=window.__r79;s.failMatch=null;s.delayMatch='/rest/v1/hours_log';s.delayMethod='POST';s.delayMs=60000;return 1})()`)
        await setDesc(p, `${TAG} שמירה תקועה`); await p.sleep(200)
        const t0 = Date.now()
        check(`[${w}] save (mocked hang) clicked`, await clickSave(p))
        await p.sleep(600)
        check(`[${w}] hang: button shows "שומר..." while waiting`, (await saveBtn(p)) === 'שומר...')
        const timedOut = await p.wait(`/פג זמן השמירה/.test(document.querySelector('[data-testid=m-hours-save-error]')?.innerText ?? '')`, 12000)
        const dt = Date.now() - t0
        check(`[${w}] hang: Hebrew timeout error after ~10 s (${dt} ms)`, timedOut && dt >= 9500 && dt <= 11500, dt)
        const kept2 = await sheetGeo(p)
        check(`[${w}] hang: form stays open and filled, button back to "שמור"`, kept2 && kept2.ins.some((i) => i.v.includes('שמירה תקועה')) && (await saveBtn(p)) === 'שמור')
        await p.shot(`after-${w}-save-timeout`)
        await p.ev(`(()=>{const s=window.__r79;s.delayMatch=null;return 1})()`)
        // the held request never reached the server
        await p.sleep(500)
        // ── save success ──
        await setDesc(p, `${TAG} שמירה מהנייד`); await p.sleep(200)
        const before = await p.count('[data-testid=m-hours-row]')
        check(`[${w}] save (real) clicked`, await clickSave(p))
        const closed = await p.wait(`!document.querySelector('[data-testid=m-hours-sheet]')`, 10000)
        check(`[${w}] save success: the sheet closes`, closed)
        check(`[${w}] save success: the new row appears in the list`, await p.wait(`document.querySelectorAll('[data-testid=m-hours-row]').length===${before + 1}`, 8000))
        const db = await sql(`select count(*)::int n, max(hours)::text h, max(start_time)::text st, max(end_time)::text et from hours_log where profile_id='${s.users.recruiter.id}' and description in ('${TAG} שמירה מהנייד','${TAG} שמירה נכשלת','${TAG} שמירה תקועה')`)
        const r = db.body[0]
        check(`[${w}] DB: exactly one row saved (the failed + hung attempts wrote nothing), 2.5 h, 15:00–17:30`, r.n === 1 && Number(r.h) === 2.5 && r.st === '15:00:00' && r.et === '17:30:00', JSON.stringify(r))
        await p.shot(`after-${w}-saved`)
        // edit sheet header
        await p.ev(`[...document.querySelectorAll('[data-testid=m-hours-row] button')].find(b=>b.innerText.includes('שמירה מהנייד')).click()`); await p.sleep(300)
        await p.clickText('עריכה'); await p.sleep(600)
        const eg = await sheetGeo(p)
        check(`[${w}] edit sheet: "עריכת דיווח" title + ✕ do not overlap, values loaded`, eg && eg.titleText === 'עריכת דיווח' && eg.close.r <= eg.title.l && eg.ins.filter((i) => i.type === 'time').map((i) => i.v).join() === '15:00:00,17:30:00' || eg.ins.filter((i) => i.type === 'time').map((i) => i.v).join() === '15:00,17:30', JSON.stringify(eg?.ins.map((i) => i.v)))
        await p.shot(`after-${w}-edit-sheet`)
      }
    }
    p.close()
  }
}

// ── empty state ──
seed('wipe-entries')
{
  const p = await launch('recruiter', 375, { height: 812, mobile: true })
  await p.nav(BASE + '/m/hours', 4500)
  check('[375] empty month: "אין דיווחים בחודש זה." + 0 rows + no horizontal scroll', (await p.ev(`document.querySelector('main').innerText.includes('אין דיווחים בחודש זה.')`)) && (await p.count('[data-testid=m-hours-row]')) === 0 && (await p.hscroll()))
  await p.shot('after-375-empty')
  // other /m pages share MobileShell (unchanged) — still no horizontal scroll
  for (const path of ['/m/attendance', '/m/profile']) { await p.nav(BASE + path, 3000); check(`[375] ${path} unchanged: no horizontal scroll`, await p.hscroll()) }
  p.close()
}
console.log(`\n${passes} passed, ${fails} failed`)
process.exit(fails ? 1 : 0)
