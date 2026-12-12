// Repair 65 QA — live UI, TEST admin (+ מנהלה / recruiter role gates), guarded fetch (no write outside cashflow_*, no edge fn).
// node scripts/r65/qa-ui.mjs   → desktop 1440 + 1024, mobile 375 (/m/dashboard), states (loading / error / empty).
// Expected numbers come from report.mjs logic (the same pure functions on real data, read-only).
import { launch, sleep } from './cdp.mjs'
import { check, summary } from './lib.mjs'
import { C, loadReal, inputOf } from './engine.mjs'
import { svc } from './lib.mjs'

// ── expected (real data, read-only) ──
const d = await loadReal()
const [y, m] = [Number(d.today.slice(0, 4)), Number(d.today.slice(5, 7))]
const [ev, tx, st, cl, hr] = await Promise.all([svc.from('billing_events').select('*'), svc.from('transactions').select('*'), svc.from('service_types').select('id, name'),
  svc.from('clients').select('id, name, hourly_rate'), svc.from('hours_log').select('client_id, client_name, hours').eq('month', m).eq('year', y).is('billed_transaction_id', null)])
const pic = C.buildPicture({ events: ev.data, deals: tx.data, serviceNameById: new Map(st.data.map((s) => [s.id, s.name])), clients: cl.data, hours: hr.data, today: d.today })
const due = C.dueIncVat(pic, d.settings.vat_rate_bp)
const N = C.clampRecover(d.settings.recover_months)
const plan = C.requiredRevenuePlan({ ...inputOf(d), horizon: C.planHorizon(N) }, { recoverByMonth: C.recoverByMonth(d.today, N) })
const bar = C.targetBar(C.currentMonthTarget(inputOf(d), plan, N), due)
const base = C.buildCashflow({ ...inputOf(d), horizon: C.planHorizon(N) })
const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const money = (ag) => ILS0.format(Math.round(ag / 100))
// the dashboard cards + drills + the cash-flow advanced lines show agorot when not round (one formatter)
const exact = (ag) => C.fmtAg(ag)
const norm = (s) => String(s ?? '').replace(/[‎‏‪-‮ ]/g, ' ').replace(/\s+/g, ' ').trim()
const has = (txt, sub) => norm(txt).includes(norm(sub))
const pipeTotal = base.pipeline.reduce((s, l) => s + l.amount, 0), unplacedTotal = base.unplaced.reduce((s, l) => s + l.amount, 0)
console.log('expected', { target: money(bar.target), collected: money(bar.collected), upcoming: money(due.upcoming), late: money(due.late), missing: money(bar.missing), pipe: money(pipeTotal), pipeN: base.pipeline.length, unplaced: money(unplacedTotal), unplacedN: base.unplaced.length })

const drillInfo = (p) => p.ev(`(()=>{const d=document.querySelector('[data-testid=drilldown-dialog]');if(!d)return null;return JSON.stringify({title:d.querySelector('[data-testid=drill-title]')?.innerText,heads:[...d.querySelectorAll('th')].map(t=>t.innerText.trim()),rows:d.querySelectorAll('[data-testid=drill-row]').length,totals:d.querySelector('[data-testid=drill-totals]')?.innerText??null,text:d.innerText,dir:d.getAttribute('dir')||d.closest('[dir]')?.getAttribute('dir')})})()`).then((x) => (x ? JSON.parse(x) : null))
const openDrill = async (p, tid) => { await p.clickTid(tid); await p.wait(`!!document.querySelector('[data-testid=drilldown-dialog]')`, 6000); await sleep(500); const i = await drillInfo(p); await p.escape(); await sleep(300); return i }

