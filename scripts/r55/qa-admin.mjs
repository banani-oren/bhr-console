// Repair 55 QA — LIVE admin console: "שלח קישור למילוי" for the DEACTIVATED [TEST-R55] employee N, November 2026.
// node scripts/r55/qa-admin.mjs create|after   (create: 1440 + 1024 dialog, copy, WhatsApp text, status, revoke;
//                                                after: status after open + approval via link, PDF approval line)
import { readdirSync, rmSync, mkdirSync, existsSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { launch } from './cdp.mjs'
import { check, done, state, saveState } from './lib.mjs'
const s = state(); const N = s.users.N
const H = (t) => JSON.stringify(t)
const mode = process.argv[2]
const BS = String.fromCharCode(92)
const DL = process.env.TEMP.split(BS).join('/') + '/r55-dl'
const mouseClick = async (p, expr) => {
  const r = JSON.parse(await p.ev(`(()=>{const e=${expr};if(!e)return 'null';e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();return JSON.stringify({x:b.x+b.width/2,y:b.y+b.height/2})})()`))
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 })
  return true
}
const pick = async (p, idx, text) => {
  await mouseClick(p, `document.querySelectorAll('[data-testid=report-filters] [role=combobox]')[${idx}]`); await p.sleep(500)
  const ok = await mouseClick(p, `[...document.querySelectorAll('[role=option]')].find(x=>x.innerText.trim()===${H(text)})`); await p.sleep(500)
  return ok
}
const openMonth = async (p) => {
  await p.nav('https://app.banani-hr.com/attendance', 5000); await p.closePopups(); await p.sleep(500)
  check('pick N — shown "(לא פעיל)"', await pick(p, 0, `${N.name} (לא פעיל)`))
  await p.ev(`(()=>{const i=[...document.querySelectorAll('[data-testid=report-filters] input[type=date]')];const set=(el,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))};set(i[0],'2026-11-01');set(i[1],'2026-11-30');return 1})()`)
  await p.sleep(300); await p.clickText('הפק דוח'); await p.sleep(4500)
  return p.wait(`document.querySelectorAll('[data-testid=admin-month-view]').length===1`, 10000)
}
const strip = (p) => p.ev(`JSON.stringify((()=>{const s=document.querySelector('[data-testid=approval-strip]');const btns=[...s.querySelectorAll('button')].map(b=>b.innerText.trim());return {status:s.querySelector('[data-testid=approval-status]')?.innerText,link:s.querySelector('[data-testid=fill-link-status]')?.innerText??null,linkState:s.querySelector('[data-testid=fill-link-status]')?.dataset.state??null,btns,fillDisabled:s.querySelector('[data-testid=fill-link-btn]')?.disabled}})())`).then(JSON.parse)
const createLink = async (p, w) => {
  await mouseClick(p, `document.querySelector('[data-testid=fill-link-btn]')`)
  check(`[${w}] dialog opens`, await p.wait(`!!document.querySelector('[data-testid=fill-link-dialog]')`, 10000))
  const d = await p.ev(`JSON.stringify({url:document.querySelector('[data-testid=fill-link-url]').value,exp:document.querySelector('[data-testid=fill-link-expiry]').innerText,wa:document.querySelector('[data-testid=fill-link-whatsapp]').href,dir:document.querySelector('[data-testid=fill-link-dialog]').getAttribute('dir'),text:document.querySelector('[data-testid=fill-link-dialog]').innerText})`).then(JSON.parse)
  return d
}

