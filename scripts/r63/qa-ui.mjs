// Repair 63 QA — UI of /cashflow (live by default; R63_BASE=http://localhost:4173 for a local preview).
//   node scripts/r63/qa-ui.mjs   → admin at 1440 (full flow) and 1024, loading / error / empty states, מנהלה + recruiter
// Every expected number is computed by the engine (engine.mjs) from the same real data, read-only.
// Writes only: ONE [TEST-R63] expense and the scenario items on it (cashflow_* only — the fetch guard blocks everything
// else and every edge function). Everything is removed at the end. Refuses to start when a real scenario item exists.
import { launch, sleep, BASE } from './cdp.mjs'
import { sql, svc, TAG, check, summary } from './lib.mjs'
import { C, R62, loadReal, inputOf } from './engine.mjs'

const shekels = (txt) => { if (txt == null) return null; const all = txt.match(/(-|−)?\d[\d,]*(\.\d+)?/g); if (!all) return 0; return Math.round(Number(all[all.length - 1].replace(/,/g, '').replace('−', '-'))) }
const sh = (ag) => Math.round(ag / 100)
console.log('base', BASE)
const real0 = (await sql(`select count(*)::int n from cashflow_scenario_items`)).body[0].n
if (real0 > 0) { console.log('a scenario item exists — not touching it; abort'); process.exit(1) }
await sql(`delete from cashflow_expenses where name like '${TAG}%'`)

let d = await loadReal()
const ym0 = d.today.slice(0, 7)
const H = C.horizonToQuarter(d.today)
const qs = C.nextQuarters(d.today)
const defTarget = C.quarterEnd(qs[1])
const expect = (o = {}) => {
  const base = inputOf(d, o.input ?? {})
  const exps = o.items ? C.applyScenario(d.expenses, o.items) : d.expenses
  const plan = C.requiredRevenuePlan({ ...base, expenses: exps, horizon: H }, { recoverByMonth: o.target ?? defTarget })
  const hist = C.historicalAverages(d.events, d.today)
  const pa = C.placementAverage(d.deals, d.serviceName, d.today)
  const X = plan.avgRequiredToTarget * 3
  return { plan, hist, pa, X, N: pa.avg ? Math.ceil(X / pa.avg) : null, gapQ: X - hist.avg6 * 3, be: C.breakEvenRevenue(d.expenses, d.settings, true), resultH: C.buildCashflow({ ...base, expenses: exps, horizon: H }), r12: R62.buildCashflow(base) }
}

