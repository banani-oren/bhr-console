// Repair 50 QA — mobile (375 / 390 / landscape 812x375) on the LIVE app: the admin's read-only /m/dashboard, and every other role unchanged.
// Real mobile UA + touch emulation (the hard lock is exercised for real). Throwaway [TEST-R50] users only. Nothing can send or write.
import { launch } from './cdp.mjs'
import { state } from './lib.mjs'

let fails = 0
const check = (n, c, x = '') => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + String(x).slice(0, 500)}`) }
const s = state()
const FORBIDDEN_BUTTONS = ['הפק', 'בדוק', 'PDF', 'הורד', 'שלח ללקוח', 'בטל הפקה', 'שלח תזכורת', 'פתח עסקה', 'פתח בדוחות חיוב']

const readMetrics = (p) => p.ev(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('button[data-testid^="m-"]')].map(b=>[b.dataset.testid,b.innerText.replace(/\\s+/g,' ').trim()])))`).then(JSON.parse)

// ── 1. the desktop numbers, read first, from the same moment ──
console.log('===== desktop reference (1440) =====')
let desktop
{
  const p = await launch('admin', 1440)
  await p.nav('https://app.banani-hr.com/', 8000); await p.closePopups(); await p.sleep(1500)
  desktop = await readMetrics(p)
  check('desktop: read ' + Object.keys(desktop).length + ' metric tiles', Object.keys(desktop).length >= 14, Object.keys(desktop).join())
  p.close()
}

