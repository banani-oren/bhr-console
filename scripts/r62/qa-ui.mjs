// Repair 62 QA — UI of /cashflow (live by default; R62_BASE=http://localhost:4173 for a local preview).
//   node scripts/r62/qa-ui.mjs            → admin at 1440 and 1024 (full flow at 1440), מנהלה + recruiter, /m at 375
// Needs `node scripts/r62/reconcile.mjs` first (out/forecast.json = the engine's months on the same real data).
// Writes only [TEST-R62] rows (an expense, a bank balance) and restores the settings; everything is removed at the end.
import { readFileSync } from 'node:fs'
import { launch, sleep, BASE } from './cdp.mjs'
import { sql, TAG, check, summary } from './lib.mjs'

const forecast = JSON.parse(readFileSync('scripts/r62/out/forecast.json', 'utf8'))
const ym0 = forecast.today.slice(0, 7)
const HE = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
const label = (ym) => `${HE[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
// '‏‎-24,533.82 ‏₪' → -24534 (whole shekels, rounded); '—' → 0
const shekels = (txt) => { if (txt == null) return null; const all = txt.match(/(-|−)?\d[\d,]*(\.\d+)?/g); if (!all) return 0; return Math.round(Number(all[all.length - 1].replace(/,/g, '').replace('−', '-'))) } // the LAST number (a row label may hold a count)
const settings0 = (await sql('select * from cashflow_settings')).body[0]
console.log('base', BASE)

async function adminRun(width, full) {
  console.log(`\n── admin @ ${width} ──`)
  const p = await launch('admin', width)
  await p.closePopups()
  await p.nav('/cashflow', 5000)
  await p.closePopups()
  const ok = await p.wait(`!!document.querySelector('[data-testid=cashflow-table]')`, 15000)
  check(`[${width}] page renders the table`, ok)
  // sidebar: right after דוחות חיוב, admin only
  const nav = await p.ev(`JSON.stringify([...document.querySelectorAll('aside a')].map(a=>a.getAttribute('href')))`).then(JSON.parse)
  check(`[${width}] sidebar item "תזרים" right after "דוחות חיוב"`, nav.indexOf('/cashflow') === nav.indexOf('/billing-reports') + 1, nav.join(' '))
  check(`[${width}] sidebar label`, (await p.ev(`[...document.querySelectorAll('aside a')].find(a=>a.getAttribute('href')==='/cashflow')?.innerText.trim()`)) === 'תזרים')
  // header
  check(`[${width}] 12 month columns, current month first`, (await p.count('[data-testid^=cf-month-]')) === 12 && (await p.tidText(`cf-month-${ym0}`))?.startsWith(label(ym0)))
  const xs = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid^=cf-month-]')].slice(0,2).map(e=>e.getBoundingClientRect().x))`).then(JSON.parse)
  check(`[${width}] RTL: the current month is right of the next one`, xs[0] > xs[1])
  check(`[${width}] page dir rtl`, (await p.ev(`getComputedStyle(document.querySelector('[data-testid=cashflow-table]')).direction`)) === 'rtl')
  check(`[${width}] no horizontal page scroll`, await p.hscroll())
  const wrap = await p.ev(`(()=>{const w=document.querySelector('[data-testid=cashflow-table-wrap]');return JSON.stringify({sw:w.scrollWidth,cw:w.clientWidth,ow:getComputedStyle(w).overflowX})})()`).then(JSON.parse)
  if (width <= 1100) check(`[${width}] the table scrolls inside its card`, wrap.sw > wrap.cw && wrap.ow === 'auto', JSON.stringify(wrap))
  else check(`[${width}] table wrapper is its own scroll area`, wrap.ow === 'auto', JSON.stringify(wrap))
  check(`[${width}] first column sticky`, (await p.ev(`getComputedStyle(document.querySelector('[data-testid=cashflow-table] tbody th')).position`)) === 'sticky')
  if (width <= 1100) {
    await p.ev(`document.querySelector('[data-testid=cashflow-table-wrap]').scrollLeft=-400;1`)
    await sleep(300)
    const stuck = await p.ev(`(()=>{const th=document.querySelector('[data-testid=cashflow-table] tbody th');const w=document.querySelector('[data-testid=cashflow-table-wrap]');return Math.abs(th.getBoundingClientRect().right-w.getBoundingClientRect().right)<3})()`)
    check(`[${width}] after scrolling sideways the row labels stay on the right`, stuck)
    await p.ev(`document.querySelector('[data-testid=cashflow-table-wrap]').scrollLeft=0;1`)
  }
  check(`[${width}] chart rendered (bars + closing line)`, await p.wait(`document.querySelectorAll('[data-testid=cashflow-chart] .recharts-bar-rectangle, [data-testid=cashflow-chart] .recharts-line-curve').length > 0`, 5000))
  // empty state (no bank balance yet)
  const noBal = (await sql(`select count(*)::int n from cashflow_bank_balances`)).body[0].n === 0
  if (noBal) {
    check(`[${width}] empty state: "לא הוזנה יתרת בנק" in the header and the notice`, (await p.tidText('cf-no-balance')) === 'לא הוזנה יתרת בנק' && !!(await p.tidText('cf-notice-no-balance')))
    check(`[${width}] empty state: opening of month 1 = ₪0 (shown "—")`, (await p.tidText(`cf-opening-${ym0}`)) === '—')
    // the engine on the same data
    let same = true
    for (const m of forecast.months) {
      const ui = shekels(await p.tidText(`cf-closing-${m.key}`))
      if (ui !== Math.round(m.closing / 100)) { same = false; console.log('   closing diff', m.key, ui, m.closing) }
    }
    check(`[${width}] all 12 closing cells = the engine on the same data (reconcile.mjs)`, same)
    check(`[${width}] negative closing is red`, (await p.ev(`(()=>{const b=[...document.querySelectorAll('[data-testid^=cf-closing-]')].find(x=>x.dataset.negative==='1');return b?b.className:''})()`)).includes('text-red-600') || forecast.months.every((m) => m.closing >= 0))
  }
  await p.shot(`cashflow-${width}`)
  if (!full) { console.log('   guard', JSON.stringify((await p.guard()).blocked)); p.close(); return }

  // ── drill-downs ──
  await p.clickTid(`cf-invoiced-${ym0}`)
  check('drill: "חשבונות שהופקו" opens with its lines', await p.wait(`!!document.querySelector('[data-testid=drilldown-dialog]') && document.querySelector('[data-testid=drilldown-dialog]').innerText.includes('חשבונות שהופקו')`))
  const dlg = await p.ev(`(()=>{const d=document.querySelector('[data-testid=drilldown-dialog]');return JSON.stringify({dir:d.getAttribute('dir'),rows:d.querySelectorAll('tbody tr').length,txt:d.innerText.slice(0,400)})})()`).then(JSON.parse)
  check('drill dialog is RTL with rows', dlg.dir === 'rtl' && dlg.rows > 0, `${dlg.rows} rows`)
  await p.shot('drill-invoiced')
  await p.escape()
  await p.clickTid(`cf-closing-${ym0}`)
  await p.wait(`!!document.querySelector('[data-testid=drilldown-dialog]')`)
  const closingDrill = await p.ev(`(()=>{const d=document.querySelector('[data-testid=drilldown-dialog]');const f=d.querySelector('tfoot');return JSON.stringify({title:d.innerText.split('\\n')[0],foot:f?f.innerText:null})})()`).then(JSON.parse)
  const cellClose = await p.tidText(`cf-closing-${ym0}`)
  check('drill: "יתרת סגירה" totals row = the cell', closingDrill.foot && shekels(closingDrill.foot.split('\n').pop()) !== null && Math.abs(shekels(closingDrill.foot) - shekels(cellClose)) <= 1, `${closingDrill.foot} vs ${cellClose}`)
  await p.escape()
  await p.clickTid('cf-cat-toggle-payroll')
  await sleep(400)
  const payrollRows = await p.count('[data-testid^=cf-item-row-]')
  check('category expands to its items (שכר)', payrollRows >= 7, `${payrollRows} rows`)
  const bonusRow = await p.ev(`!!document.querySelector('[data-testid^="cf-item-row-bonus:"]')`)
  check('bonus row "בונוס …" appears under שכר', bonusRow)
  await p.ev(`document.querySelector('[data-testid^="cf-item-bonus:"][data-testid$="${forecast.months[1].key}"]')?.click();1`)
  check('drill on the bonus cell of next month opens "בונוס …"', await p.wait(`document.querySelector('[data-testid=drilldown-dialog]')?.innerText.includes('בונוס') === true`))
  const bonusTxt = await p.ev(`document.querySelector('[data-testid=drilldown-dialog]')?.innerText ?? ''`)
  check('the bonus line says תחזית and its work month', bonusTxt.includes('תחזית') && bonusTxt.includes(label(ym0)))
  await p.escape()
  await p.clickTid('cf-cat-toggle-taxes'); await sleep(300)
  check('taxes expand to מס הכנסה / ביטוח לאומי / מע"מ / מקדמות', await p.ev(`['מס הכנסה','ביטוח לאומי','מע"מ','מקדמות מס הכנסה'].every(n=>[...document.querySelectorAll('[data-testid^=cf-item-row-] th')].some(th=>th.innerText.trim().startsWith(n)))`))
  check('"לבדיקה" badge on מס הכנסה with the note as tooltip', await p.ev(`[...document.querySelectorAll('[data-testid^=cf-item-row-] th span[title]')].some(s=>s.innerText==='לבדיקה'&&s.title.startsWith('לבדוק עם עידית'))`))
  await p.ev(`document.querySelector('[data-testid="cf-item-vat-${forecast.months[1].key}"]')?.click();1`)
  const vatTxt = await p.wait(`document.querySelector('[data-testid=drilldown-dialog]')?.innerText.includes('עסקאות') === true`)
  check('VAT drill explains: עסקאות − תשומות of the work month', vatTxt)
  await p.escape()
  await p.shot('expanded-1440')

  // ── toggles ──
  const ovBefore = await p.tidText(`cf-overdue-${ym0}`)
  await p.clickTid('cf-toggle-overdue'); await sleep(1500)
  const ovAfter = await p.tidText(`cf-overdue-${ym0}`)
  const dbOv = (await sql('select include_overdue_in_current_month v from cashflow_settings')).body[0].v
  check('toggle "כולל באיחור" off → current-month overdue cell empty, saved in settings', ovAfter === '—' && dbOv === false, `${ovBefore} → ${ovAfter}`)
  if (ovBefore !== '—') check('overdue off: the amber notice lists what is excluded', await p.ev(`document.querySelector('[data-testid=cf-notices]')?.innerText.includes('באיחור') === true`))
  await p.clickTid('cf-toggle-overdue'); await sleep(1500)
  check('toggle back on → value restored', (await p.tidText(`cf-overdue-${ym0}`)) === ovBefore && (await sql('select include_overdue_in_current_month v from cashflow_settings')).body[0].v === true)
  const nextOut = await p.tidText(`cf-outflow-${forecast.months[1].key}`)
  await p.clickTid('cf-toggle-private'); await sleep(600)
  check('toggle "כולל פרטי" off → פרטי row gone, next month outflow −₪6,600', !(await p.ev(`!!document.querySelector('[data-testid=cf-cat-toggle-private]')`)) && shekels(nextOut) - shekels(await p.tidText(`cf-outflow-${forecast.months[1].key}`)) === 6600)
  await p.clickTid('cf-toggle-private'); await sleep(600)
  check('toggle "כולל פרטי" on → back', (await p.tidText(`cf-outflow-${forecast.months[1].key}`)) === nextOut)
  await p.clickTid('cf-toggle-planned'); await sleep(1500)
  check('toggle "כולל צפי" off → saved in settings', (await sql('select include_planned_not_invoiced v from cashflow_settings')).body[0].v === false)
  await p.clickTid('cf-toggle-planned'); await sleep(1500)
  check('toggle "כולל צפי" on → saved', (await sql('select include_planned_not_invoiced v from cashflow_settings')).body[0].v === true)

  // ── settings popover ──
  await p.clickTid('cf-settings-btn'); await sleep(500)
  check('settings popover shows the values', (await p.ev(`document.querySelector('[data-testid=cfs-vat]')?.value`)) === '18' && (await p.ev(`document.querySelector('[data-testid=cfs-adv]')?.value`)) === '11')
  await p.setInput('[data-testid=cfs-tax]', '40'); await p.clickTid('cfs-save'); await sleep(500)
  check('settings: invalid day → Hebrew error, nothing saved', (await p.ev(`document.querySelector('[data-testid=cf-settings]')?.innerText.includes('יום בחודש: 1 עד 31')`)) === true && (await sql('select tax_payment_day d from cashflow_settings')).body[0].d === 15)
  await p.setInput('[data-testid=cfs-tax]', '16'); await p.clickTid('cfs-save'); await sleep(1500)
  check('settings: tax day 16 saved', (await sql('select tax_payment_day d from cashflow_settings')).body[0].d === 16)
  await p.clickTid(`cf-outflow-${forecast.months[1].key}`); await sleep(600)
  check('VAT / מקדמות now dated the 16th', await p.ev(`[...document.querySelectorAll('[data-testid=drilldown-dialog] tbody tr')].filter(r=>r.innerText.includes('מקדמות')).every(r=>r.innerText.includes('16/'))`))
  await p.escape()
  await p.clickTid('cf-settings-btn'); await sleep(500)
  await p.setInput('[data-testid=cfs-tax]', '15'); await p.clickTid('cfs-save'); await sleep(1500)
  check('settings: restored to 15', (await sql('select tax_payment_day d from cashflow_settings')).body[0].d === 15)

  // ── bank balance ──
  await p.clickTid('cf-balance-btn')
  check('bank-balance dialog opens (RTL), date defaults to today', await p.wait(`document.querySelector('[data-testid=bank-balance-dialog]')?.getAttribute('dir')==='rtl' && document.querySelector('[data-testid=bb-date]')?.value===${JSON.stringify(forecast.today)}`))
  await p.setInput('[data-testid=bb-amount]', 'abc'); await p.clickTid('bb-save'); await sleep(400)
  check('invalid amount → Hebrew error', ((await p.tidText('bb-error')) ?? '').includes('סכום לא תקין'))
  await p.setInput('[data-testid=bb-date]', '2099-01-01'); await p.setInput('[data-testid=bb-amount]', '100'); await p.clickTid('bb-save'); await sleep(400)
  check('future date → Hebrew error', ((await p.tidText('bb-error')) ?? '').includes('תאריך עתידי'))
  await p.shot('bank-dialog')
  await p.setInput('[data-testid=bb-date]', forecast.today); await p.setInput('[data-testid=bb-amount]', '50,000'); await p.setInput('[data-testid=bb-note]', `${TAG} בדיקה`)
  await p.clickTid('bb-save'); await sleep(2500)
  const balRow = (await sql(`select amount_agorot::bigint a, as_of::text d from cashflow_bank_balances where note like '${TAG}%'`)).body[0]
  check('bank balance saved (agorot)', Number(balRow?.a) === 5000000 && balRow.d === forecast.today)
  check('header shows the balance + date, the no-balance notice is gone', ((await p.tidText('cf-balance')) ?? '').includes('50,000') && !(await p.ev(`!!document.querySelector('[data-testid=cf-notice-no-balance]')`)))
  check('opening of month 1 = ₪50,000 (entry dated today, nothing to carry)', shekels(await p.tidText(`cf-opening-${ym0}`)) === 50000)
  check('closing of month 1 moved by exactly ₪50,000', shekels(await p.tidText(`cf-closing-${ym0}`)) - Math.round(forecast.months[0].closing / 100) === 50000)
  await p.clickTid(`cf-opening-${ym0}`)
  check('opening drill lists "יתרת בנק"', await p.wait(`document.querySelector('[data-testid=drilldown-dialog]')?.innerText.includes('יתרת בנק') === true`))
  await p.escape()
  await p.shot('with-balance-1440')

  // ── expenses tab ──
  await p.clickTid('cf-tab-expenses'); await sleep(800)
  check('tab "הוצאות קבועות": 35 active rows', (await p.count('[data-testid=ex-row]')) === 35)
  check('URL keeps the tab (?tab=expenses)', (await p.ev('location.search')) === '?tab=expenses')
  check('8 "לבדיקה" badges with the note as tooltip', (await p.count('[data-testid=ex-review-badge][title]')) === 8)
  check('per-category monthly totals: פרטי ₪6,600', ((await p.tidText('ex-total-private')) ?? '').includes('6,600'))
  check('Claude row: day 30', await p.ev(`[...document.querySelectorAll('[data-testid=ex-row]')].find(r=>r.dataset.name==='Claude (Anthropic)')?.innerText.includes('30')`))
  await p.clickTid('ex-filter-private'); await sleep(300)
  check('category filter פרטי → 2 rows', (await p.count('[data-testid=ex-row]')) === 2)
  await p.clickTid('ex-filter-all'); await sleep(300)
  check('a used seed row cannot be deleted (only deactivated)', await p.ev(`(()=>{const r=[...document.querySelectorAll('[data-testid=ex-row]')].find(r=>r.dataset.name==='מגדל – החזר הלוואה 1');const b=r.querySelector('[data-testid=ex-delete]');return b.disabled && b.title.includes('אפשר רק להשבית')})()`))
  check('no horizontal page scroll on the expenses tab', await p.hscroll())
  await p.shot(`expenses-${width}`)
  // add
  await p.clickTid('ex-add'); await sleep(500)
  await p.clickTid('ex-save'); await sleep(300)
  check('new expense: empty name → Hebrew error', ((await p.tidText('ex-error')) ?? '').includes('יש להזין שם'))
  const nm = `${TAG} הוצאה`
  await p.setInput('[data-testid=ex-name]', nm); await p.setInput('[data-testid=ex-amount]', '1,234.50'); await p.setInput('[data-testid=ex-day]', '12')
  const nextYm = forecast.months[2].key
  await p.setInput('[data-testid=ex-start]', nextYm); await p.setInput('[data-testid=ex-note]', 'לבדוק')
  await p.clickTid('ex-vat'); await sleep(200)
  await p.shot('expense-dialog')
  await p.clickTid('ex-save'); await sleep(2000)
  const row = (await sql(`select * from cashflow_expenses where name='${nm}'`)).body[0]
  check('new expense saved: ₪1,234.50 = 123450 agorot, day 12, start month, VAT, note', row && Number(row.amount_agorot) === 123450 && row.day_of_month === 12 && row.start_month === `${nextYm}-01` && row.includes_vat === true && row.review_note === 'לבדוק' && row.category === 'business_fixed')
  check('it appears in the list (36 rows)', (await p.count('[data-testid=ex-row]')) === 36)
  // edit
  await p.ev(`[...document.querySelectorAll('[data-testid=ex-row]')].find(r=>r.dataset.name===${JSON.stringify(nm)}).querySelector('[data-testid=ex-edit]').click();1`); await sleep(500)
  check('edit dialog pre-filled', (await p.ev(`document.querySelector('[data-testid=ex-amount]')?.value`)) === '1234.50')
  await p.setInput('[data-testid=ex-amount]', '2000'); await p.clickTid('ex-save'); await sleep(2000)
  check('edit saved (₪2,000)', Number((await sql(`select amount_agorot from cashflow_expenses where name='${nm}'`)).body[0].amount_agorot) === 200000)
  // it shows up in the forecast
  await p.clickTid('cf-tab-forecast'); await sleep(800)
  await p.clickTid('cf-cat-toggle-business_fixed'); await sleep(300)
  check('the new expense is a row of the forecast in its start month', await p.ev(`(()=>{const r=[...document.querySelectorAll('[data-testid^=cf-item-row-]')].find(r=>r.innerText.includes(${JSON.stringify(nm)}));if(!r)return false;const id=r.dataset.testid.replace('cf-item-row-','');return document.querySelector('[data-testid="cf-item-'+id+'-${nextYm}"]').innerText.includes('2,000')})()`))
  await p.clickTid('cf-tab-expenses'); await sleep(800)
  // duplicate
  await p.ev(`[...document.querySelectorAll('[data-testid=ex-row]')].find(r=>r.dataset.name===${JSON.stringify(nm)}).querySelector('[data-testid=ex-duplicate]').click();1`); await sleep(500)
  check('duplicate dialog: name + " (עותק)"', (await p.ev(`document.querySelector('[data-testid=ex-name]')?.value`)) === `${nm} (עותק)`)
  await p.clickTid('ex-save'); await sleep(2000)
  check('duplicate saved', (await sql(`select count(*)::int n from cashflow_expenses where name like '${TAG}%'`)).body[0].n === 2)
  // deactivate
  await p.ev(`[...document.querySelectorAll('[data-testid=ex-row]')].find(r=>r.dataset.name===${JSON.stringify(nm + ' (עותק)')}).querySelector('[data-testid=ex-toggle-active]').click();1`); await sleep(2000)
  check('deactivate → saved and hidden from the list', (await sql(`select active from cashflow_expenses where name='${nm} (עותק)'`)).body[0].active === false && !(await p.ev(`[...document.querySelectorAll('[data-testid=ex-row]')].some(r=>r.dataset.name===${JSON.stringify(nm + ' (עותק)')})`)))
  await p.clickTid('ex-show-inactive'); await sleep(300)
  check('"הצג לא פעילות" shows it again', await p.ev(`[...document.querySelectorAll('[data-testid=ex-row]')].some(r=>r.dataset.name===${JSON.stringify(nm + ' (עותק)')})`))
  // delete (never used: starts in a future month)
  for (const n of [nm + ' (עותק)', nm]) {
    await p.ev(`[...document.querySelectorAll('[data-testid=ex-row]')].find(r=>r.dataset.name===${JSON.stringify(n)}).querySelector('[data-testid=ex-delete]').click();1`); await sleep(300)
    await p.clickTid('ex-delete-yes'); await sleep(1800)
  }
  check('delete (never used) → both TEST rows gone', (await sql(`select count(*)::int n from cashflow_expenses where name like '${TAG}%'`)).body[0].n === 0)
  // guard: nothing outside cashflow_* was written, no function called
  const g = await p.guard()
  check('guard: no blocked write / function call during the flow', g.blocked.length === 0, JSON.stringify(g.blocked))
  check('writes went only to cashflow_* tables', g.writes.every((w) => w.table.startsWith('cashflow_')), JSON.stringify([...new Set(g.writes.map((w) => w.table))]))
  p.close()
}

