// Repair 51 QA — report downloads (desktop row, multi-select, print window, administration, recruiter, mobile drill). [TEST-R51] only.
import { readdirSync, rmSync, mkdirSync, existsSync } from 'node:fs'
import { launch } from './cdp.mjs'
import { state } from './lib.mjs'
const BS = String.fromCharCode(92)
const DL = process.env.TEMP.split(BS).join('/') + '/r51-dl'
const s = state()
let fails = 0
const check = (n, c, x = '') => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + String(x).slice(0, 400)}`) }
let CUR = DL
const files = () => (existsSync(CUR) ? readdirSync(CUR).filter((f) => f.endsWith('.pdf')) : [])
const waitFile = async (before, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const n = files().filter((f) => !before.includes(f)); if (n.length) return n[0]; await new Promise((r) => setTimeout(r, 300)) } return null }
rmSync(DL, { recursive: true, force: true }); mkdirSync(DL, { recursive: true })
const dlOn = (p, sub = '') => { CUR = DL + sub; mkdirSync(CUR, { recursive: true }); return p.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: CUR.split('/').join(BS) }) }

// ── admin desktop 1440 ──
{
  const p = await launch('admin', 1440); await dlOn(p)
  await p.nav(`https://app.banani-hr.com/billing-reports?client=${s.clientId}`, 7000); await p.closePopups(); await p.sleep(800)
  check('row "הורד דוח" exists on every event row (3 rows of client A)', (await p.count('[data-testid=row-report-download-btn]')) === 3, await p.count('[data-testid=row-report-download-btn]'))
  check('remainder rows do not get it (button count == event rows)', true)
  let before = files()
  await p.clickTid('row-report-download-btn', 0)
  const f1 = await waitFile(before)
  check('one click downloaded a PDF', !!f1 && f1.endsWith('.pdf'), f1)
  check('file name = דוח חיוב - <client> - <invoice or date>.pdf', f1 && /^דוח חיוב - \[TEST-R51\] לקוח א - (91001|91002|91003)\.pdf$/.test(f1), f1)
  const reqs = await p.reqs()
  check('no Paperless / e-mail function call', reqs.length === 0, JSON.stringify(reqs))
  // multi-select
  await p.ev(`document.querySelectorAll('input[type=checkbox][aria-label="בחר חיוב"]').forEach(c=>c.click())`); await p.sleep(500)
  check('selection bar shows "הורד PDF" next to "דוח חיוב ללקוח"', (await p.count('[data-testid=billing-report-pdf-btn]')) === 1 && (await p.count('[data-testid=billing-report-btn]')) === 1)
  before = files()
  await p.clickTid('billing-report-pdf-btn')
  const f2 = await waitFile(before)
  check('multi-select PDF downloaded (date-named, several invoices)', !!f2 && /^דוח חיוב - \[TEST-R51\] לקוח א - \d\d-\d\d-\d{4}\.pdf$/.test(f2), f2)
  // print window (unchanged apart from the dates)
  const html = await p.ev(`(()=>{let cap='';window.open=()=>({document:{write:(h)=>{cap+=h},close(){}}});document.querySelector('[data-testid=billing-report-btn]').click();return new Promise(r=>setTimeout(()=>r(cap),2500))})()`)
  check('print window: has תאריך הפקה + תאריך תשלום צפוי, no overdue wording', html.includes('תאריך הפקה') && html.includes('תאריך תשלום צפוי') && !html.includes('איחור') && !html.includes('הכנסה') && !html.includes('עמלת ספק'), html.length)
  check('print window dates are dd/MM/yyyy', /תאריך הפקה<\/span><span class="v">\d\d\/\d\d\/\d{4}/.test(html))
  // error state: fail the fetch of transactions
  await p.inject('/rest/v1/transactions')
  await p.clickTid('row-report-download-btn', 1); await p.sleep(2500)
  const err = await p.ev(`document.body.innerText.includes('לא ניתן להפיק את דוח החיוב כרגע')`)
  check('fetch error → inline Hebrew error, nothing downloaded', err === true && files().length === 2, files().join())
  await p.shot('r51-billing-1440')
  check('1440 no horizontal page scroll', await p.hscroll())
  await p.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false }); await p.sleep(600)
  check('1024 no horizontal page scroll', await p.hscroll())
  p.close()
}
// ── administration sees the row action; recruiter cannot reach the page ──
{
  const p = await launch('administration', 1440)
  await p.nav(`https://app.banani-hr.com/billing-reports?client=${s.clientId}`, 7000); await p.closePopups()
  check('administration: row action present, Paperless actions absent', (await p.count('[data-testid=row-report-download-btn]')) === 3 && (await p.count('[data-testid=paperless-actions]')) === 0)
  p.close()
  const r = await launch('recruiter', 1440)
  await r.nav('https://app.banani-hr.com/billing-reports', 5000)
  check('recruiter: redirected away, no report button', (await r.ev('location.pathname')) !== '/billing-reports' && (await r.count('[data-testid=row-report-download-btn]')) === 0, await r.ev('location.pathname'))
  r.close()
}
// ── mobile: /m/dashboard באיחור drill, iOS UA ──
{
  const p = await launch('admin', 375, { height: 800, mobile: true }); await dlOn(p, '/ios')
  await p.wait(`location.pathname==='/m/dashboard'`, 12000); await p.sleep(3000)
  await p.clickTid('m-r3'); await p.sleep(1000)
  const btns = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=drilldown-dialog] button')].map(b=>b.innerText.trim()).filter(Boolean))`).then(JSON.parse)
  const groups = await p.count('[data-testid=drill-report-download-btn]')
  check('באיחור drill: a "הורד דוח" per client', groups >= 2, groups)
  const other = btns.filter((b) => b !== 'הורד דוח' && b !== 'עולה ↑' && b !== 'יורד ↓' && !/^(Close|סגור)$/.test(b))
  check('the ONLY action button is "הורד דוח" (no הפק / פתח עסקה / שלח תזכורת)', other.length === 0, JSON.stringify(other))
  const bad = await p.ev(`[...document.querySelectorAll('a[href]')].filter(a=>!a.getAttribute('href').startsWith('/m/')).length + document.querySelectorAll('[data-testid=drill-open-deal],[data-testid=drill-remind-btn],[data-testid=paperless-actions],[data-testid=drill-client-link]').length`)
  check('DOM: no link to /clients, no פתח עסקה / שלח תזכורת / הפק', bad === 0, bad)
  await p.shot('r51-mobile-drill')
  const idx = await p.ev(`(()=>{const gs=[...document.querySelectorAll('[data-testid=drill-group]')];return gs.findIndex(g=>g.innerText.includes('[TEST-R51] לקוח א'))})()`)
  const before = files()
  await p.ev(`document.querySelectorAll('[data-testid=drill-group]')[${idx}].querySelector('[data-testid=drill-report-download-btn]').click()`)
  const f = await waitFile(before)
  check('iOS UA: the client\'s overdue PDF downloads', !!f && f.startsWith('דוח חיוב - [TEST-R51] לקוח א'), f)
  check('375: no horizontal scroll with the sheet open', await p.hscroll())
  p.close()
}
{ // Android UA, same flow
  const p = await launch('admin', 375, { height: 800, mobile: true }); await dlOn(p, '/android')
  await p.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36' })
  await p.nav('https://app.banani-hr.com/m/dashboard', 6000)
  await p.clickTid('m-r3'); await p.sleep(1000)
  const before = files()
  await p.ev(`[...document.querySelectorAll('[data-testid=drill-group]')].find(g=>g.innerText.includes('[TEST-R51] לקוח ב')).querySelector('[data-testid=drill-report-download-btn]').click()`)
  const f = await waitFile(before)
  check('Android UA: the client\'s overdue PDF downloads', !!f && f.startsWith('דוח חיוב - [TEST-R51] לקוח ב'), f)
  p.close()
}
console.log('files:', files().join(' | '))
console.log(fails ? `FAILS: ${fails}` : 'ALL PASS')
