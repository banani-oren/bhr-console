// Repair 77 — live QA on app.banani-hr.com, [TEST-R77] admin, guarded READ-ONLY browser (cdp.mjs). 1440 + 1024, RTL,
// loading / error states. Expected numbers come from the same engine on the same real data (engine.mjs, read-only).
import { launch, sleep } from './cdp.mjs'
import { check, summary } from './lib.mjs'
import { C, loadReal, planBasis } from './engine.mjs'
const d = await loadReal()
const { base } = planBasis(C, d)
const rows = C.computedTaxRows(base, d.settings)
const exp = { vat: rows[0].current?.gross ?? null, adv: rows[1].current?.gross ?? null, off: rows[0].current?.inputVat, net: rows[0].current?.net }
const act = d.expenses.filter((e) => e.active)
const taxesMonthly = act.filter((e) => e.category === 'taxes').reduce((s, e) => s + C.monthlyEquivalent(e), 0)
console.log('expected', JSON.stringify({ ...exp, taxesMonthly, vatRows: rows[0].rows.length }))
const fmt = (ag) => C.fmtAg(ag)
const norm = (x) => String(x ?? '').replace(/[‎‏ \s]+/g, '')

for (const width of [1440, 1024]) {
  console.log(`— admin ${width} —`)
  const p = await launch('admin', width)
  await p.nav('/cashflow?tab=expenses', 6000); await p.closePopups()
  check(`${width}: computed rows rendered`, await p.wait(`document.querySelectorAll('[data-testid=ex-tax-row][data-kind]').length===2`, 20000))
  const info = JSON.parse(await p.ev(`JSON.stringify((()=>{
    const trs=[...document.querySelectorAll('[data-testid=expenses-table] tbody tr')]
    const tax=trs.filter(r=>r.dataset.testid==='ex-tax-row')
    const order=trs.map(r=>r.dataset.testid==='ex-tax-row'?'tax:'+r.dataset.kind:r.dataset.testid==='ex-tax-offset'?'offset':(r.children[1]?.innerText||''))
    return { order, kinds: tax.map(r=>r.dataset.kind), cur: tax.map(r=>r.dataset.current), labels: tax.map(r=>r.querySelector('td span span:nth-child(2)')?.innerText),
      badge: tax.map(r=>r.querySelector('[data-testid=ex-tax-badge]')?.title||''), editBtns: tax.map(r=>r.querySelectorAll('[data-testid=ex-edit],[data-testid=ex-delete],[data-testid=ex-toggle-active],[data-testid=ex-duplicate],[data-testid=ex-scenario]').length),
      lock: tax.map(r=>!!r.querySelector('svg[aria-label="נעול"]')), offset: document.querySelector('[data-testid=ex-tax-offset]')?.dataset, offsetText: document.querySelector('[data-testid=ex-tax-offset]')?.innerText,
      months: tax.map(r=>r.querySelector('[data-testid=ex-tax-months]')?.innerText), amountCell: tax.map(r=>r.children[2].innerText),
      names: trs.filter(r=>r.dataset.testid==='ex-row').map(r=>r.dataset.name), dir: getComputedStyle(document.querySelector('[data-testid=expenses-table]')).direction }
  })())`))
  check(`${width}: VAT then מקדמות`, JSON.stringify(info.kinds) === '["vat","advance"]')
  const firstTax = info.order.findIndex((x) => x === 'מסים'), firstComputed = info.order.indexOf('tax:vat')
  check(`${width}: at the top of מסים (before the first manual מסים row, after שכר)`, firstComputed >= 0 && firstComputed < firstTax && !info.order.slice(firstComputed).some((x) => x === 'שכר'), info.order.join(' | ').slice(0, 300))
  check(`${width}: labels 18% / 11%`, JSON.stringify(info.labels) === JSON.stringify(['מע״מ — 18% מההכנסה בפועל', 'מקדמות מס הכנסה — 11% מההכנסה בפועל']), JSON.stringify(info.labels))
  check(`${width}: "מחושב אוטומטית" badge with tooltip + lock icon`, info.badge.every((t) => t.includes('לא ניתן לערוך או למחוק')) && info.lock.every(Boolean))
  check(`${width}: no edit / duplicate / deactivate / delete / scenario on computed rows`, info.editBtns.every((n) => n === 0))
  check(`${width}: this month = the engine (VAT 18% gross, מקדמות)`, info.cur[0] === String(exp.vat) && info.cur[1] === String(exp.adv), `${info.cur} vs ${exp.vat},${exp.adv}`)
  check(`${width}: amount cell shows it`, norm(info.amountCell[0]) === norm(fmt(exp.vat)) && norm(info.amountCell[1]) === norm(fmt(exp.adv)), JSON.stringify(info.amountCell))
  check(`${width}: offset line under VAT (−input VAT, net)`, info.offset?.offset === String(exp.off) && info.offset?.net === String(exp.net) && info.offsetText.includes('קיזוז מע״מ תשומות (משוער)') && info.offsetText.includes('נטו לתשלום'), JSON.stringify(info.offset))
  check(`${width}: next months listed (דצמבר · ינואר · פברואר)`, ['דצמבר', 'ינואר', 'פברואר'].every((m) => info.months[0].includes(m)), info.months[0])
  check(`${width}: deactivated "מס הכנסה" hidden; ביטוח לאומי + ניכויים shown`, !info.names.includes('מס הכנסה') && info.names.includes('ביטוח לאומי') && info.names.includes('ניכויים ביטוח לאומי (עובדים)'))
  check(`${width}: table RTL`, info.dir === 'rtl')
  check(`${width}: computed labels shown in full (not truncated)`, await p.ev(`[...document.querySelectorAll('[data-testid=ex-tax-row] td:first-child span span:nth-child(2)')].every(e=>e.scrollWidth<=e.clientWidth+1)`))
  const totals = JSON.parse(await p.ev(`JSON.stringify({t:document.querySelector('[data-testid=ex-total-taxes]')?.innerText, f:document.querySelector('[data-testid=ex-footer-monthly]')?.innerText})`))
  check(`${width}: מסים total = manual rows only (₪7,913 + ₪1,057 = ${fmt(taxesMonthly)}) — computed rows not summed`, norm(totals.t).includes(norm(fmt(taxesMonthly))), totals.t)
  const footerExp = act.reduce((s, e) => s + C.monthlyEquivalent(e), 0)
  check(`${width}: footer = Σ active expense rows only`, norm(totals.f) === norm(fmt(footerExp)), `${totals.f} vs ${fmt(footerExp)}`)
  check(`${width}: no horizontal page scroll`, await p.hscroll())
  await p.shot(`r77-expenses-${width}`)
  // show inactive → the deactivated row with its note
  await p.clickTid('ex-show-inactive'); await sleep(600)
  const mh = await p.ev(`(()=>{const r=[...document.querySelectorAll('[data-testid=ex-row]')].find(r=>r.dataset.name==='מס הכנסה');return r?r.innerText:null})()`)
  check(`${width}: "הצג לא פעילות" shows מס הכנסה as לא פעילה`, !!mh && mh.includes('לא פעילה'))
  await p.clickTid('ex-show-inactive'); await sleep(400)
  // drill
  await p.clickTid('ex-tax-drill', 0)
  check(`${width}: פירוט dialog opens (RTL)`, await p.wait(`!!document.querySelector('[data-testid=ex-tax-dialog]') && document.querySelector('[data-testid=ex-tax-dialog]').getAttribute('dir')==='rtl'`, 5000))
  const dl = JSON.parse(await p.ev(`JSON.stringify((()=>{const d=document.querySelector('[data-testid=ex-tax-dialog]');const ls=[...d.querySelectorAll('[data-testid=ex-tax-line]')];const nov=ls.find(r=>r.dataset.month==='2026-11');return {n:ls.length, heads:[...d.querySelectorAll('thead th')].map(h=>h.innerText), nov:nov?[...nov.children].map(c=>c.innerText):null, sw:d.scrollWidth<=d.clientWidth+1}})())`))
  check(`${width}: dialog = one line per computed month (${rows[0].rows.length})`, dl.n === rows[0].rows.length, String(dl.n))
  check(`${width}: dialog columns: month · income before VAT · rate · 18% · offset · net · date · card · source`, ['חודש ההכנסה', 'הכנסה לפני מע״מ', 'שיעור', 'מע״מ עסקאות', 'קיזוז תשומות (משוער)', 'נטו לתשלום', 'תאריך תשלום', 'אשראי', 'מקור'].every((h, i) => dl.heads[i] === h), JSON.stringify(dl.heads))
  const nv = base.taxes.find((t) => t.kind === 'vat' && t.forMonth === '2026-11')
  check(`${width}: November line = engine (before VAT, 18%, 15/12/2026, card)`, !!dl.nov && norm(dl.nov[1]) === norm(fmt(nv.before)) && dl.nov[2] === '18%' && norm(dl.nov[3]) === norm(fmt(nv.gross)) && dl.nov[6].startsWith('15/12/2026') && dl.nov[7].includes('יורד מהבנק'), JSON.stringify(dl.nov))
  const wrapOk = await p.ev(`(()=>{const w=document.querySelector('[data-testid=ex-tax-table]').parentElement;return w.scrollWidth<=w.clientWidth+1})()`)
  if (width >= 1440) check(`${width}: dialog table fits (no sideways scroll)`, wrapOk)
  await p.shot(`r77-drill-vat-${width}`)
  await p.escape()
  await p.clickTid('ex-tax-drill', 1)
  await p.wait(`!!document.querySelector('[data-testid=ex-tax-dialog]')`, 5000)
  const advHeads = await p.ev(`[...document.querySelectorAll('[data-testid=ex-tax-dialog] thead th')].map(h=>h.innerText).join('|')`)
  check(`${width}: מקדמות dialog has no offset / net columns`, !advHeads.includes('קיזוז') && advHeads.includes('מקדמות'), advHeads)
  await p.escape()
  // שנה אחוזים → the existing settings popover with the current rates
  await p.clickTid('ex-tax-rates-vat'); await sleep(800)
  const pop = JSON.parse(await p.ev(`JSON.stringify({vat:document.querySelector('[data-testid=cfs-vat]')?.value, adv:document.querySelector('[data-testid=cfs-adv]')?.value, dir:document.querySelector('[data-testid=cf-settings]')?.closest('[dir]')?.getAttribute('dir')})`))
  check(`${width}: "שנה אחוזים" opens the settings (18 / 11, RTL)`, pop.vat === '18' && pop.adv === '11' && pop.dir === 'rtl', JSON.stringify(pop))
  await p.shot(`r77-rates-${width}`)
  await p.escape()
  // filters
  await p.clickTid('ex-filter-payroll'); await sleep(500)
  check(`${width}: filter שכר → no computed rows`, (await p.count('[data-testid=ex-tax-row]')) === 0)
  await p.clickTid('ex-filter-taxes'); await sleep(500)
  const ord = await p.ev(`[...document.querySelectorAll('[data-testid=expenses-table] tbody tr')].map(r=>r.dataset.testid+(r.dataset.kind?':'+r.dataset.kind:'')).join(',')`)
  check(`${width}: filter מסים → computed rows first`, ord.startsWith('ex-tax-row:vat,ex-tax-offset,ex-tax-row:advance,ex-row'), ord)
  await p.shot(`r77-filter-taxes-${width}`)
  const g = await p.guard()
  check(`${width}: guard: no write, no edge call attempted`, g.writes.length === 0 && g.blocked.length === 0, JSON.stringify(g.blocked).slice(0, 200))
  p.close()
}