async function statesRun() {
  console.log('\n── loading + error states ──')
  const p = await launch('admin', 1440)
  await p.closePopups()
  await p.ev(`localStorage.setItem('r62_delay','4000');1`)
  await p.nav('/cashflow', 1500)
  await p.closePopups()
  check('loading state "טוען תזרים…"', (await p.tidText('cf-loading')) === 'טוען תזרים…')
  await sleep(5000)
  await p.ev(`localStorage.removeItem('r62_delay');localStorage.setItem('r62_fail','cashflow_expenses');1`)
  await p.nav('/cashflow', 6000)
  await p.closePopups()
  const err = await p.wait(`!!document.querySelector('[data-testid=cf-error]')`, 15000)
  check('error state with "נסה שוב"', err && ((await p.tidText('cf-error')) ?? '').includes('נסה שוב'))
  await p.shot('error-state')
  await p.ev(`localStorage.removeItem('r62_fail');window.__r62.failTable=null;1`)
  await p.clickText('נסה שוב'); await sleep(4000)
  check('"נסה שוב" recovers once the failure is gone', (await p.count('[data-testid=cashflow-table]')) === 1)
  p.close()
}

async function roleRun(role) {
  console.log(`\n── ${role} ──`)
  const p = await launch(role, 1440)
  await p.closePopups()
  await p.nav('/cashflow', 4000)
  const path = await p.ev('location.pathname')
  check(`${role}: /cashflow redirects away`, path !== '/cashflow', path)
  check(`${role}: no "תזרים" in the sidebar`, !(await p.ev(`[...document.querySelectorAll('aside a')].some(a=>a.getAttribute('href')==='/cashflow')`)))
  check(`${role}: no cashflow table rendered`, (await p.count('[data-testid=cashflow-table]')) === 0)
  p.close()
}

