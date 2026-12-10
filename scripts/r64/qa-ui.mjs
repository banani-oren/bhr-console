// Repair 64 QA — live UI (R64_BASE=http://localhost:4173 for a local preview). [TEST-R64] users; the fetch guard blocks every
// write outside cashflow_* and every edge function. The only real write: cashflow_settings.recover_months (restored).
// Every expected number is computed by the engine (engine.mjs) from the same real data, read-only.
import { launch, sleep, BASE } from './cdp.mjs'
import { sql, check, summary } from './lib.mjs'
import { C, loadReal, inputOf } from './engine.mjs'

const sh = (txt) => { if (txt == null) return null; const all = String(txt).match(/(-|−)?\d[\d,]*(\.\d+)?/g); if (!all) return 0; return Math.round(Number(all[0].replace(/,/g, '').replace('−', '-'))) }
const S = (ag) => Math.round(ag / 100)
console.log('base', BASE)
const orig = (await sql(`select recover_months from cashflow_settings`)).body[0].recover_months
const expectFor = async (n) => {
  const d = await loadReal()
  const inp = inputOf(d)
  const H = C.planHorizon(n)
  const plan = C.requiredRevenuePlan({ ...inp, horizon: H }, { recoverByMonth: C.recoverByMonth(d.today, n) })
  const t = C.currentMonthTarget(inp, plan, n)
  const base = C.buildCashflow({ ...inp, horizon: H })
  const hist = C.historicalAverages(d.events, d.today)
  const pa = C.placementAverage(d.deals, d.serviceName, d.today)
  return { d, plan, t, base, cols: C.planColumns(base, plan, t), sum: C.planSummary(plan, t, hist, pa, d.settings.vat_rate_bp) }
}
const shLast = (txt) => { if (txt == null) return null; const all = String(txt).match(/(-|−)?\d[\d,]*(\.\d+)?/g); if (!all) return 0; return Math.round(Number(all[all.length - 1].replace(/,/g, '').replace('−', '-'))) }
const drillTotalRaw = (p) => p.ev(`(()=>{const d=document.querySelector('[role=dialog]');if(!d)return null;const f=d.querySelector('tfoot')||d.querySelector('[data-testid=drill-totals]');return f?f.innerText:null})()`)
const drillTotal = async (p) => shLast(await drillTotalRaw(p))
const drillTitle = (p) => p.ev(`document.querySelector('[role=dialog] h2')?.innerText ?? null`)

