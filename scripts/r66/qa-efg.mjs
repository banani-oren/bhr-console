// Repair 66 E/F/G — live UI QA (app.banani-hr.com), [TEST-R66] users, guarded fetch (nothing written, no edge fn).
// Real data at 1440 + 1024 + /m/dashboard 375; synthetic cases injected CLIENT-SIDE (r66_inject):
//   A = unbilled December hours of a [TEST-R66] client + an unfilled [TEST-R66] position with a billed advance + a big
//       planned charge in February (long terms → the card is ABOVE its target, the other months BELOW)
//   B = the same hours, now billed (an hours deal covering December + its billed event) → counted once, as the event.
import { launch, sleep } from './cdp.mjs'
import { check, summary, svc } from './lib.mjs'
import { C, loadReal, inputOf } from './engine.mjs'

const d = await loadReal()
const today = d.today
const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
const q = async (b) => { const r = await b; if (r.error) throw r.error; return r.data }
const [ev, tx, st, cl, hr, ph] = await Promise.all([
  q(svc.from('billing_events').select('*')), q(svc.from('transactions').select('*')), q(svc.from('service_types').select('id, name')),
  q(svc.from('clients').select('id, name, hourly_rate, payment_terms')),
  q(svc.from('hours_log').select('client_id, client_name, hours').eq('month', m).eq('year', y).is('billed_transaction_id', null)),
  q(svc.from('hours_log').select('client_id, client_name, hours, month, year').is('billed_transaction_id', null)),
])
const stMap = new Map(st.map((s) => [s.id, s.name]))
const GIYUS = st.find((s) => s.name === 'גיוס').id
const HRS = st.find((s) => s.name === 'שירות משאבי אנוש').id
const vat = d.settings.vat_rate_bp
const N = C.clampRecover(d.settings.recover_months)
const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const ILS2 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const money = (ag) => (ag % 100 === 0 ? ILS0 : ILS2).format(ag / 100) // = DrillDownDialog money()
const norm = (s) => String(s ?? '').replace(/[‎‏‪-‮ ]/g, ' ').replace(/\s+/g, ' ').trim()
const has = (txt, sub) => norm(txt).includes(norm(sub))

/** what the pages must show for a given data set (the same pure functions they run) */
function expected(x) {
  const pic = C.buildPicture({ events: x.events, deals: x.deals, serviceNameById: stMap, clients: x.clients, hours: x.row7, today, pendingHoursRows: x.hours })
  const inp = inputOf({ ...d, events: x.events, deals: x.deals, clients: x.clients, hours: x.hours })
  const plan = C.requiredRevenuePlan({ ...inp, horizon: C.planHorizon(N) }, { recoverByMonth: C.recoverByMonth(today, N) })
  const tg = C.monthTargets(plan)
  const months = pic.row5.months.map((mm) => {
    const exp = C.grossItems(mm.items, vat).reduce((s, i) => s + i.amount, 0)
    return { ...mm, v: tg.has(mm.key) ? C.monthVsTarget(exp, tg.get(mm.key)) : null }
  })
  const base = C.buildCashflow({ ...inp, horizon: C.planHorizon(N) })
  return { pic, months, base, plan }
}
const REAL = { events: ev, deals: tx, clients: cl, row7: hr, hours: ph }
const R = expected(REAL)
console.log('real months', R.months.map((mm) => [mm.key, mm.total, mm.v && [mm.v.target, mm.v.expected, mm.v.pct, mm.v.gap]]))