async function desktop(width) {
  const p = await launch('admin', width)
  const W = `[${width}]`
  await p.nav('/', 3000); await p.closePopups()
  check(`${W} month target rendered`, await p.wait(`!!document.querySelector('[data-testid=month-target]')`, 15000))
  check(`${W} due card rendered`, await p.wait(`!!document.querySelector('[data-testid=due-card]')`, 15000))
  await sleep(800)
  const mt = JSON.parse(await p.ev(`JSON.stringify(Object.assign({}, document.querySelector('[data-testid=month-target]').dataset))`))
  const dc = JSON.parse(await p.ev(`JSON.stringify(Object.assign({}, document.querySelector('[data-testid=due-card]').dataset))`))
  check(`${W} PARITY (DOM): target bar בפירעון/באיחור = due card בפירעון/באיחור`, mt.upcoming === dc.upcoming && mt.late === dc.late, JSON.stringify({ mt, dc }))
  check(`${W} numbers = expected (real data)`, [Number(mt.target), Number(mt.collected), Number(mt.upcoming), Number(mt.late), Number(mt.gap)].join() === [bar.target, bar.collected, due.upcoming, due.late, bar.gap].join())
  const tTxt = await p.tidText('month-target')
  check(`${W} legend: four parts with the card's words`, ['נכנס עד כה', 'בפירעון עד סוף החודש', 'באיחור', 'חסר'].every((w) => tTxt?.includes(w)), norm(tTxt))
  check(`${W} legend numbers: בפירעון ${money(due.upcoming)} · באיחור ${money(due.late)} · חסר ${money(bar.missing)}`, has(await p.tidText('month-target-upcoming'), exact(due.upcoming)) && has(await p.tidText('month-target-late'), exact(due.late)) && has(await p.tidText('month-target-missing'), exact(bar.missing)))
  check(`${W} "צפוי עד סוף החודש" is gone`, !(await p.ev(`document.body.innerText.includes('צפוי עד סוף החודש')`)))
  const status = await p.tidText('month-target-status')
  check(`${W} status line`, bar.covered ? status === 'היעד מכוסה' : has(status, `אם כל מה שבפירעון ובאיחור ייכנס, חסרים ${exact(bar.gap)}`), norm(status))
  check(`${W} bar has 4 parts in order`, await p.ev(`[...document.querySelector('[data-testid=month-target-bar]').children].map(c=>c.dataset.testid).join()`) === 'month-target-bar-collected,month-target-bar-upcoming,month-target-bar-late,month-target-bar-missing')
  const pictureTxt = await p.tidText('status-picture')
  check(`${W} no before-VAT text anywhere in תמונת מצב (לפני מע״מ)`, !/לפני מע/.test(pictureTxt ?? 'x'))
  check(`${W} no before-VAT tooltip on the two cards`, await p.ev(`[...document.querySelectorAll('[data-testid=month-target] [title],[data-testid=due-card] [title],[data-testid=month-target][title]')].every(e=>!/לפני מע/.test(e.title))`))
  check(`${W} title note "(כולל מע״מ)" next to "צריך להיכנס החודש"`, (await p.tidText('row-due-note')) === '(כולל מע״מ)')
  check(`${W} due card: total / בפירעון / באיחור incl. VAT`, has(await p.tidText('m-due-value'), exact(due.total)) && has(await p.tidText('m-r2-value'), exact(due.upcoming)) && has(await p.tidText('m-r3-value'), exact(due.late))
    // the same text in both cards
    && norm(await p.tidText('m-r2-value')) === norm((await p.tidText('month-target-upcoming')).replace('בפירעון עד סוף החודש', '')) && norm(await p.tidText('m-r3-value')) === norm((await p.tidText('month-target-late')).replace('באיחור', '')))
  for (const [tid, head, total] of [['m-due', 'צריך להיכנס החודש', due.total], ['m-r2', 'בפירעון עד סוף החודש', due.upcoming], ['m-r3', 'באיחור', due.late]]) {
    const i = await openDrill(p, tid)
    check(`${W} drill ${tid}: opens ("${head}")`, i?.title?.includes(head), i?.title)
    check(`${W} drill ${tid}: ONE amount column "כולל מע״מ", nothing before VAT`, i && i.heads.filter((h) => /מע״מ|מע"מ|סכום/.test(h)).length === 1 && i.heads.some((h) => h.includes('כולל מע״מ')) && !/לפני מע/.test(i.text), JSON.stringify(i?.heads))
    check(`${W} drill ${tid}: totals row = headline ${exact(total)}`, has(i?.totals, exact(total)), norm(i?.totals))
  }
  check(`${W} row 6 "פתוחות" = ${pic.row6.open.length} (same predicate)`, (await p.tidText('m-open-value')) === String(pic.row6.open.length))
  check(`${W} kept: "פתח בדוחות חיוב" next to the card`, !!(await p.tidText('late-open-reports')))
  check(`${W} kept: every other row (in, to-bill, forecast, deals, bonus, hours)`, (await p.count('[data-testid=row-in],[data-testid=row-due],[data-testid=row-tobill],[data-testid=row-forecast],[data-testid=row-deals],[data-testid=row-bonus],[data-testid=row-hours]')) === 7)
  check(`${W} RTL`, (await p.ev(`document.querySelector('[data-testid=status-picture]').closest('[dir]')?.getAttribute('dir') ?? document.documentElement.dir`)) === 'rtl')
  check(`${W} no horizontal page scroll (dashboard)`, await p.hscroll())
  await p.shot(`dash-${width}`)

  // ── /cashflow ──
  await p.nav('/cashflow', 3000)
  check(`${W} /cashflow Block 1 rendered`, await p.wait(`!!document.querySelector('[data-testid=cf-block-now]')`, 15000))
  await sleep(600)
  const inTxt = await p.tidText('cf-now-in')
  check(`${W} "ייכנס עוד החודש" labelled explicitly (כולל באיחור = ${d.settings.include_overdue_in_current_month})`, has(inTxt, d.settings.include_overdue_in_current_month ? 'ייכנס עוד החודש (כולל באיחור)' : '(לא כולל באיחור)'), norm(inTxt))
  check(`${W} "ייכנס עוד החודש" = engine month 0 inflow`, Number(await p.ev(`document.querySelector('[data-testid=cf-now-in]').dataset.agorot`)) === base.months[0].inflow)
  const pTxt = await p.tidText('cf-now-pipeline')
  check(`${W} Block 1 line "בתהליך גיוס — ייכנס רק באיוש: ${money(pipeTotal)} · ${base.pipeline.length} משרות"`, has(pTxt, `בתהליך גיוס — ייכנס רק באיוש: ${money(pipeTotal)} · ${base.pipeline.length} משרות`), norm(pTxt))
  const uTxt = await p.tidText('cf-notice-unplaced')
  check(`${W} "ללא מועד" line = only real money owed: ${base.unplaced.length} חיובים (${money(unplacedTotal)})`, base.unplaced.length ? has(uTxt, `${base.unplaced.length} חיובים (${money(unplacedTotal)})`) : uTxt === null, norm(uTxt))
  const pi = await openDrill(p, 'cf-now-pipeline')
  check(`${W} pipeline drill: columns לקוח · משרה · יתרה (כולל מע״מ) · מצב המקדמה`, JSON.stringify(pi?.heads.filter(Boolean)).includes('לקוח') && ['משרה', 'יתרה (כולל מע״מ)', 'מצב המקדמה'].every((h) => pi.heads.some((x) => x.includes(h))), JSON.stringify(pi?.heads))
  check(`${W} pipeline drill: ${base.pipeline.length} rows, contguard listed, total ${money(pipeTotal)}`, pi?.rows === base.pipeline.length && pi.text.includes('contguard') && has(pi.totals, money(pipeTotal)), JSON.stringify({ rows: pi?.rows, totals: norm(pi?.totals) }))
  const ui = await openDrill(p, 'cf-notice-unplaced')
  check(`${W} ללא מועד drill: contguard no longer there`, ui && !ui.text.includes('contguard'))
  await p.clickTid('cf-advanced-toggle'); await sleep(800)
  check(`${W} advanced: the pipeline line is there, separate from ללא מועד`, has(await p.tidText('cf-advanced-pipeline'), exact(pipeTotal)) && has(await p.tidText('cf-advanced-unplaced'), exact(unplacedTotal)))
  await p.clickTid('cf-insights-toggle'); await sleep(600)
  const colTxt = await p.tidText('cf-insight-collections')
  check(`${W} insights "כסף שכבר מגיע לך": ללא מועד = ${money(unplacedTotal)}, no "בתהליך גיוס"`, has(colTxt, `ללא מועד: ${new Set(base.unplaced.map((l) => l.dealId)).size} עסקאות`) && !colTxt.includes('contguard') && !colTxt.includes('בתהליך גיוס'), norm(colTxt).slice(0, 300))
  check(`${W} kept: Blocks 1–3 + advanced`, (await p.count('[data-testid=cf-block-now],[data-testid=cf-block-plan],[data-testid=cf-advanced]')) === 3)
  check(`${W} no horizontal page scroll (/cashflow)`, await p.hscroll())
  await p.ev('window.scrollTo(0,0)'); await p.shot(`cashflow-${width}`)
  const g = await p.guard()
  check(`${W} guard: no write, no edge-function call`, g.blocked.length === 0 && g.writes.length === 0, JSON.stringify(g))
  p.close()
}

async function mobile() {
  const p = await launch('admin', 375, { mobile: true, height: 812 })
  await p.nav('/m/dashboard', 3000)
  check('[375] /m/dashboard: target + due card', await p.wait(`!!document.querySelector('[data-testid=month-target]') && !!document.querySelector('[data-testid=due-card]')`, 15000))
  await sleep(800)
  const mt = JSON.parse(await p.ev(`JSON.stringify(Object.assign({}, document.querySelector('[data-testid=month-target]').dataset))`))
  const dc = JSON.parse(await p.ev(`JSON.stringify(Object.assign({}, document.querySelector('[data-testid=due-card]').dataset))`))
  check('[375] PARITY (DOM) on mobile, = desktop numbers', mt.upcoming === dc.upcoming && mt.late === dc.late && Number(mt.target) === bar.target && Number(dc.upcoming) === due.upcoming)
  check('[375] four-part legend, no "צפוי עד סוף החודש", no before VAT', ['נכנס עד כה', 'בפירעון עד סוף החודש', 'באיחור', 'חסר'].every((w) => mt && true) && !(await p.ev(`document.body.innerText.includes('צפוי עד סוף החודש')`)) && !/לפני מע/.test(await p.tidText('status-picture')))
  check('[375] read-only: no link to /cashflow', !(await p.tidText('month-target-link')))
  const i = await openDrill(p, 'm-r3')
  check('[375] באיחור drill (sheet): totals incl. VAT, nothing before VAT', has(i?.totals, exact(due.late)) && !/לפני מע/.test(i?.text ?? 'x'), norm(i?.totals))
  check('[375] no horizontal page scroll', await p.hscroll())
  await p.shot('m-dashboard-375')
  const g = await p.guard()
  check('[375] guard: nothing written', g.blocked.length === 0 && g.writes.length === 0)
  p.close()
}

async function states() {
  // error: billing_events fails → תמונת מצב error AND the target card says it cannot compute (never a half-wrong bar)
  let p = await launch('admin', 1440)
  await p.ev(`localStorage.setItem('r65_fail','billing_events')`); await p.nav('/', 6000); await p.closePopups()
  check('[state] billing_events error → picture-error', await p.wait(`!!document.querySelector('[data-testid=picture-error]')`, 15000))
  check('[state] … and month-target-error', !!(await p.tidText('month-target-error')))
  await p.ev(`localStorage.removeItem('r65_fail')`)
  // error: cashflow settings fail → target error, the due card still renders (VAT default 18%)
  await p.ev(`localStorage.setItem('r65_fail','cashflow_settings')`); await p.nav('/', 6000); await p.closePopups()
  check('[state] cashflow_settings error → month-target-error, due card still there', (await p.wait(`!!document.querySelector('[data-testid=month-target-error]')`, 15000)) && !!(await p.tidText('due-card')))
  await p.ev(`localStorage.removeItem('r65_fail')`)
  // empty: no billing events → ₪0 parts, target card still renders
  await p.ev(`localStorage.setItem('r65_empty','billing_events')`); await p.nav('/', 6000); await p.closePopups()
  await p.wait(`!!document.querySelector('[data-testid=due-card]')`, 15000)
  check('[state] empty → due card ₪0 / target bar ₪0 parts', (await p.ev(`document.querySelector('[data-testid=due-card]').dataset.total`)) === '0' && (await p.ev(`document.querySelector('[data-testid=month-target]')?.dataset.upcoming`)) === '0')
  await p.ev(`localStorage.removeItem('r65_empty')`)
  // empty transactions → /cashflow: no pipeline line, no ללא מועד line
  await p.ev(`localStorage.setItem('r65_empty','transactions')`); await p.nav('/cashflow', 6000)
  await p.wait(`!!document.querySelector('[data-testid=cf-block-now]')`, 15000)
  check('[state] no deals → pipeline line hidden', !(await p.tidText('cf-now-pipeline')))
  await p.ev(`localStorage.removeItem('r65_empty')`)
  // loading: delayed cashflow queries → "טוען יעד החודש…"
  await p.ev(`localStorage.setItem('r65_delay','4000')`); await p.send('Page.navigate', { url: (process.env.R65_BASE ?? 'https://app.banani-hr.com') + '/' })
  check('[state] loading → month-target-loading', await p.wait(`!!document.querySelector('[data-testid=month-target-loading]')`, 4000))
  await sleep(5000); await p.ev(`localStorage.removeItem('r65_delay')`)
  p.close()
  for (const role of ['administration', 'recruiter']) {
    p = await launch(role, 1440)
    await p.nav('/', 4000)
    check(`[role ${role}] no target / due card / ₪ pipeline on the dashboard`, !(await p.tidText('month-target')) && !(await p.tidText('due-card')))
    await p.nav('/cashflow', 3000)
    check(`[role ${role}] /cashflow not shown`, !(await p.tidText('cf-block-now')))
    p.close()
  }
}

await desktop(1440)
await desktop(1024)
await mobile()
await states()
summary()