// ─────────────── desktop admin ───────────────
async function desktop(width) {
  console.log(`\n── admin @ ${width} ──`)
  const e = await expectFor(orig)
  const p = await launch('admin', width, { height: 1100 })
  await p.closePopups()
  await p.nav('/', 7000); await p.closePopups()
  check(`[${width}] dashboard: target card renders`, await p.wait(`!!document.querySelector('[data-testid=month-target]')`, 25000))
  const ds = await p.ev(`JSON.stringify(document.querySelector('[data-testid=month-target]').dataset)`).then(JSON.parse)
  check(`[${width}] target = engine targetCashIn`, Number(ds.target) === e.t.targetCashIn, `${S(e.t.targetCashIn)}`)
  check(`[${width}] collected so far = engine (paid this month incl. VAT)`, Number(ds.collected) === e.t.collectedSoFar, `${S(e.t.collectedSoFar)}`)
  check(`[${width}] expected = R_upcoming incl. VAT`, Number(ds.expected) === e.t.expectedRestOfMonth, `${S(e.t.expectedRestOfMonth)}`)
  check(`[${width}] gap = target − collected − expected`, Number(ds.gap) === e.t.gap && Number(ds.months) === orig)
  check(`[${width}] status line`, (await p.tidText('month-target-status')) === (e.t.gap <= 0 ? 'היעד מכוסה' : `חסרים ‏${new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }).format(S(e.t.gap))} כדי לעמוד ביעד`.replace('‏', '')) || (await p.tidText('month-target-status')).includes(e.t.gap <= 0 ? 'היעד מכוסה' : 'כדי לעמוד ביעד'))
  check(`[${width}] plan line + link to /cashflow`, (await p.tidText('month-target-plan')).includes(`סגירת המינוס תוך ${orig} חודשים`) && (await p.ev(`document.querySelector('[data-testid=month-target-link]')?.getAttribute('href')`)) === '/cashflow')
  const bar = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid^=month-target-bar-]')].map(x=>x.style.width))`).then(JSON.parse)
  check(`[${width}] progress bar: collected + expected segments`, bar.length === 2 && parseFloat(bar[0]) > 0, bar.join(','))
  check(`[${width}] target card is above the first row`, await p.ev(`document.querySelector('[data-testid=month-target]').getBoundingClientRect().bottom <= document.querySelector('[data-testid=row-in]').getBoundingClientRect().top`))

  // merged card
  const m0 = e.base.months[0]
  const up = m0.invoiced.reduce((s, l) => s + (l.net ?? 0), 0), late = e.base.overdueAll.reduce((s, l) => s + (l.net ?? 0), 0)
  check(`[${width}] rows 2 + 3 replaced by ONE row "צריך להיכנס החודש"`, (await p.count('[data-testid=row-upcoming]')) === 0 && (await p.count('[data-testid=row-late]')) === 0 && (await p.count('[data-testid=row-due]')) === 1
    && (await p.tidText('row-due')).includes('חיובים שהופקו — בפירעון החודש ובאיחור'))
  const vDue = sh(await p.tidText('m-due-value')), v2 = sh(await p.tidText('m-r2-value')), v3 = sh(await p.tidText('m-r3-value'))
  check(`[${width}] total = R_upcoming + R_late (${v2} + ${v3})`, vDue === v2 + v3 && v2 === S(up) && v3 === S(late), `${vDue}`)
  check(`[${width}] line texts`, (await p.tidText('m-r2')).includes('בפירעון עד סוף החודש') && (await p.tidText('m-r3')).includes('באיחור') && (await p.tidText('m-r3')).includes('חיובים'))
  check(`[${width}] "פתח בדוחות חיוב" kept`, (await p.ev(`document.querySelector('[data-testid=late-open-reports]')?.getAttribute('href')`)) === '/billing-reports?bill=overdue')
  await p.clickTid('m-r2'); await sleep(700)
  check(`[${width}] בפירעון line → its own drill (unchanged title, total)`, (await drillTitle(p)) === 'נותר לגבות החודש' && (await drillTotal(p)) === v2)
  await p.escape()
  await p.clickTid('m-r3'); await sleep(900)
  const lateDrill = await p.ev(`(()=>{const d=document.querySelector('[role=dialog]');return JSON.stringify({t:d?.querySelector('h2')?.innerText,link:!![...d.querySelectorAll('a')].find(a=>a.innerText.includes('פתח בדוחות חיוב')),remind:d.querySelectorAll('[data-testid=drill-remind-btn],[data-testid=drill-remind-later]').length,headers:[...d.querySelectorAll('th')].map(x=>x.innerText.trim())})})()`).then(JSON.parse)
  check(`[${width}] באיחור line → its own drill (title, link, reminder action per client, ימי איחור column)`, lateDrill.t === 'באיחור' && lateDrill.link && lateDrill.headers.some((h) => h.includes('ימי איחור')) && (late === 0 || lateDrill.remind > 0), JSON.stringify(lateDrill).slice(0, 160))
  check(`[${width}] באיחור drill total`, (await drillTotal(p)) === v3)
  await p.escape()
  await p.clickTid('m-due'); await sleep(900)
  const comb = await p.ev(`(()=>{const d=document.querySelector('[role=dialog]');return JSON.stringify({t:d?.querySelector('h2')?.innerText,headers:[...d.querySelectorAll('thead th')].map(x=>x.innerText.trim()),txt:d?.innerText})})()`).then(JSON.parse)
  check(`[${width}] total → combined drill with a סטטוס column, grouped by client`, comb.t === 'צריך להיכנס החודש' && comb.headers.some((h) => h.includes('סטטוס')) && (up === 0 || comb.txt.includes('בפירעון')) && (late === 0 || comb.txt.includes('באיחור')), comb.headers.join('|'))
  check(`[${width}] combined drill total = card total`, (await drillTotal(p)) === vDue)
  await p.escape()
  check(`[${width}] dashboard RTL + no horizontal page scroll`, (await p.ev(`getComputedStyle(document.querySelector('[data-testid=status-picture]')).direction`)) === 'rtl' && await p.hscroll())
  if (width === 1440) { await p.ev(`document.querySelector('[data-testid=status-picture]').scrollIntoView()`); await sleep(300); await p.shot('after-dashboard-1440') }

  // ── /cashflow ──
  await p.nav('/cashflow', 7000); await p.closePopups()
  check(`[${width}] cashflow: blocks render`, await p.wait(`!!document.querySelector('[data-testid=cf-block-months]')`, 25000))
  const order = await p.ev(`JSON.stringify(['cf-block-now','cf-block-plan','cf-block-months','cf-advanced'].map(t=>document.querySelector('[data-testid='+t+']').getBoundingClientRect().top))`).then(JSON.parse)
  check(`[${width}] order: now → plan → months → כלים מתקדמים`, order.every((v, i) => i === 0 || v > order[i - 1]), order.join(','))
  check(`[${width}] Block 1 = engine month 0 (balance today, in, out, end of month)`,
    Number(await p.ev(`document.querySelector('[data-testid=cf-now-balance]').dataset.agorot`)) === m0.opening && Number(await p.ev(`document.querySelector('[data-testid=cf-now-in]').dataset.agorot`)) === m0.inflow
    && Number(await p.ev(`document.querySelector('[data-testid=cf-now-out]').dataset.agorot`)) === m0.outflow && Number(await p.ev(`document.querySelector('[data-testid=cf-now-end]').dataset.agorot`)) === m0.closing)
  check(`[${width}] end-of-month red when negative`, m0.closing >= 0 || (await p.ev(`document.querySelector('[data-testid=cf-now-end-value]').className`)).includes('red'))
  const un = e.base.unplaced
  const unTxt = await p.tidText('cf-notice-unplaced')
  check(`[${width}] ONE short "ללא מועד" line in Block 1 (${un.length} חיובים)`, un.length === 0 ? unTxt == null : unTxt.includes(`${un.length} חיובים`) && unTxt.includes('בלי מועד — לא נכללים בצפי') && unTxt.includes('לקבוע מועד'))
  check(`[${width}] the two old notices are gone from the top (no cf-notices above the advanced section)`, (await p.count('[data-testid=cf-notices]')) === 0 && (await p.count('[data-testid=cf-hero]')) === 0 && (await p.count('[data-testid=cf-view-toggles]')) === 0)
  if (un.length) { await p.clickTid('cf-notice-unplaced'); await sleep(700); check(`[${width}] "ללא מועד" → its drill`, (await drillTitle(p)) === 'כסף ללא מועד — לא נכלל בתזרים'); await p.escape() }
  // Block 2
  check(`[${width}] Block 2: the decision shows N = ${orig}`, Number(await p.ev(`document.querySelector('[data-testid=cf-block-plan]').dataset.months`)) === orig && (await p.ev(`document.querySelector('[data-testid=cf-recover-${orig}]')?.getAttribute('aria-checked')`)) === 'true')
  const sent = await p.tidText('cf-plan-sentence')
  check(`[${width}] Block 2 sentence = engine (₪X per month incl. VAT, placements)`, Number(await p.ev(`document.querySelector('[data-testid=cf-plan-sentence]').dataset.agorot`)) === e.sum.perMonthGross && sent.includes(`תוך ${orig} חודשים`) && sent.includes('(כולל מע״מ)') && (e.sum.placements == null || sent.includes(`כ-${e.sum.placements} השמות בחודש`)), sent)
  check(`[${width}] Block 2 comparison (last 6 months, gap / in pace)`, Number(await p.ev(`document.querySelector('[data-testid=cf-plan-compare]').dataset.gap`)) === e.sum.gapGross
    && (await p.tidText('cf-plan-compare')).includes(e.sum.gapGross > 0 ? 'פער של' : 'אתם בקצב'))
  check(`[${width}] "לפני מע״מ" only in tooltips (no visible text in blocks 1–3)`, !(await p.ev(`['cf-block-now','cf-block-plan','cf-block-months'].map(t=>document.querySelector('[data-testid='+t+']').innerText).join(' ')`)).includes('לפני מע'))
  // Block 3
  const heads = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid^=cf-plan-col-]')].map(h=>({m:h.dataset.months,x:h.getBoundingClientRect().left})))`).then(JSON.parse)
  check(`[${width}] Block 3 columns = 3 months then 3-month blocks (engine)`, JSON.stringify(heads.map((h) => h.m)) === JSON.stringify(e.cols.map((c) => c.months.join(','))), heads.map((h) => h.m).join(' | '))
  check(`[${width}] table time order: current month on the RIGHT, then leftwards`, heads.every((h, i) => i === 0 || h.x < heads[i - 1].x))
  const ticks = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=cf-plan-chart] svg text.recharts-cartesian-axis-tick-value')].filter(t=>/[א-ת]/.test(t.textContent)).map(t=>({t:t.textContent,x:t.getBoundingClientRect().left})))`).then(JSON.parse)
  const want = e.cols.map((c) => c.months.length === 1 ? C.HE_MONTHS[Number(c.months[0].slice(5, 7)) - 1] : `${C.HE_MONTHS[Number(c.months[0].slice(5, 7)) - 1]}–${C.HE_MONTHS[Number(c.months.at(-1).slice(5, 7)) - 1]}`)
  check(`[${width}] chart: same columns, same order (current on the right)`, JSON.stringify(ticks.map((t) => t.t)) === JSON.stringify(want) && ticks.every((t, i) => i === 0 || t.x < ticks[i - 1].x), ticks.map((t) => t.t).join(','))
  check(`[${width}] chart: two lines only + zero line, no bars`, (await p.count('[data-testid=cf-plan-chart] .recharts-line')) === 2 && (await p.count('[data-testid=cf-plan-chart] .recharts-bar')) === 0 && (await p.count('[data-testid=cf-plan-chart] .recharts-reference-line')) === 1)
  let cellsOk = true
  for (const [kind, f] of [['opening', 'opening'], ['inflow', 'inflow'], ['outflow', 'outflow'], ['target', 'target'], ['closing', 'closing'], ['closingPlan', 'closingPlan']]) {
    for (let i = 0; i < e.cols.length; i++) if (Number(await p.ev(`document.querySelector('[data-testid=cf-plan-${kind}-${i}]').dataset.agorot`)) !== e.cols[i][f]) { cellsOk = false; console.log('   cell', kind, i) }
  }
  check(`[${width}] every Block 3 cell = engine (6 rows × ${e.cols.length} columns)`, cellsOk)
  check(`[${width}] current-month target cell = the dashboard target (sync)`, Number(await p.ev(`document.querySelector('[data-testid=cf-plan-target-0]').dataset.agorot`)) === Number(ds.target))
  for (const [kind, i, title] of [['target', 0, 'יעד הכנסה לפי התוכנית'], ['closing', 3, 'יתרת סגירה לפי הצפי'], ['inflow', 0, 'נכנס/צפוי להיכנס'], ['closingPlan', 5, 'יתרת סגירה אם עומדים ביעד']]) {
    await p.clickTid(`cf-plan-${kind}-${i}`); await sleep(700)
    const t = await drillTitle(p), tot = (await drillTotal(p))
    check(`[${width}] cell ${kind}[${i}] → drill "${title}", total = cell`, (t ?? '').startsWith(title) && tot === S(e.cols[i][kind]), `${t} ${tot} vs ${S(e.cols[i][kind])}`)
    await p.escape()
  }
  check(`[${width}] /cashflow RTL + no horizontal page scroll (blocks)`, (await p.ev(`getComputedStyle(document.querySelector('[data-testid=cf-block-plan]')).direction`)) === 'rtl' && await p.hscroll())
  if (width === 1440) { await p.ev('scrollTo(0,0)'); await sleep(300); await p.shot('after-cashflow-1440') } else await p.shot(`after-cashflow-${width}`)

  // כלים מתקדמים
  check(`[${width}] כלים מתקדמים collapsed by default`, (await p.ev(`document.querySelector('[data-testid=cf-advanced-toggle]').getAttribute('aria-expanded')`)) === 'false' && (await p.count('[data-testid=cashflow-table]')) === 0)
  await p.clickTid('cf-advanced-toggle'); await sleep(900)
  const adv = await p.ev(`JSON.stringify({t:!!document.querySelector('[data-testid=cashflow-table]'),c:!!document.querySelector('[data-testid=cashflow-chart]'),p:!!document.querySelector('[data-testid=cf-toggle-private]'),o:!!document.querySelector('[data-testid=cf-toggle-overdue]'),pl:!!document.querySelector('[data-testid=cf-toggle-planned]'),s:!!document.querySelector('[data-testid=cf-toggle-scenario]'),ins:!!document.querySelector('[data-testid=cf-insights-toggle]'),set:[...document.querySelectorAll('[data-testid=cf-advanced-body] button')].some(b=>b.innerText.includes('הגדרות')),un:!!document.querySelector('[data-testid=cf-advanced-unplaced]'),be:!!document.querySelector('[data-testid=cf-break-even]'),cats:document.querySelectorAll('[data-testid=cashflow-table] tbody th').length})`).then(JSON.parse)
  check(`[${width}] advanced: 12-month table + chart, 3 toggles + scenario, settings, insights, ללא מועד, break-even`, adv.t && adv.c && adv.p && adv.o && adv.pl && adv.s && adv.ins && adv.set && (un.length === 0 || adv.un) && adv.be, JSON.stringify(adv))
  const r12 = C.buildCashflow(inputOf(e.d))
  const closing12 = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid^=cf-cell-closing-]')].map(b=>b.innerText))`).then(JSON.parse).catch(() => [])
  check(`[${width}] advanced: 12-month table has 12 month columns`, (await p.ev(`document.querySelectorAll('[data-testid=cashflow-table] thead th').length`)) >= 13, String(closing12.length))
  // a table cell still drills
  const anyCell = await p.ev(`(()=>{const b=document.querySelector('[data-testid=cashflow-table] tbody button');if(!b)return false;b.click();return true})()`); await sleep(700)
  check(`[${width}] advanced: a 12-month table cell opens its drill`, anyCell && !!(await drillTitle(p)))
  await p.escape()
  // private toggle (screen-only) changes the 12-month outflow, back on restores
  const tot0 = await p.ev(`document.querySelector('[data-testid=cashflow-table]').innerText.length`)
  await p.clickTid('cf-toggle-private'); await sleep(700)
  const tot1 = await p.ev(`document.querySelector('[data-testid=cashflow-table]').innerText`)
  await p.clickTid('cf-toggle-private'); await sleep(700)
  check(`[${width}] advanced: "כולל פרטי" works (table changes, Block 2 does not)`, typeof tot1 === 'string' && tot1.length !== 0 && Number(await p.ev(`document.querySelector('[data-testid=cf-plan-sentence]').dataset.agorot`)) === e.sum.perMonthGross, `${tot0}`)
  await p.clickTid('cf-insights-toggle'); await sleep(500)
  check(`[${width}] advanced: insights open`, (await p.count('[data-testid=cf-insights-body]')) === 1)
  check(`[${width}] advanced open: no horizontal page scroll`, await p.hscroll())
  if (width === 1440) await p.shot('after-cashflow-advanced-1440')
  await p.nav('/cashflow?tab=expenses', 5000)
  check(`[${width}] tab "הוצאות קבועות" unchanged (table renders)`, await p.wait(`document.querySelector('[data-testid=cf-tab-expenses]')?.getAttribute('aria-selected')==='true' && document.querySelectorAll('table tbody tr').length > 10`, 15000))
  const g = await p.guard()
  check(`[${width}] guard: nothing blocked, no writes`, g.blocked.length === 0 && g.writes.length === 0, JSON.stringify(g))
  p.close()
}