// ── synthetic [TEST-R66] rows ──
const uid = (n) => `00000000-0000-4000-8000-0000000066${String(n).padStart(2, '0')}`
const HC = { id: uid(30), name: '[TEST-R66] לקוח שעות', hourly_rate: 500, payment_terms: 'שוטף+30' }
const LC = { id: uid(31), name: '[TEST-R66] לקוח תנאים ארוכים', hourly_rate: null, payment_terms: 'שוטף+90' }
const T = (id, o) => ({
  id, client_id: o.client ?? null, client_name: o.clientName ?? '[TEST-R66] לקוח', position_name: o.pos, candidate_name: o.cand ?? null,
  service_type: o.svc ?? 'גיוס', service_type_id: o.svcId ?? GIYUS, salary: 0, commission_percent: null, net_invoice_amount: o.net, commission_amount: o.net,
  service_lead: '[TEST-R66]', entry_date: '2026-12-01', billing_month: 12, billing_year: 2026, close_date: o.close ?? '2026-12-01', closing_month: 12, closing_year: 2026,
  payment_date: null, payment_status: 'ממתין', is_billable: true, invoice_number: null, notes: '[TEST-R66]', created_at: '2026-12-12T00:00:00Z',
  kind: o.kind ?? 'service', work_start_date: o.start ?? null, period_start: o.ps ?? null, period_end: o.pe ?? null, warranty_end_date: null,
  needs_approval: false, approved_at: '2026-12-01T00:00:00Z', approved_by: null, placement_status: 'active', placement_status_date: null,
  placement_original_net: null, custom_fields: {}, supplier_id: null, supplier_percent: null,
})
const E = (id, tid, o) => ({
  id, transaction_id: tid, event_index: 1, amount: o.amount, supplier_amount: 0, description: o.desc, status: o.status,
  billing_date: o.billing, invoice_number: o.inv ?? null, invoice_date: o.inv ? o.billing : null, due_date: o.due ?? null, payment_date: null,
  receipt_number: null, advance_applied: o.adv ?? 0, cancelled_reason: null, invoice_sent: !!o.inv, invoice_send_date: o.inv ? o.billing : null,
  created_at: '2026-12-12T00:00:00Z', updated_at: '2026-12-12T00:00:00Z',
})
const HOURS = [{ client_id: HC.id, client_name: HC.name, hours: 10, month: 12, year: 2026, billed_transaction_id: null }]
const A = {
  clients: [HC, LC], hours_log: HOURS,
  transactions: [
    T(uid(40), { pos: '[TEST-R66] משרה פתוחה', net: 30000 }), // unfilled: no candidate, no start date
    T(uid(41), { pos: '[TEST-R66] חיוב גדול', net: 300000, cand: '[TEST-R66] מועמדת', client: LC.id, clientName: LC.name }),
  ],
  billing_events: [
    E(uid(50), uid(40), { amount: 5000, status: 'billed', inv: 'T66-A', billing: '2026-12-01', due: '2026-12-30', adv: 5000, desc: '[TEST-R66] מקדמה' }),
    E(uid(51), uid(41), { amount: 300000, status: 'to_bill', billing: '2027-02-10', desc: '[TEST-R66] חיוב מתוכנן' }),
  ],
}
const B = {
  clients: [HC], hours_log: HOURS,
  transactions: [T(uid(42), { pos: null, net: 5000, client: HC.id, clientName: HC.name, svc: 'שירות משאבי אנוש', svcId: HRS, kind: 'time_period', ps: '2026-12-01', pe: '2026-12-31', close: '2026-12-31', cand: null, start: null })],
  billing_events: [E(uid(52), uid(42), { amount: 5000, status: 'billed', inv: 'T66-H', billing: '2027-01-01', due: '2027-01-05', desc: '[TEST-R66] שעות דצמבר' })],
}
const withInj = (inj) => expected({ events: [...ev, ...inj.billing_events], deals: [...tx, ...inj.transactions], clients: [...cl, ...inj.clients], row7: [...hr, ...inj.hours_log], hours: [...ph, ...inj.hours_log] })
const SA = withInj(A), SB = withInj(B)

const drillInfo = (p) => p.ev(`(()=>{const d=document.querySelector('[data-testid=drilldown-dialog]');if(!d)return null;return JSON.stringify({title:d.querySelector('[data-testid=drill-title]')?.innerText,sub:d.querySelector('[data-testid=drill-subtitle]')?.innerText,note:d.querySelector('[data-testid=drill-top-note]')?.innerText??null,rows:d.querySelectorAll('[data-testid=drill-row]').length,text:d.innerText,dir:d.closest('[dir]')?.getAttribute('dir')})})()`).then((x) => (x ? JSON.parse(x) : null))
const openDrill = async (p, tid) => { await p.clickTid(tid); await p.wait(`!!document.querySelector('[data-testid=drilldown-dialog]')`, 6000); await sleep(500); const i = await drillInfo(p); await p.escape(); await sleep(300); return i }
const ds = async (p, tid) => JSON.parse(await p.ev(`JSON.stringify(Object.assign({}, document.querySelector('[data-testid="${tid}"]')?.dataset ?? {}))`))