console.log('— states (1440) —')
{
  const p = await launch('admin', 1440)
  await p.ev(`localStorage.setItem('r77_delay_mov','9000')`)
  await p.nav('/cashflow?tab=expenses', 1500)
  const loadingSeen = await p.wait(`!!document.querySelector('[data-testid=ex-tax-row][data-state=loading]') || /טוען/.test(document.body.innerText)`, 8000)
  check('loading: page / computed rows show a loading state while the engine inputs load', loadingSeen)
  await p.shot('r77-loading-1440')
  check('loading: rows appear once loaded', await p.wait(`document.querySelectorAll('[data-testid=ex-tax-row][data-kind]').length===2`, 25000))
  await p.ev(`localStorage.removeItem('r77_delay_mov'); localStorage.setItem('r77_fail_mov','1')`)
  await p.nav('/cashflow?tab=expenses', 7000)
  const err = await p.ev(`document.body.innerText`)
  check('error: a failing input shows the page error + "נסה שוב" (no stale numbers)', /נסה שוב/.test(err) && !document_has_tax(err), err.slice(0, 160))
  await p.shot('r77-error-1440')
  await p.ev(`localStorage.removeItem('r77_fail_mov')`)
  p.close()
}
function document_has_tax(t) { return t.includes('מחושב אוטומטית') }
summary()