async function mobileRun() {
  console.log('\n── /m (375, admin, phone) ──')
  const p = await launch('admin', 375, { mobile: true, height: 812 })
  await p.nav('/cashflow', 4500)
  const path = await p.ev('location.pathname')
  check('phone: /cashflow → /m (hard lock unchanged)', path.startsWith('/m'), path)
  await p.nav('/m/dashboard', 5000)
  check('/m/dashboard still renders for admin', (await p.ev('location.pathname')) === '/m/dashboard' && (await p.ev(`document.body.innerText.includes('תמונת מצב') || document.body.innerText.includes('מה נכנס')`)))
  check('/m: no cashflow link anywhere', !(await p.ev(`[...document.querySelectorAll('a')].some(a=>(a.getAttribute('href')||'').includes('cashflow'))`)))
  check('/m bottom nav unchanged (4 tabs for admin)', (await p.ev(`document.querySelectorAll('nav a').length`)) === 4)
  await p.shot('m-dashboard-375')
  p.close()
}

try {
  await adminRun(1024, false) // first: the empty state (no bank balance) is checked before the 1440 flow adds one
  await adminRun(1440, true)
  await statesRun()
  await roleRun('administration')
  await roleRun('recruiter')
  await mobileRun()
} finally {
  // cleanup + restore
  await sql(`delete from cashflow_expenses where name like '${TAG}%'`)
  await sql(`delete from cashflow_bank_balances where note like '${TAG}%'`)
  await sql(`update cashflow_settings set vat_rate_bp=${settings0.vat_rate_bp}, advance_tax_rate_bp=${settings0.advance_tax_rate_bp}, tax_payment_day=${settings0.tax_payment_day}, salary_payment_day=${settings0.salary_payment_day}, include_overdue_in_current_month=${settings0.include_overdue_in_current_month}, include_planned_not_invoiced=${settings0.include_planned_not_invoiced} where id='${settings0.id}'`)
  const left = (await sql(`select (select count(*) from cashflow_expenses where name like '${TAG}%')::int e, (select count(*) from cashflow_bank_balances where note like '${TAG}%')::int b`)).body[0]
  check('cleanup: TEST rows 0, settings restored', left.e === 0 && left.b === 0)
  summary()
}