/** the three month cards vs the expected */
async function monthCards(p, W, X, label) {
  check(`${W} ${label} forecast row rendered`, await p.wait(`!!document.querySelector('[data-testid=m-m1-target]')`, 15000))
  await sleep(500)
  const out = []
  for (let k = 1; k <= 3; k++) {
    const mm = X.months[k - 1], t = await ds(p, `m-m${k}-target`), txt = await p.tidText(`m-m${k}`), gap = await p.tidText(`m-m${k}-gap`)
    check(`${W} ${label} ${mm.label}: amount ${money(mm.total)} + "חויב … · צפוי לחיוב …" unchanged`, has(txt, money(mm.total)) && has(txt, `חויב ${money(mm.billed)} · צפוי לחיוב ${money(mm.planned)}`), norm(txt))
    check(`${W} ${label} ${mm.label}: target ${money(mm.v.target)} / expected ${money(mm.v.expected)} = plan`, Number(t.target) === mm.v.target && Number(t.expected) === mm.v.expected, JSON.stringify(t))
    check(`${W} ${label} ${mm.label}: "יעד ${money(mm.v.target)}"`, has(txt, `יעד ${money(mm.v.target)}`))
    const want = mm.v.above ? `מעל היעד ב-${money(-mm.v.gap)}` : `${mm.v.pct}% מהיעד · חסר ${money(mm.v.gap)}`
    check(`${W} ${label} ${mm.label}: "${want}"`, has(gap, want), norm(gap))
    const bar = await p.ev(`(()=>{const b=document.querySelector('[data-testid=m-m${k}-bar]');const f=b?.firstElementChild;return JSON.stringify({w:f?.style.width,cls:f?.className,h:b?.getBoundingClientRect().height})})()`).then(JSON.parse)
    check(`${W} ${label} ${mm.label}: bar ${Math.round(mm.v.fill * 100)}% (${mm.v.above ? 'green, capped 100%' : 'amber'})`, bar.w === `${Math.round(mm.v.fill * 100)}%` && bar.cls.includes(mm.v.above ? 'emerald' : 'amber') && bar.h > 0 && bar.h <= 8, JSON.stringify(bar))
    check(`${W} ${label} ${mm.label}: gap line colour (${mm.v.above ? 'green' : 'amber'})`, await p.ev(`document.querySelector('[data-testid=m-m${k}-gap]').className.includes('${mm.v.above ? 'emerald' : 'amber'}')`))
    out.push(t)
  }
  return out
}

async function realDesktop(width) {
  const p = await launch('admin', width)
  const W = `[${width}]`
  await p.nav('/', 3000); await p.closePopups()
  await monthCards(p, W, R, 'real')
  const jan = await openDrill(p, 'm-m1')
  const v1 = R.months[0].v
  check(`${W} January drill: target + gap at the top`, has(jan?.note, `יעד החודש לפי התוכנית ${money(v1.target)}`) && has(jan.note, `חסר ${money(v1.gap)}`), jan?.note)
  check(`${W} January drill: the December hours line "שעות דצמבר — שיבומי אסטרטגיה בעמ · ייגבה בתחילת ינואר"`, has(jan?.text, 'שעות דצמבר — שיבומי אסטרטגיה בעמ · ייגבה בתחילת ינואר'))
  check(`${W} January drill: subtitle kept ("חויב … · צפוי לחיוב …") + RTL`, has(jan?.sub, `חויב ${money(R.months[0].billed)} · צפוי לחיוב ${money(R.months[0].planned)}`) && jan.dir === 'rtl')
  check(`${W} January card includes the hours ₪8,764 (before VAT, like the row)`, R.months[0].hours === 876400)
  const rem = await p.tidText('m-r4rem')
  check(`${W} G: "יתרות שטרם נוצר להן חיוב" = ₪0 · 0 עסקאות`, has(rem, money(0)) && has(rem, '0 עסקאות') && R.pic.row4.remainder.length === 0, norm(rem))
  const r4 = await openDrill(p, 'm-r4rem')
  check(`${W} G: remainder drill empty`, r4?.rows === 0)
  const fallen = await openDrill(p, 'm-fallen')
  check(`${W} G2: "לא הושלמו השנה" lists אלדר · עוזרת אישית לרוני (נויה מלכה)`, has(fallen?.text, 'נויה מלכה'))
  check(`${W} kept: rows 7 (hours row unchanged: ${money(R.pic.row7.total)})`, (await p.count('[data-testid=row-in],[data-testid=row-due],[data-testid=row-tobill],[data-testid=row-forecast],[data-testid=row-deals],[data-testid=row-bonus],[data-testid=row-hours]')) === 7 && has(await p.tidText('m-hours'), money(R.pic.row7.total)))
  check(`${W} kept: יעד החודש card`, !!(await p.tidText('month-target')))
  check(`${W} no horizontal page scroll (dashboard)`, await p.hscroll())
  await p.ev(`document.querySelector('[data-testid=row-forecast]').scrollIntoView({block:'center'})`); await sleep(300); await p.shot(`efg-forecast-${width}`)
  // /cashflow sees the hours
  await p.nav('/cashflow', 3000)
  check(`${W} /cashflow Block 3 rendered`, await p.wait(`!!document.querySelector('[data-testid=cf-plan-inflow-1]')`, 15000))
  await sleep(600)
  check(`${W} /cashflow January inflow = engine incl. the hours (${money(R.base.months[1].inflow)})`, Number((await ds(p, 'cf-plan-inflow-1')).agorot) === R.base.months[1].inflow)
  const cj = await openDrill(p, 'cf-plan-inflow-1')
  check(`${W} /cashflow January inflow drill lists "שעות דצמבר — שיבומי … · ייגבה בתחילת ינואר" ₪10,341.52`, has(cj?.text, 'שעות דצמבר — שיבומי אסטרטגיה בעמ · ייגבה בתחילת ינואר') && has(cj.text, C.fmtAg(1034152)))
  check(`${W} no horizontal page scroll (/cashflow)`, await p.hscroll())
  // דוחות חיוב: no virtual "טרם חויב" rows left
  await p.nav('/billing-reports', 5000); await p.closePopups()
  await p.wait(`document.querySelectorAll('tbody tr').length > 0`, 15000)
  check(`${W} דוחות חיוב: 0 "יתרה שטרם נוצר לה חיוב" rows`, (await p.count('[data-testid=remainder-row]')) === 0)
  const g = await p.guard()
  check(`${W} guard: no write, no edge call`, g.blocked.length === 0 && g.writes.length === 0, JSON.stringify(g))
  p.close()
}