async function mobileAdmin(width, height, label) {
  console.log(`\n===== admin on a phone ${label} (${width}x${height}) =====`)
  const p = await launch('admin', width, { height, mobile: true })
  const path = () => p.ev('location.pathname')
  check(`[${label}] after login the mobile lock lands on /m/dashboard (admin's /m index)`, await p.wait(`location.pathname==='/m/dashboard'`, 12000), await path())
  await p.sleep(2500)
  check(`[${label}] "דשבורד" is the FIRST bottom-nav tab, 4 tabs`, (await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=mobile-nav] a')].map(a=>a.innerText.trim()))`).then(JSON.parse)).join() === 'דשבורד,שעות,נוכחות,פרופיל')
  check(`[${label}] the "דשבורד" tab is the active one`, (await p.ev(`document.querySelector('[data-testid=mobile-nav] a')?.className.includes('text-purple-700')`)) === true)
  const mob = await readMetrics(p)
  const diff = Object.keys(desktop).filter((k) => desktop[k] !== mob[k])
  check(`[${label}] EVERY number equals the desktop number from the same moment (${Object.keys(desktop).length} tiles)`, diff.length === 0 && Object.keys(mob).length === Object.keys(desktop).length, diff.map((k) => `${k}: «${desktop[k]}» vs «${mob[k]}»`).join(' | '))
  // one tile per row
  const geo = await p.ev(`JSON.stringify([...document.querySelectorAll('button[data-testid^="m-"]')].map(b=>{const r=b.getBoundingClientRect();const pr=b.parentElement.getBoundingClientRect();return {id:b.dataset.testid,top:Math.round(r.top),w:Math.round(r.width),pw:Math.round(pr.width),l:Math.round(r.left),r:Math.round(r.right)}}))`).then(JSON.parse)
  const tops = geo.map((g) => g.top)
  check(`[${label}] tiles are laid out one per row (no two share a row, each fills its container)`, new Set(tops).size === tops.length && geo.every((g) => g.w >= g.pw - 2), JSON.stringify(geo.slice(0, 4)))
  check(`[${label}] tiles stay inside the viewport`, geo.every((g) => g.l >= 0 && g.r <= width), JSON.stringify(geo.filter((g) => g.l < 0 || g.r > width)))
  check(`[${label}] no horizontal page scroll on the dashboard`, await p.hscroll())
  check(`[${label}] RTL`, (await p.ev(`document.querySelector('[data-testid=mobile-dashboard]').closest('[dir]').dir`)) === 'rtl')
  const allowed = await p.ev(`[...document.querySelectorAll('a[href]')].filter(a=>!a.getAttribute('href').startsWith('/m/')).map(a=>a.getAttribute('href'))`)
  check(`[${label}] no link to anything outside /m/* anywhere on the page (no /clients, no /billing-reports)`, allowed.length === 0, JSON.stringify(allowed))
  check(`[${label}] no "פתח בדוחות חיוב" link, no action buttons on the page`, (await p.count('[data-testid=late-open-reports]')) === 0 && (await p.count('[data-testid=paperless-actions]')) === 0 && (await p.count('[data-testid=drill-remind-btn]')) === 0)
  await p.shot(`m${label}-dashboard`)

  // every tile → sheet
  const ids = Object.keys(mob).filter((k) => !k.startsWith('m-bonus-'))
  const bonus = Object.keys(mob).filter((k) => k.startsWith('m-bonus-'))
  check(`[${label}] bonus tiles are plain (not clickable — /bonuses would bounce back to /m)`, (await Promise.all(bonus.map((b) => p.ev(`document.querySelector('[data-testid="${b}"]').disabled`)))).every((x) => x === true), bonus.join())
  let opened = 0, sheetsOk = true, domOk = true, totalsOk = true, scrollOk = true, noteBad = []
  let emptySeen = false, groupSeen = false
  for (const id of ids) {
    const disabled = await p.ev(`document.querySelector('[data-testid="${id}"]').disabled`)
    if (disabled) continue
    await p.clickTid(id); await p.sleep(700)
    const info = await p.ev(`(()=>{const d=document.querySelector('[data-testid=drilldown-dialog]'); if(!d) return null; const r=d.getBoundingClientRect(); const t=document.querySelector('[data-testid=drill-totals]'); const tr=t?.getBoundingClientRect();
      const btns=[...d.querySelectorAll('button')].map(b=>b.innerText.trim()); const anchors=[...d.querySelectorAll('a')].length;
      return JSON.stringify({variant:d.dataset.variant,left:Math.round(r.left),top:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height),totals:!!t,tBottom:tr?Math.round(tr.bottom):null,tTop:tr?Math.round(tr.top):null,btns,anchors,empty:!!d.querySelector('[data-testid=drill-empty]'),groups:d.querySelectorAll('[data-testid=drill-group]').length,rows:d.querySelectorAll('[data-testid=drill-row]').length,
        bad:['drill-open-deal','drill-client-link','paperless-actions','drill-remind-btn','drill-link','drill-remind-later','drill-group-action'].filter(x=>d.querySelector('[data-testid='+x+']')), title:d.querySelector('[data-testid=drill-title]')?.innerText, dir:d.getAttribute('dir')})})()`).then((x) => (x ? JSON.parse(x) : null))
    if (!info) { sheetsOk = false; noteBad.push(id + ': no sheet'); continue }
    opened++
    if (info.variant !== 'sheet' || info.left > 1 || info.top > 1 || info.w < width - 2 || info.h < height - 2 || info.dir !== 'rtl') { sheetsOk = false; noteBad.push(`${id}: sheet geometry ${JSON.stringify(info)}`) }
    if (!info.empty && (!info.totals || info.tBottom > height + 1 || info.tTop < 0)) { totalsOk = false; noteBad.push(`${id}: totals ${info.tTop}-${info.tBottom}`) }
    if (info.bad.length || info.anchors > 0 || info.btns.some((b) => FORBIDDEN_BUTTONS.includes(b))) { domOk = false; noteBad.push(`${id}: forbidden ${JSON.stringify([info.bad, info.anchors, info.btns.filter((b) => FORBIDDEN_BUTTONS.includes(b))])}`) }
    if (!(await p.hscroll())) { scrollOk = false; noteBad.push(`${id}: hscroll`) }
    if (info.empty) emptySeen = true
    if (info.groups > 0) groupSeen = true
    if (id === 'm-r3') await p.shot(`m${label}-sheet-r3`)
    // the sheet's own scroller must not overflow horizontally either
    if (!(await p.ev(`(()=>{const s=document.querySelector('[data-testid=drill-scroll]'); return !s || s.scrollWidth<=s.clientWidth+1})()`))) { scrollOk = false; noteBad.push(`${id}: sheet hscroll`) }
    await p.key('Escape'); await p.sleep(450)
    if ((await p.count('[data-testid=drilldown-dialog]')) !== 0) await p.ev(`document.querySelector('[data-testid=drilldown-dialog] [data-slot=dialog-close]')?.click()`), await p.sleep(450)
  }
  check(`[${label}] all ${opened} clickable tiles open a full-height SHEET (full width, RTL)`, sheetsOk && opened >= 12, noteBad.join(' | '))
  check(`[${label}] the totals row stays visible inside the viewport in every sheet`, totalsOk, noteBad.join(' | '))
  check(`[${label}] DOM: no "הפק" / "פתח עסקה" / "שלח תזכורת" / action / link inside ANY sheet (and no /clients link)`, domOk, noteBad.join(' | '))
  check(`[${label}] no horizontal scroll in any sheet or the page behind it`, scrollOk, noteBad.join(' | '))
  check(`[${label}] a group-by-client sheet was exercised (באיחור / נותר לגבות)`, groupSeen)
  console.log(`   info: empty-state sheet ${emptySeen ? 'seen ("אין פריטים")' : 'not present in current data'}`)

  // sorting inside the באיחור sheet
  await p.clickTid('m-r3'); await p.sleep(700)
  const firstAmt = () => p.ev(`document.querySelector('[data-testid=drill-group] p.font-semibold.whitespace-nowrap')?.innerText ?? [...document.querySelectorAll('[data-testid=drill-group]')][0]?.innerText.split('\\n').pop()`)
  const order = () => p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=drill-group] [data-testid=drill-client-text]')].map(x=>x.innerText))`).then(JSON.parse)
  const before = await order()
  await p.ev(`document.querySelector('[data-testid=drill-sort-dir]').click()`); await p.sleep(400)
  const after = await order()
  check(`[${label}] sorting works: flipping the direction reverses the client order`, before.length > 1 && JSON.stringify(before) === JSON.stringify([...after].reverse()), JSON.stringify([before, after]))
  await p.ev(`(()=>{const s=document.querySelector('[data-testid=drill-sort]');const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(s,'client');s.dispatchEvent(new Event('change',{bubbles:true}))})()`); await p.sleep(400)
  const byName = await order()
  check(`[${label}] sorting by client name orders the groups by name (same comparer as the desktop table, ascending)`, byName.length > 1 && JSON.stringify(byName) === JSON.stringify([...byName].sort((x, y) => x.localeCompare(y, 'he', { numeric: true }))), JSON.stringify(byName.slice(0, 4)))
  await p.key('Escape'); await p.sleep(400)

  // the other tabs still work
  for (const [tab, urlPart, mustHave] of [['שעות', '/m/hours', null], ['נוכחות', '/m/attendance', null], ['פרופיל', '/m/profile', 'התנתק מהמכשיר']]) {
    await p.ev(`[...document.querySelectorAll('[data-testid=mobile-nav] a')].find(a=>a.innerText.trim()==='${tab}').click()`); await p.sleep(2500)
    const body = await p.ev('document.body.innerText')
    check(`[${label}] tab "${tab}" works (${urlPart})`, (await path()) === urlPart && body.length > 60 && !/something went wrong|שגיאה בלתי צפויה/i.test(body) && (!mustHave || body.includes(mustHave)), body.slice(0, 120))
    check(`[${label}] tab "${tab}": no horizontal scroll`, await p.hscroll())
  }
  await p.ev(`[...document.querySelectorAll('[data-testid=mobile-nav] a')][0].click()`); await p.sleep(2500)
  check(`[${label}] tapping "דשבורד" returns to /m/dashboard`, (await path()) === '/m/dashboard')

  // direct /m → the dashboard (admin)
  await p.nav('https://app.banani-hr.com/m', 5000)
  check(`[${label}] /m for admin → /m/dashboard`, (await path()) === '/m/dashboard', await path())
  // a desktop route typed on the phone still bounces back (hard lock unchanged) — to /m then /m/dashboard
  await p.nav('https://app.banani-hr.com/clients', 5000)
  check(`[${label}] hard lock unchanged: /clients on a phone → back to /m/dashboard`, (await path()) === '/m/dashboard', await path())
  await p.nav('https://app.banani-hr.com/billing-reports', 5000)
  check(`[${label}] hard lock unchanged: /billing-reports on a phone → back inside /m`, (await path()).startsWith('/m'), await path())

  // refresh + states
  await p.nav('https://app.banani-hr.com/m/dashboard', 7000)
  const restBefore = await p.ev('window.__r50.rest.length')
  await p.clickTid('mobile-refresh'); await p.sleep(2500)
  check(`[${label}] "רענן" refetches the picture`, (await p.ev('window.__r50.rest.length')) > restBefore, restBefore)
  await p.injectNext(null, '/rest/v1/billing_events', 6000)
  await p.nav('https://app.banani-hr.com/m/dashboard', 2800)
  check(`[${label}] LOADING state ("טוען תמונת מצב…") is shown while data loads`, (await p.count('[data-testid=picture-loading]')) === 1 || (await p.text('[data-testid=mobile-dashboard]'))?.includes('טוען'), await p.text('[data-testid=mobile-dashboard]'))
  p.close()

  const e = await launch('admin', width, { height, mobile: true })
  await e.sleep(500)
  await e.injectNext('/rest/v1/billing_events')
  await e.nav('https://app.banani-hr.com/m/dashboard', 8500)
  check(`[${label}] ERROR state: "לא ניתן לטעון את תמונת המצב" + retry button, nothing else breaks`, (await e.count('[data-testid=picture-error]')) === 1 && (await e.hscroll()), await e.text('[data-testid=mobile-dashboard]'))
  await e.shot(`m${label}-error`)
  e.close()
}