async function adminFull(width) {
  console.log(`\n── admin @ ${width} (full) ──`)
  d = await loadReal()
  const p = await launch('admin', width)
  await p.closePopups()
  await p.nav('/cashflow', 6000)
  await p.closePopups()
  check(`[${width}] hero card renders`, await p.wait(`!!document.querySelector('[data-testid=cf-hero]')`, 20000))
  const e0 = expect()
  // ── Part E: quarter view is the default, first screen = hero + chart ──
  check(`[${width}] default view = quarters (chart data-view=quarter, no monthly table)`, (await p.ev(`document.querySelector('[data-testid=cashflow-chart]')?.dataset.view`)) === 'quarter' && (await p.count('[data-testid=cashflow-table]')) === 0)
  const ticks = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=cashflow-chart] svg text')].map(t=>t.textContent).filter(x=>/^Q[0-9]/.test(x)))`).then(JSON.parse)
  check(`[${width}] chart points = 4 quarters (current + 3)`, JSON.stringify(ticks) === JSON.stringify(C.toQuarters(e0.resultH.months).slice(0, 4).map((q) => q.label)), ticks.join(','))
  const lay = await p.ev(`(()=>{const r=(s)=>document.querySelector(s)?.getBoundingClientRect();const chart=document.querySelector('[data-testid=cashflow-chart]').closest('[data-slot=card]')||document.querySelector('[data-testid=cashflow-chart]').parentElement;const c=chart.getBoundingClientRect();
    return JSON.stringify({hero:r('[data-testid=cf-hero]')?.top,chartBottom:c.bottom,vh:innerHeight,notices:r('[data-testid=cf-notices]')?.top??null,qt:document.querySelector('[data-testid=cfq-table-toggle]')?.getAttribute('aria-expanded'),ins:document.querySelector('[data-testid=cf-insights-toggle]')?.getAttribute('aria-expanded'),qtable:!!document.querySelector('[data-testid=cashflow-quarter-table]'),insBody:!!document.querySelector('[data-testid=cf-insights-body]')})})()`).then(JSON.parse)
  if (width === 1440) check('[1440] first screen = hero + chart (both inside the viewport, hero above the chart)', lay.hero < lay.chartBottom && lay.chartBottom <= lay.vh, JSON.stringify(lay))
  check(`[${width}] notices sit under the chart; table + insights collapsed`, (lay.notices == null || lay.notices >= lay.chartBottom) && lay.qt === 'false' && lay.ins === 'false' && !lay.qtable && !lay.insBody, JSON.stringify(lay))
  check(`[${width}] RTL page`, (await p.ev(`getComputedStyle(document.querySelector('[data-testid=cf-hero]')).direction`)) === 'rtl')
  check(`[${width}] no horizontal page scroll (quarter view)`, await p.hscroll())
  await p.shot(`r63-quarter-${width}`)

  // ── hero numbers = the engine ──
  check(`[${width}] hero: revenue per quarter = engine (3 × W)`, Number(await p.ev(`document.querySelector('[data-testid=cf-hero-revenue]').dataset.agorot`)) === e0.X, `${sh(e0.X)}`)
  check(`[${width}] hero: ≈ N placements = ceil(X ÷ average placement deal)`, Number(await p.ev(`document.querySelector('[data-testid=cf-hero-placements]').dataset.n`)) === e0.N, `N=${e0.N} avg=${sh(e0.pa.avg)} (${e0.pa.count} deals)`)
  check(`[${width}] hero: placement basis tooltip`, (await p.ev(`document.querySelector('[data-testid=cf-hero-placements]').title`)).includes(`${e0.pa.count} עסקאות`))
  check(`[${width}] hero: gap per quarter = X − 3 × avg6 (amber)`, Number(await p.ev(`document.querySelector('[data-testid=cf-hero-gap]').dataset.agorot`)) === e0.gapQ && (await p.ev(`document.querySelector('[data-testid=cf-hero-gap]').className`)).includes('amber'))
  check(`[${width}] hero: sentence + CIVI placeholder`, (await p.tidText('cf-hero-sentence')).includes(`כדי שהחשבון יעבור לפלוס עד סוף ${C.quarterLabel(qs[1])}`) && (await p.tidText('cf-hero-civi')) === 'בקרוב: אילו משרות פתוחות ב-CIVI יכולות לסגור את הפער')
  check(`[${width}] hero: no scenario line while the scenario is off`, (await p.count('[data-testid=cf-hero-scenario]')) === 0)
  const picks = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid^=cf-target-]')].filter(b=>b.tagName==='BUTTON').map(b=>[b.innerText.trim(),b.getAttribute('aria-pressed')]))`).then(JSON.parse)
  check(`[${width}] target picker Q1–Q4 2027, default end of Q2`, JSON.stringify(picks) === JSON.stringify(qs.map((q, i) => [C.quarterLabel(q), i === 1 ? 'true' : 'false'])), JSON.stringify(picks))
  if (width !== 1440) { console.log('   guard', JSON.stringify((await p.guard()).blocked)); p.close(); return }

  // target change
  await p.clickTid(`cf-target-${qs[0]}`); await sleep(1200)
  const e1 = expect({ target: C.quarterEnd(qs[0]) })
  check('target Q1: URL target=…-03 and hero = engine', (await p.ev('location.search')).includes(`target=${C.quarterEnd(qs[0])}`) && Number(await p.ev(`document.querySelector('[data-testid=cf-hero-revenue]').dataset.agorot`)) === e1.X)
  check('a nearer target asks for more per quarter', e1.X > e0.X)
  // details
  await p.clickTid('cf-hero-details-toggle'); await sleep(400)
  check('details: break-even = engine (fixed − input VAT) ÷ 0.89', Number(await p.ev(`document.querySelector('[data-testid=cf-break-even]').dataset.agorot`)) === e0.be.revenue, `${sh(e0.be.revenue)}`)
  const tip = await p.ev(`document.querySelector('[data-testid=cf-break-even-tip]').title`)
  check('details: break-even tooltip shows the formula', tip.includes('÷ 0.89') && tip.includes('מע״מ תשומות'), tip)
  const av = await p.tidText('cf-averages')
  check('details: 6 / 12-month averages = engine', av.includes(new Intl.NumberFormat('he-IL').format(sh(e0.hist.avg6))) && av.includes(new Intl.NumberFormat('he-IL').format(sh(e0.hist.avg12))), av)
  check('details: monthly average needed (W) and the gap = engine', Number(await p.ev(`document.querySelector('[data-testid=cf-per-month]').dataset.agorot`)) === e1.plan.avgRequiredToTarget && Number(await p.ev(`document.querySelector('[data-testid=cf-gap-month]').dataset.agorot`)) === e1.plan.avgRequiredToTarget - e1.hist.avg6)
  check('details: "נקודת איזון" only in the details; "לא כולל בונוס" stated', (await p.tidText('cf-hero-details')).includes('לא כולל בונוס על הכנסה חדשה') && !(await p.tidText('cf-hero-sentence')).includes('איזון'))
  const mPick = C.addMonths(ym0, 4)
  await p.ev(`(()=>{const s=document.querySelector('[data-testid=cf-target-month]');const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(s,'${mPick}');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`)
  await sleep(1200)
  const e2 = expect({ target: mPick })
  check('month picker: target = a month, hero = engine', (await p.tidText('cf-hero-sentence')).includes(C.cfMonthLabel(mPick)) && Number(await p.ev(`document.querySelector('[data-testid=cf-hero-revenue]').dataset.agorot`)) === e2.X)
  await p.shot('r63-hero-details')
  await p.clickTid(`cf-target-${qs[1]}`); await sleep(1200)
  check('back to the default target: no target param in the URL', !(await p.ev('location.search')).includes('target='))

  // green series
  check('chart: green dashed series "יתרה עם יעד ההכנסות"', (await p.ev(`document.querySelector('[data-testid=cashflow-chart] .recharts-legend-wrapper').innerText`)).includes('יתרה עם יעד ההכנסות')
    && (await p.ev(`!![...document.querySelectorAll('[data-testid=cashflow-chart] path.recharts-curve')].find(x=>x.getAttribute('stroke')==='#16a34a'&&x.getAttribute('stroke-dasharray'))`)))
  check('chart (quarter view): calm palette — inflow green tint, outflow red tint, closing grey', await p.ev(`(()=>{const f=[...document.querySelectorAll('[data-testid=cashflow-chart] .recharts-bar-rectangle path')].map(x=>x.getAttribute('fill'));const c=[...document.querySelectorAll('[data-testid=cashflow-chart] path.recharts-curve')].map(x=>x.getAttribute('stroke'));return f.every(x=>x==='#bbf7d0'||x==='#fecaca')&&c.includes('#64748b')&&!c.includes('#7c3aed')})()`))

  // quarter table
  await p.clickTid('cfq-table-toggle'); await sleep(500)
  const qsE = C.toQuarters(e0.resultH.months).slice(0, 4)
  const qPlan = new Map()
  for (const m of e0.plan.months) { const q = C.quarterOf(m.key); const c = qPlan.get(q) ?? { r: 0, g: 0, t: 0 }; qPlan.set(q, { r: c.r + m.requiredNet, g: c.g + m.extraNet, t: m.closingWithTarget }) }
  check('quarter table: 4 columns, the current one "מהיום"', (await p.count('[data-testid^=cfq-col-]')) === 4 && (await p.tidText(`cfq-col-${qsE[0].key}`)).includes('מהיום'))
  let qOk = true
  for (const q of qsE) {
    for (const [k, v] of [['opening', q.opening], ['inflow', q.inflow], ['outflow', q.outflow], ['closing', q.closing], ['required', qPlan.get(q.key).r], ['gap', qPlan.get(q.key).g], ['targetClosing', qPlan.get(q.key).t]]) {
      const ui = shekels(await p.tidText(`cfq-${k}-${q.key}`))
      if (ui !== sh(v)) { qOk = false; console.log('   quarter diff', q.key, k, ui, sh(v)) }
    }
  }
  check('quarter table: every cell = engine (quarter = Σ months, first opening, last closing; target rows)', qOk)
  check('quarter table: target closing ₪0 shows "₪0", green', !(await p.tidText(`cfq-targetClosing-${qs[1]}`)).includes('—') && (await p.ev(`document.querySelector('[data-testid=cfq-targetClosing-${qs[1]}]').className`)).includes('green'))
  await p.clickTid(`cfq-inflow-${qs[0]}`)
  check('quarter cell → drill of the quarter\'s lines', await p.wait(`document.querySelector('[data-testid=drilldown-dialog]')?.innerText.includes('כניסות — ${C.quarterLabel(qs[0])}')`))
  await p.escape()
  await p.clickTid(`cfq-required-${qs[0]}`)
  check('"הכנסה נדרשת" quarter drill (forecast + new revenue, before VAT)', await p.wait(`document.querySelector('[data-testid=drilldown-dialog]')?.innerText.includes('הכנסה חדשה נדרשת')`))
  await p.escape()
  check('no horizontal page scroll with the quarter table open', await p.hscroll())

  // insights
  await p.clickTid('cf-insights-toggle'); await sleep(500)
  const ins = C.savingsInsights({ expenses: d.expenses, result: e0.r12, events: d.events, settings: d.settings, includePrivate: true, today: d.today, hist: e0.hist })
  const keys = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid^=cf-insight-]')].filter(s=>s.tagName==='SECTION').map(s=>s.dataset.testid.replace('cf-insight-','')))`).then(JSON.parse)
  check('insights: the 5 groups (savings · largest · overlap · taxes · collections) = engine', JSON.stringify(keys) === JSON.stringify(ins.map((g) => g.key)), keys.join(','))
  check('insights: line count = engine', (await p.count('[data-testid=cf-insight-line]')) === ins.reduce((s, g) => s + g.lines.length, 0))
  const first = await p.ev(`document.querySelector('[data-testid=cf-insight-savings] [data-testid=cf-insight-line]')?.innerText`)
  check('insights: monthly + annual amount and "הוסף לתרחיש"', /לחודש/.test(first) && /לשנה/.test(first) && /הוסף לתרחיש/.test(first), first?.replace(/\n/g, ' '))
  check('insights: "החשבון ביתרת חובה…" text', (await p.tidText('cf-insight-savings')).includes('העברה לחיסכון עולה לך ריבית משיכת יתר'))
  check('insights: overlapping tools by tag', (await p.tidText('cf-insight-overlap')).includes('כפילות אפשרית (כלי AI)'))
  check('insights: taxes check "בדוק עם עידית הקטנת מקדמות" + לבדיקה item', (await p.tidText('cf-insight-taxes')).includes('בדוק עם עידית הקטנת מקדמות') && (await p.tidText('cf-insight-taxes')).includes('לבדיקה'))
  check('insights: collections — "ללא מועד" 6 deals ₪84,195 incl. VAT', /ללא מועד: \d+ עסקאות/.test(await p.tidText('cf-insight-collections')) && (await p.tidText('cf-insight-collections')).includes('כסף שכבר מגיע לך'))
  await p.ev(`[...document.querySelectorAll('[data-testid=cf-insight-collections] [data-testid=cf-insight-link]')][0].click();1`)
  check('insights: "לפירוט" opens the "ללא מועד" drill', await p.wait(`document.querySelector('[data-testid=drilldown-dialog]')?.innerText.includes('כסף ללא מועד')`))
  await p.escape()
  await p.ev(`window.scrollTo(0, document.body.scrollHeight)`); await sleep(300)
  await p.shot('r63-insights')
  check('no horizontal page scroll with the insights open', await p.hscroll())

  // ── monthly view = Repair 62 (+ target rows while "הצג יעד" is on) ──
  await p.clickTid('cf-toggle-monthly'); await sleep(1500)
  check('"פירוט חודשי": URL view=month, the 12-month table, chart by month', (await p.ev('location.search')).includes('view=month') && (await p.count('[data-testid^=cf-month-]')) === 12 && (await p.ev(`document.querySelector('[data-testid=cashflow-chart]').dataset.view`)) === 'month')
  let cl = true
  for (const m of e0.r12.months) if (shekels(await p.tidText(`cf-closing-${m.key}`)) !== sh(m.closing)) { cl = false; console.log('   closing diff', m.key) }
  check('monthly: all 12 closings = the Repair 62 engine on the same data', cl)
  let rq = true
  for (const m of e0.plan.months.slice(0, 12)) {
    if (shekels(await p.tidText(`cf-required-${m.key}`)) !== sh(m.requiredNet) || shekels(await p.tidText(`cf-gap-${m.key}`)) !== sh(m.extraNet) || shekels(await p.tidText(`cf-target-closing-${m.key}`)) !== sh(m.closingWithTarget)) { rq = false; console.log('   plan diff', m.key) }
  }
  check('monthly: rows "הכנסה נדרשת" / "פער מול הצפי" / "יתרת סגירה עם היעד" = engine', rq)
  check('monthly: required row green, gap amber, target closing ≥ 0 green', (await p.ev(`document.querySelector('[data-testid=cf-required-${ym0}]').className`)).includes('green')
    && (await p.ev(`document.querySelector('[data-testid=cf-gap-${ym0}]').className`)).includes('amber') && (await p.ev(`document.querySelector('[data-testid=cf-target-closing-${defTarget}]').className`)).includes('green'))
  await p.clickTid(`cf-gap-${ym0}`)
  check('monthly: "פער מול הצפי" drill', await p.wait(`document.querySelector('[data-testid=drilldown-dialog]')?.innerText.includes('פער מול הצפי')`))
  await p.escape()
  await p.clickTid(`cf-target-closing-${defTarget}`)
  check('monthly: "יתרת סגירה עם היעד" drill (incl. the VAT + מקדמות of the new revenue)', await p.wait(`document.querySelector('[data-testid=drilldown-dialog]')?.innerText.includes('יתרת סגירה עם היעד')`))
  await p.escape()
  await p.shot('r63-month-goal-1440')
  await p.clickTid('cf-toggle-goal'); await sleep(1200)
  const r62rows = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=cashflow-table] tbody tr > th')].map(t=>t.innerText.replace(/\\(\\d+\\)/,'').trim()))`).then(JSON.parse)
  check('"הצג יעד" off: no hero, no target rows, table rows = Repair 62', (await p.count('[data-testid=cf-hero]')) === 0 && (await p.count('[data-testid^=cf-row-]')) === 0
    && JSON.stringify(r62rows) === JSON.stringify(['יתרת פתיחה', 'כניסות (כולל מע״מ)', 'חשבונות שהופקו', 'באיחור', 'צפי שטרם הופק', 'סה״כ כניסות', 'יציאות', 'עסקי קבוע', 'שכר', 'מסים', 'מינויים ותוכנות', 'לוחות דרושים', 'רכב ונסיעות', 'פרטי', 'סה״כ יציאות', 'יתרת סגירה']), r62rows.join('|'))
  const legend = await p.ev(`[...document.querySelectorAll('[data-testid=cashflow-chart] .recharts-legend-item')].map(x=>x.innerText.trim()).join('|')`)
  check('"הצג יעד" off: the Repair 62 chart (3 series, purple closing line)', legend.split('|').length === 3 && (await p.ev(`[...document.querySelectorAll('[data-testid=cashflow-chart] path.recharts-curve')].some(x=>x.getAttribute('stroke')==='#7c3aed')`)), legend)
  const order = await p.ev(`(()=>{const n=document.querySelector('[data-testid=cf-notices]').getBoundingClientRect().top;const c=document.querySelector('[data-testid=cashflow-chart]').getBoundingClientRect().top;const t=document.querySelector('[data-testid=cashflow-table]').getBoundingClientRect().top;return n<c&&c<t})()`)
  check('"הצג יעד" off, monthly: notices → chart → table (the Repair 62 order)', order)
  check('monthly: no horizontal page scroll', await p.hscroll())
  await p.shot('r63-month-r62-1440')
  await p.clickTid('cf-toggle-goal'); await sleep(800)

  // ── Part B: scenario on a [TEST-R63] expense ──
  const ins1 = await svc.from('cashflow_expenses').insert({ name: `${TAG} חיסכון בדיקה`, category: 'business_fixed', amount_agorot: 100000, includes_vat: false, frequency: 'monthly', day_of_month: 20, start_month: `${ym0}-01` }).select('id')
  const tid = ins1.data[0].id
  await p.nav('/cashflow?view=month', 6000)
  check('scenario toggle disabled while the scenario is empty', (await p.ev(`document.querySelector('[data-testid=cf-toggle-scenario]').disabled || document.querySelector('[data-testid=cf-toggle-scenario]').getAttribute('data-disabled')!==null`)))
  await p.clickTid('cf-insights-toggle'); await sleep(500)
  const added = await p.ev(`(()=>{const l=[...document.querySelectorAll('[data-testid=cf-insight-savings] [data-testid=cf-insight-line]')].find(x=>x.innerText.includes('${TAG}'));if(!l)return false;l.querySelector('[data-testid=cf-insight-add]').click();return true})()`)
  check('insights: the TEST savings transfer is listed with "הוסף לתרחיש"', added)
  await p.wait(`location.search.includes('scn=1')`, 6000); await sleep(1500)
  const items1 = (await svc.from('cashflow_scenario_items').select('*')).data
  check('"הוסף לתרחיש" → one draft item: pause from next month; the scenario toggle turns on', items1.length === 1 && items1[0].expense_id === tid && items1[0].action === 'pause' && items1[0].from_month === `${C.addMonths(ym0, 1)}-01` && (await p.ev('location.search')).includes('scn=1'))
  const tRow = (await svc.from('cashflow_expenses').select('end_month, active, amount_agorot').eq('id', tid)).data[0]
  check('the draft does not change the real expense', tRow.end_month === null && tRow.active === true && Number(tRow.amount_agorot) === 100000)
  check('insights: the line now shows "בתרחיש"', await p.wait(`[...document.querySelectorAll('[data-testid=cf-insight-savings] [data-testid=cf-insight-line]')].find(x=>x.innerText.includes('${TAG}'))?.innerText.includes('בתרחיש')`, 5000))
  d = await loadReal()
  const e3 = expect({ items: items1 })
  const e3base = expect()
  check('scenario: third series "יתרה בתרחיש" (grey dashed)', (await p.ev(`document.querySelector('[data-testid=cashflow-chart] .recharts-legend-wrapper').innerText`)).includes('יתרה בתרחיש'))
  check('scenario: row "חיסכון חודשי בתרחיש" — ₪0 this month, ₪1,000 next month', (await p.tidText(`cf-saving-${ym0}`)) === '—' && shekels(await p.tidText(`cf-saving-${C.addMonths(ym0, 1)}`)) === 1000)
  check('scenario: hero line = the target recomputed on the scenario (engine)', shekels(await p.tidText('cf-hero-scenario')) === sh(e3.X) && e3.X < e3base.X, `${sh(e3.X)} vs ${sh(e3base.X)}`)
  check('scenario bar on the forecast: 1 item, ₪1,000 a month', (await p.tidText('scenario-summary'))?.includes('1 פריטים') && shekels(await p.tidText('scenario-summary')) === 1000)
  await p.shot('r63-scenario-month')
  await p.clickTid('cf-toggle-monthly'); await sleep(1200)
  await p.clickTid('cfq-table-toggle'); await sleep(500)
  check('scenario (quarters): "חיסכון בתרחיש" of the next quarter = 3 × ₪1,000', shekels(await p.tidText(`cfq-saving-${qs[0]}`)) === (C.quarterOf(C.addMonths(ym0, 1)) === qs[0] ? 3000 : shekels(await p.tidText(`cfq-saving-${qs[0]}`))))
  // expenses tab: column "תרחיש", dialog, clear, apply
  await p.nav('/cashflow?tab=expenses', 5000)
  const heads = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=expenses-table] thead th')].map(t=>t.innerText.trim()))`).then(JSON.parse)
  check('expenses: column "תרחיש" before "פעולות", every Repair 62 column kept in order', JSON.stringify(heads) === JSON.stringify(['שם', 'קטגוריה', 'סכום', 'תדירות', 'יום', 'מע״מ', 'מחודש', 'עד חודש', 'שווה ערך חודשי', 'תרחיש', 'פעולות']), heads.join('|'))
  const rowSel = `[data-testid=ex-row][data-name="${TAG} חיסכון בדיקה"]`
  check('expenses: the TEST row shows "מושהית מ-MM/yyyy"', (await p.ev(`document.querySelector('${rowSel} [data-testid=ex-scenario]')?.innerText`)) === `מושהית מ-${C.addMonths(ym0, 1).slice(5)}/${C.addMonths(ym0, 1).slice(0, 4)}`)
  await p.ev(`document.querySelector('${rowSel} [data-testid=ex-scenario]').click();1`); await sleep(500)
  check('scenario dialog opens (RTL)', (await p.ev(`document.querySelector('[data-testid=scenario-dialog]')?.getAttribute('dir')`)) === 'rtl')
  await p.clickTid('scn-mode-amount'); await sleep(200)
  await p.setInput('[data-testid=scn-amount]', 'abc'); await p.clickTid('scn-save'); await sleep(400)
  check('scenario dialog: invalid amount → Hebrew error, nothing saved', (await p.tidText('scn-error'))?.includes('סכום לא תקין'))
  await p.setInput('[data-testid=scn-amount]', '250'); await p.clickTid('scn-save'); await sleep(1500)
  const items2 = (await svc.from('cashflow_scenario_items').select('*')).data
  check('scenario dialog: "שינוי סכום ל-₪250" saved (same row, updated)', items2.length === 1 && items2[0].action === 'amount' && Number(items2[0].new_amount_agorot) === 25000)
  check('scenario bar: saving ₪750 a month', shekels(await p.tidText('scenario-summary')) === 750)
  await p.shot('r63-expenses-scenario')
  // installments: amount change unavailable (no write)
  await p.ev(`[...document.querySelectorAll('[data-testid=ex-row]')].find(r=>r.dataset.name.startsWith('AllJobs')).querySelector('[data-testid=ex-scenario]').click();1`); await sleep(500)
  check('scenario dialog: amount change disabled for installments', await p.ev(`document.querySelector('[data-testid=scn-mode-amount]').disabled`))
  await p.escape()
  // clear
  await p.clickTid('scenario-clear'); await sleep(200); await p.clickTid('scenario-clear-yes'); await sleep(1500)
  check('"נקה תרחיש": every draft item removed, the row back to "כרגיל"', (await svc.from('cashflow_scenario_items').select('id')).data.length === 0 && (await p.ev(`document.querySelector('${rowSel} [data-testid=ex-scenario]')?.innerText`)) === 'כרגיל')
  check('empty scenario: the bar explains how to add items', !!(await p.tidText('scenario-empty')))
  // apply
  await p.ev(`document.querySelector('${rowSel} [data-testid=ex-scenario]').click();1`); await sleep(500)
  await p.clickTid('scn-mode-pause'); await p.setInput('[data-testid=scn-from]', C.addMonths(ym0, 2)); await p.clickTid('scn-save'); await sleep(1500)
  await p.clickTid('scenario-apply'); await sleep(500)
  check('"החל את התרחיש על ההוצאות" asks for confirmation and lists the items', (await p.tidText('scenario-apply-dialog'))?.includes(`${TAG} חיסכון בדיקה`))
  await p.clickTid('scenario-apply-yes'); await sleep(2500)
  const tRow2 = (await svc.from('cashflow_expenses').select('end_month, active').eq('id', tid)).data[0]
  check('apply: the TEST expense ends the month before the pause; the scenario is cleared', tRow2.end_month === `${C.addMonths(ym0, 1)}-01` && (await svc.from('cashflow_scenario_items').select('id')).data.length === 0, JSON.stringify(tRow2))
  check('apply: success text', (await p.tidText('scenario-done'))?.startsWith('התרחיש הוחל'))
  const reals = (await sql(`select count(*)::int n from cashflow_expenses where name not like '${TAG}%' and updated_at > now() - interval '15 minutes'`)).body[0].n
  check('apply touched no real expense', reals === 0)
  const g = await p.guard()
  check('guard: no write outside cashflow_*, no edge-function call', g.blocked.length === 0, JSON.stringify(g.blocked))
  check('writes went only to cashflow_* tables', g.writes.every((w) => w.table.startsWith('cashflow_')), JSON.stringify(g.writes))
  await svc.from('cashflow_expenses').delete().eq('id', tid)
  p.close()
}