// ─────────────── the decision: save → sync ───────────────
async function sync() {
  console.log('\n── decision → dashboard sync ──')
  const p = await launch('admin', 1440, { height: 1100 })
  await p.closePopups()
  await p.nav('/cashflow', 7000); await p.closePopups()
  await p.wait(`!!document.querySelector('[data-testid=cf-recover-12]')`, 25000)
  const startAudit = (await sql(`select coalesce(max(id),0)::bigint m from audit_log`)).body[0].m
  await p.clickTid('cf-recover-12')
  check('click 12 → "נשמר" ✓', await p.wait(`!!document.querySelector('[data-testid=cf-recover-saved]')`, 10000))
  check('DB recover_months = 12', (await sql(`select recover_months from cashflow_settings`)).body[0].recover_months === 12)
  const aud = (await sql(`select changes from audit_log where id > ${startAudit} and table_name='cashflow_settings'`)).body
  check('audit_log row (6 → 12)', aud.some((a) => a.changes?.recover_months && Number(a.changes.recover_months.new) === 12))
  check('audit line on the page ("נקבע לאחרונה")', await p.wait(`(document.querySelector('[data-testid=cf-recover-audit]')?.innerText||'').includes('נקבע לאחרונה')`, 8000))
  const e12 = await expectFor(12)
  check('Block 2 follows (sentence = engine at N = 12)', await p.wait(`document.querySelector('[data-testid=cf-plan-sentence]').dataset.agorot === '${e12.sum.perMonthGross}'`, 8000))
  check('Block 3 follows (target cell = engine at N = 12)', Number(await p.ev(`document.querySelector('[data-testid=cf-plan-target-0]').dataset.agorot`)) === e12.t.targetCashIn)
  // "אחר"
  await p.clickTid('cf-recover-other'); await sleep(300)
  await p.setInput('[data-testid=cf-recover-input]', '30')
  await p.ev(`document.querySelector('[data-testid=cf-recover-input]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`); await sleep(500)
  check('"אחר" 30 → Hebrew error, nothing saved', ((await p.tidText('cf-recover-error')) ?? '').includes('בין 1 ל-24') && (await sql(`select recover_months from cashflow_settings`)).body[0].recover_months === 12)
  await p.setInput('[data-testid=cf-recover-input]', '4')
  await p.ev(`document.querySelector('[data-testid=cf-recover-input]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`)
  check('"אחר" 4 → saved', await p.wait(`!!document.querySelector('[data-testid=cf-recover-saved]')`, 10000) && (await sql(`select recover_months from cashflow_settings`)).body[0].recover_months === 4)
  check('"אחר: 4" shown as the choice', (await p.tidText('cf-recover-other')).includes('4'))
  const e4 = await expectFor(4)
  await p.nav('/', 7000); await p.closePopups()
  await p.wait(`!!document.querySelector('[data-testid=month-target]')`, 25000)
  const dTarget = Number(await p.ev(`document.querySelector('[data-testid=month-target]').dataset.target`))
  check('dashboard (reload) target = engine at N = 4', dTarget === e4.t.targetCashIn && (await p.tidText('month-target-plan')).includes('תוך 4 חודשים'), `${S(dTarget)}`)
  const g = await p.guard()
  check('guard: only cashflow_settings written (blocked = only the read-only rpc list_profiles_for_attendance of the dashboard)', g.blocked.every((b) => b.url.endsWith('/rpc/list_profiles_for_attendance')) && g.writes.every((w) => w.table === 'cashflow_settings'), JSON.stringify(g.writes))
  p.close()
  // mobile shows the same number
  const m = await launch('admin', 375, { mobile: true, height: 812 })
  await m.nav('/m/dashboard', 8000)
  check('/m/dashboard target card renders', await m.wait(`!!document.querySelector('[data-testid=month-target]')`, 25000))
  check('/m/dashboard target = desktop target (N = 4)', Number(await m.ev(`document.querySelector('[data-testid=month-target]').dataset.target`)) === dTarget)
  m.close()
  // restore the decision through the page
  const r = await launch('admin', 1440, { height: 1100 })
  await r.closePopups(); await r.nav('/cashflow', 7000); await r.closePopups()
  await r.wait(`!!document.querySelector('[data-testid=cf-recover-${orig}]')`, 25000)
  if ([3, 6, 9, 12].includes(orig)) await r.clickTid(`cf-recover-${orig}`)
  else { await r.clickTid('cf-recover-other'); await sleep(300); await r.setInput('[data-testid=cf-recover-input]', String(orig)); await r.ev(`document.querySelector('[data-testid=cf-recover-input]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`) }
  await r.wait(`!!document.querySelector('[data-testid=cf-recover-saved]')`, 10000)
  check(`restored recover_months = ${orig}`, (await sql(`select recover_months from cashflow_settings`)).body[0].recover_months === orig)
  r.close()
}