if (mode === 'create') {
  for (const w of [1440, 1024]) {
    const p = await launch('admin', w)
    await p.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: 'https://app.banani-hr.com' })
    check(`[${w}] month view of N (deactivated)`, await openMonth(p))
    let st = await strip(p)
    check(`[${w}] strip buttons: "שלח לעובד/ת לתיקון ואישור" then "שלח קישור למילוי" next to it, הורד PDF kept`, JSON.stringify(st.btns) === H(['שלח לעובד/ת לתיקון ואישור', 'שלח קישור למילוי', 'הורד PDF']), st.btns)
    check(`[${w}] no horizontal page scroll`, await p.hscroll())
    await p.shot(`admin-${w}-strip`)
    const d = await createLink(p, w)
    check(`[${w}] URL https://app.banani-hr.com/fill/<43 chars>`, /^https:\/\/app\.banani-hr\.com\/fill\/[A-Za-z0-9_-]{43}$/.test(d.url), d.url)
    check(`[${w}] "בתוקף עד dd/MM/yyyy HH:mm"`, /^בתוקף עד \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/.test(d.exp), d.exp)
    check(`[${w}] dialog RTL + "העתק קישור" + "שלח בוואטסאפ"`, d.dir === 'rtl' && d.text.includes('העתק קישור') && d.text.includes('שלח בוואטסאפ'))
    const waText = decodeURIComponent(d.wa.replace('https://wa.me/?text=', ''))
    const expDate = d.exp.slice(9, 19)
    check(`[${w}] WhatsApp text exact`, d.wa.startsWith('https://wa.me/?text=') && waText === `היי [TEST-R55], מצרף קישור לדוח הנוכחות של נובמבר 2026. נא להשלים ימים חסרים ולאשר: ${d.url} (הקישור בתוקף עד ${expDate})`, waText)
    await p.clickTid('fill-link-copy'); await p.sleep(600)
    const clip = await p.ev(`navigator.clipboard.readText().catch(e=>'ERR '+e.message)`)
    check(`[${w}] "העתק קישור" copies the URL ("הועתק")`, clip === d.url && (await p.text('[data-testid=fill-link-copy]')) === 'הועתק', clip)
    await p.shot(`admin-${w}-dialog`)
    await p.key('Escape'); await p.sleep(1500)
    st = await strip(p)
    check(`[${w}] strip: "ממתין לאישור …", link "קישור נשלח dd/MM · נפתח 0 פעמים · בתוקף עד …"`, /^ממתין לאישור /.test(st.status) && /^קישור מילוי: קישור נשלח \d{2}\/\d{2} · נפתח 0 פעמים · בתוקף עד \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}בטל קישור$/.test(st.link.replace(/\n/g, '')), st)
    check(`[${w}] "שלח לעובד/ת לתיקון ואישור" hidden once requested (Repair 52 unchanged); "שלח קישור למילוי" still offered`, !st.btns.includes('שלח לעובד/ת לתיקון ואישור') && st.btns.includes('שלח קישור למילוי'))
    if (w === 1440) {
      await p.clickTid('fill-link-revoke'); await p.sleep(2500)
      st = await strip(p)
      check('[1440] "בטל קישור" → "בוטל"', st.linkState === 'revoked' && st.link.includes('בוטל'), st)
      s.revokedUrl = d.url
    } else {
      s.liveUrl = d.url // the link used by the public QA
    }
    check(`[${w}] no horizontal page scroll (with the link line)`, await p.hscroll())
    await p.shot(`admin-${w}-status`)
    p.close()
  }
  saveState(s)
}

if (mode === 'after') {
  const p = await launch('admin', 1440)
  check('[after] month view', await openMonth(p))
  const st = await strip(p)
  console.log(JSON.stringify(st))
  check('[after] strip: "אושר ע״י {name} דרך קישור מילוי בתאריך dd/MM/yyyy HH:mm"', new RegExp(`^אושר ע״י \\[TEST-R55\\] עובד N דרך קישור מילוי בתאריך \\d{2}/\\d{2}/\\d{4} \\d{2}:\\d{2}$`).test(st.status), st.status)
  check('[after] link line "שומש — אושר ב-…"', st.linkState === 'used' && /שומש — אושר ב-\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/.test(st.link), st.link)
  check('[after] "פתח מחדש לתיקון" offered; "שלח קישור למילוי" disabled with the reopen hint', st.btns.includes('פתח מחדש לתיקון') && st.fillDisabled === true && (await p.ev(`document.querySelector('[data-testid=fill-link-wrap]').title`)).includes('פתח מחדש לתיקון'))
  await p.shot('admin-after-approved')
  rmSync(DL, { recursive: true, force: true }); mkdirSync(DL, { recursive: true })
  await p.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.split('/').join(BS) })
  await p.clickTid('attendance-pdf-btn')
  let f = null; for (let i = 0; i < 60 && !f; i++) { await p.sleep(400); f = (existsSync(DL) ? readdirSync(DL) : []).find((x) => x.endsWith('.pdf')) }
  check('[after] PDF downloads', !!f, f)
  if (f) {
    copyFileSync(`${DL}/${f}`, `${DL}/approved-via-link.pdf`)
    execFileSync('node', ['scripts/r46/raster.mjs', `${DL}/approved-via-link.pdf`, `${DL}/approved-via-link.png`], { stdio: 'inherit' })
    console.log('   PDF raster →', `${DL}/approved-via-link.png`)
  }
  p.close()
}
done()