async function synthetic() {
  const p = await launch('admin', 1440)
  const W = '[1440]'
  // A — unbilled hours, an unfilled position with an advance, February above target
  await p.ev(`localStorage.setItem('r66_inject', ${JSON.stringify(JSON.stringify(A))})`)
  await p.nav('/', 3000); await p.closePopups()
  await monthCards(p, W, SA, 'TEST-R66 A')
  check(`${W} TEST-R66 A: one month ABOVE and one BELOW its target`, SA.months.some((mm) => mm.v.above) && SA.months.some((mm) => !mm.v.above), JSON.stringify(SA.months.map((mm) => mm.v.above)))
  check(`${W} TEST-R66 A: January +₪5,000 before VAT (10 h × ₪500) in "צפוי לחיוב"`, SA.months[0].planned - R.months[0].planned === 500000 && SA.months[0].hours - R.months[0].hours === 500000)
  const ja = await openDrill(p, 'm-m1')
  check(`${W} TEST-R66 A: January drill "שעות דצמבר — [TEST-R66] לקוח שעות · ייגבה בתחילת ינואר"`, has(ja?.text, 'שעות דצמבר — [TEST-R66] לקוח שעות · ייגבה בתחילת ינואר'))
  const fb = await openDrill(p, 'm-m2')
  check(`${W} TEST-R66 A: February drill top note "מעל היעד ב-…"`, has(fb?.note, `מעל היעד ב-${money(-SA.months[1].v.gap)}`), fb?.note)
  const remA = await p.tidText('m-r4rem')
  check(`${W} TEST-R66 A: the unfilled position (remainder ₪25,000) is NOT in "יתרות שטרם נוצר להן חיוב"`, has(remA, money(0)) && !SA.pic.row4.remainder.some((i) => i.dealId === uid(40)))
  const ra = await openDrill(p, 'm-r4rem')
  check(`${W} TEST-R66 A: remainder drill has no [TEST-R66] row`, ra?.rows === 0 && !has(ra.text, '[TEST-R66]'))
  check(`${W} TEST-R66 A: its advance stays a receivable (בפירעון includes ₪5,900)`, SA.pic.row2.items.some((i) => i.id === uid(50)))
  await p.nav('/cashflow', 3000); await p.wait(`!!document.querySelector('[data-testid=cf-now-pipeline]')`, 15000); await sleep(700)
  check(`${W} TEST-R66 A: the remainder is in "בתהליך גיוס" (+₪29,500)`, Number((await ds(p, 'cf-now-pipeline')).agorot) - R.base.pipeline.reduce((s, l) => s + l.amount, 0) === C.grossOf(2500000, vat))
  check(`${W} TEST-R66 A: /cashflow January inflow +₪5,900 (the hours, incl. VAT)`, Number((await ds(p, 'cf-plan-inflow-1')).agorot) === SA.base.months[1].inflow
    && SA.base.months[1].planned.filter((l) => l.id.startsWith('hours:')).length === 2)
  await p.nav('/billing-reports', 5000); await p.closePopups(); await p.wait(`document.querySelectorAll('tbody tr').length > 0`, 15000)
  check(`${W} TEST-R66 A: דוחות חיוב — no "טרם חויב" row for the unfilled position`, (await p.count('[data-testid=remainder-row]')) === 0)
  // B — the same hours, billed → counted once
  await p.ev(`localStorage.setItem('r66_inject', ${JSON.stringify(JSON.stringify(B))})`)
  await p.nav('/', 3000); await p.closePopups()
  await monthCards(p, W, SB, 'TEST-R66 B')
  check(`${W} TEST-R66 B: billed → January billed +₪5,000, hours source unchanged (no double count)`, SB.months[0].billed - R.months[0].billed === 500000 && SB.months[0].hours === R.months[0].hours && SB.months[0].total - R.months[0].total === 500000)
  const jb = await openDrill(p, 'm-m1')
  check(`${W} TEST-R66 B: January drill has the event, not an hours line for the test client`, has(jb?.text, '[TEST-R66] שעות דצמבר') && !has(jb.text, 'שעות דצמבר — [TEST-R66] לקוח שעות'))
  await p.nav('/cashflow', 3000); await p.wait(`!!document.querySelector('[data-testid=cf-plan-inflow-1]')`, 15000); await sleep(700)
  check(`${W} TEST-R66 B: /cashflow January = once (+₪5,900 as the invoice)`, Number((await ds(p, 'cf-plan-inflow-1')).agorot) === SB.base.months[1].inflow
    && SB.base.months[1].inflow - R.base.months[1].inflow === C.grossOf(500000, vat) && SB.base.months[1].planned.filter((l) => l.id.startsWith('hours:')).length === 1)
  await p.ev(`localStorage.removeItem('r66_inject')`)
  // states of the changed cards
  await p.ev(`localStorage.setItem('r66_delay','5000')`); await p.send('Page.navigate', { url: 'https://app.banani-hr.com/' })
  check('[state] plan loading → month cards show "טוען יעד…" (amount already shown)', await p.wait(`!!document.querySelector('[data-testid=m-m1-target-loading]') && !!document.querySelector('[data-testid=m-m1]')`, 5000))
  await sleep(6000); await p.ev(`localStorage.removeItem('r66_delay')`)
  await p.ev(`localStorage.setItem('r66_fail','cashflow_settings')`); await p.nav('/', 6000); await p.closePopups()
  check('[state] plan error → "היעד לא זמין" on each card, amounts still shown', (await p.wait(`document.querySelectorAll('[data-testid^=m-m][data-testid$=-target-error]').length === 3`, 15000)) && has(await p.tidText('m-m1'), money(R.months[0].total)))
  await p.ev(`localStorage.removeItem('r66_fail')`)
  await p.ev(`localStorage.setItem('r66_empty','billing_events')`); await p.nav('/', 6000); await p.closePopups()
  await p.wait(`!!document.querySelector('[data-testid=m-m1-target]')`, 15000)
  const e1 = await ds(p, 'm-m1-target')
  check('[state] empty events → cards = hours only, still with target + gap', Number(e1.expected) === C.grossOf(R.months[0].hours, vat) && Number(e1.target) > 0 && !!(await p.tidText('m-m2-gap')))
  await p.ev(`localStorage.removeItem('r66_empty')`)
  const g = await p.guard()
  check('[1440] synthetic guard: no write, no edge call (read RPC list_profiles_for_attendance blocked = nothing sent)', g.blocked.filter((b) => !b.url.endsWith('/rpc/list_profiles_for_attendance')).length === 0 && g.writes.length === 0, JSON.stringify(g))
  p.close()
}

async function mobile() {
  const p = await launch('admin', 375, { mobile: true, height: 812 })
  await p.nav('/m/dashboard', 3000)
  await monthCards(p, '[375]', R, '/m')
  const jan = await openDrill(p, 'm-m1')
  check('[375] January drill: target note + the hours line', has(jan?.note, `יעד החודש לפי התוכנית ${money(R.months[0].v.target)}`) && has(jan.text, 'שעות דצמבר — שיבומי'))
  check('[375] no horizontal page scroll', await p.hscroll())
  await p.ev(`document.querySelector('[data-testid=row-forecast]').scrollIntoView({block:'center'})`); await sleep(300); await p.shot('efg-m-375')
  const g = await p.guard()
  check('[375] guard: nothing written', g.blocked.length === 0 && g.writes.length === 0)
  p.close()
}

await realDesktop(1440)
await realDesktop(1024)
await synthetic()
await mobile()
summary()