await mobileAdmin(375, 812, '375')
await mobileAdmin(390, 844, '390')
await mobileAdmin(812, 375, 'landscape')

// ── other roles: /m exactly as before, /m/dashboard bounces, no shekel figure ──
for (const role of ['administration', 'recruiter']) {
  console.log(`\n===== ${role} on a phone (375) =====`)
  const p = await launch(role, 375, { height: 812, mobile: true })
  await p.sleep(2500)
  const path = () => p.ev('location.pathname')
  check(`[${role}] lands on /m (the section picker, unchanged)`, (await path()) === '/m', await path())
  const landing = await p.ev('document.body.innerText')
  check(`[${role}] /m shows the unchanged picker: שעות + נוכחות + פרופיל + התנתק, no דשבורד`, ['שעות', 'נוכחות', 'פרופיל', 'התנתק'].every((w) => landing.includes(w)) && !landing.includes('דשבורד') && !landing.includes('תמונת מצב'), landing.slice(0, 200))
  check(`[${role}] /m: no shekel figure`, !/[₪]/.test(landing))
  check(`[${role}] /m: no horizontal scroll`, await p.hscroll())
  await p.nav('https://app.banani-hr.com/m/dashboard', 4500)
  check(`[${role}] typing /m/dashboard → redirected to /m`, (await path()) === '/m', await path())
  check(`[${role}] …and no dashboard markup rendered`, (await p.count('[data-testid=mobile-dashboard]')) === 0 && (await p.count('[data-testid=status-picture]')) === 0)
  await p.nav('https://app.banani-hr.com/m/hours', 4500)
  const nav = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=mobile-nav] a')].map(a=>a.innerText.trim()))`).then(JSON.parse)
  check(`[${role}] bottom nav = שעות · נוכחות · פרופיל (3 tabs, no דשבורד)`, nav.join() === 'שעות,נוכחות,פרופיל', nav.join())
  const hours = await p.ev('document.body.innerText')
  check(`[${role}] /m/hours: no shekel figure, no horizontal scroll`, !/[₪]/.test(hours) && (await p.hscroll()))
  for (const tab of ['/m/attendance', '/m/profile']) {
    await p.nav('https://app.banani-hr.com' + tab, 4000)
    check(`[${role}] ${tab} renders, no ₪`, (await path()) === tab && !/[₪]/.test(await p.ev('document.body.innerText')) && (await p.hscroll()))
  }
  p.close()
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exitCode = fails ? 1 : 0