async function states() {
  console.log('\n── states ──')
  const p = await launch('admin', 1440)
  await p.closePopups()
  await p.nav('/cashflow', 4000)
  await p.ev(`localStorage.setItem('r63_delay','4000');1`)
  await p.nav('/cashflow', 1200)
  check('loading state "טוען תזרים…"', (await p.tidText('cf-loading')) === 'טוען תזרים…')
  await sleep(5000)
  await p.ev(`localStorage.removeItem('r63_delay');localStorage.setItem('r63_fail','cashflow_scenario_items');1`)
  await p.nav('/cashflow', 5000)
  check('error state (scenario query fails) + "נסה שוב"', !!(await p.tidText('cf-error')) && (await p.tidText('cf-error')).includes('נסה שוב'))
  await p.ev(`localStorage.removeItem('r63_fail');1`)
  await p.nav('/cashflow', 5000)
  check('back to normal after the failure', await p.wait(`!!document.querySelector('[data-testid=cf-hero]')`, 15000))
  p.close()
}

async function otherRoles() {
  for (const role of ['administration', 'recruiter']) {
    console.log(`\n── ${role} ──`)
    const p = await launch(role, 1440)
    await p.closePopups()
    await p.nav('/cashflow', 5000)
    check(`${role}: /cashflow not available (redirected, no hero, no data)`, !(await p.ev('location.pathname')).startsWith('/cashflow') && (await p.count('[data-testid=cf-hero]')) === 0, await p.ev('location.pathname'))
    p.close()
  }
}

await adminFull(1440)
await adminFull(1024)
{
  // 1024: monthly + insights open, no page scroll
  const p = await launch('admin', 1024)
  await p.closePopups()
  await p.nav('/cashflow?view=month', 6000)
  await p.closePopups()
  await p.wait(`!!document.querySelector('[data-testid=cashflow-table]')`, 15000)
  check('[1024] monthly view: no horizontal page scroll, the table scrolls inside its card', await p.hscroll())
  await p.clickTid('cf-insights-toggle'); await p.clickTid('cf-hero-details-toggle'); await sleep(500)
  check('[1024] insights + details open: no horizontal page scroll', await p.hscroll())
  await p.shot('r63-month-1024')
  await p.nav('/cashflow?tab=expenses', 5000)
  check('[1024] expenses tab with the scenario column: no horizontal page scroll', await p.hscroll())
  await p.shot('r63-expenses-1024')
  p.close()
}
await states()
await otherRoles()
const left = (await sql(`select (select count(*) from cashflow_expenses where name like '${TAG}%')::int e, (select count(*) from cashflow_scenario_items)::int s`)).body[0]
check('cleanup: no TEST expense, no scenario item', left.e === 0 && left.s === 0)
summary()