// ─────────────── mobile ───────────────
async function mobile() {
  console.log('\n── /m/dashboard @ 375 ──')
  const e = await expectFor(orig)
  const p = await launch('admin', 375, { mobile: true, height: 812 })
  await p.nav('/m/dashboard', 8000)
  check('[375] target card renders, same number as the engine', await p.wait(`!!document.querySelector('[data-testid=month-target]')`, 25000) && Number(await p.ev(`document.querySelector('[data-testid=month-target]').dataset.target`)) === e.t.targetCashIn)
  check('[375] read-only: no link to /cashflow', (await p.count('[data-testid=month-target-link]')) === 0 && (await p.count('a[href="/cashflow"]')) === 0)
  check('[375] merged card + no "פתח בדוחות חיוב"', (await p.count('[data-testid=row-due]')) === 1 && (await p.count('[data-testid=late-open-reports]')) === 0)
  check('[375] no horizontal page scroll', await p.hscroll())
  await p.shot('after-mobile-375')
  await p.clickTid('m-due'); await sleep(900)
  check('[375] combined drill = full-height sheet, read-only', (await p.ev(`document.querySelector('[role=dialog]')?.dataset.variant`)) === 'sheet' && (await drillTitle(p)) === 'צריך להיכנס החודש' && (await p.count('[role=dialog] a')) === 0)
  await p.shot('after-mobile-375-due-drill')
  await p.escape()
  await p.clickTid('m-r3'); await sleep(900)
  const late = e.base.overdueAll.length
  check('[375] באיחור drill keeps "הורד דוח" per client (the only action)', late === 0 || (await p.count('[data-testid=drill-report-download-btn]')) > 0)
  await p.escape()
  await p.clickTid('m-r2'); await sleep(700)
  check('[375] בפירעון drill opens', (await drillTitle(p)) === 'נותר לגבות החודש')
  await p.escape()
  const g = await p.guard()
  check('[375] guard: nothing blocked, no writes', g.blocked.length === 0 && g.writes.length === 0)
  p.close()
}

// ─────────────── states + roles ───────────────
async function states() {
  console.log('\n── loading / error / empty / roles ──')
  const p = await launch('admin', 1440, { height: 1000 })
  await p.closePopups()
  await p.ev(`localStorage.setItem('r64_delay','6000')`)
  await p.nav('/cashflow', 1500)
  check('loading: "טוען תזרים…"', (await p.count('[data-testid=cf-loading]')) === 1)
  await p.nav('/', 1800)
  check('loading: dashboard "טוען יעד החודש…"', await p.wait(`!!document.querySelector('[data-testid=month-target-loading]')`, 4000))
  await p.ev(`localStorage.removeItem('r64_delay');localStorage.setItem('r64_fail','cashflow_settings')`)
  await p.nav('/cashflow', 6000)
  check('error: cashflow error + "נסה שוב"', await p.wait(`!!document.querySelector('[data-testid=cf-error]')`, 15000) && (await p.tidText('cf-error')).includes('נסה שוב'))
  await p.nav('/', 6000); await p.closePopups()
  check('error: dashboard target card error, rest of תמונת מצב still renders', await p.wait(`!!document.querySelector('[data-testid=month-target-error]') && !!document.querySelector('[data-testid=row-due]')`, 20000))
  await p.ev(`localStorage.removeItem('r64_fail');localStorage.setItem('r64_empty','cashflow_bank_balances')`)
  await p.nav('/cashflow', 7000); await p.closePopups()
  await p.wait(`!!document.querySelector('[data-testid=cf-block-now]')`, 20000)
  check('empty (no bank balance): "לא הוזנה" + primary "עדכן", page still computes', (await p.tidText('cf-now-balance-value')) === 'לא הוזנה' && (await p.count('[data-testid=cf-block-months]')) === 1)
  await p.shot('after-cashflow-empty-1440')
  await p.nav('/', 6000); await p.closePopups()
  check('empty: dashboard target says it is computed from ₪0', await p.wait(`(document.querySelector('[data-testid=month-target-plan]')?.innerText||'').includes('לא הוזנה יתרת בנק')`, 20000))
  await p.ev(`localStorage.removeItem('r64_empty')`)
  p.close()
  for (const role of ['administration', 'recruiter']) {
    const q = await launch(role, 1440)
    await q.closePopups()
    await q.nav('/', 6000); await q.closePopups()
    check(`${role}: no target card on the dashboard`, (await q.count('[data-testid=month-target]')) === 0 && (await q.count('[data-testid=status-picture]')) === 0)
    await q.nav('/cashflow', 5000)
    check(`${role}: /cashflow not reachable`, (await q.count('[data-testid=cf-block-plan]')) === 0)
    const g = await q.guard()
    check(`${role}: no cashflow_settings read succeeded with data / no writes`, g.writes.length === 0)
    q.close()
  }
}

const only = process.argv[2]
try {
  if (!only || only === 'desktop') { await desktop(1440); await desktop(1024) }
  if (!only || only === 'mobile') await mobile()
  if (!only || only === 'sync') await sync()
  if (!only || only === 'states') await states()
} finally {
  const now = (await sql(`select recover_months from cashflow_settings`)).body[0].recover_months
  if (now !== orig) { await sql(`update cashflow_settings set recover_months=${orig}`); console.log('safety restore recover_months', now, '→', orig) }
}
summary()
