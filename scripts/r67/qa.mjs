// Repair 67 — live UI QA (app.banani-hr.com), [TEST-R67] users, guarded fetch (nothing written, no edge fn).
// Real data at 1440 + 1024 + /m/dashboard 375: the colour map (bar, legend, tooltips, cards), contrast in the DOM,
// "מה נכנס" incl. VAT = "נכנס עד כה", month cards = the engine's month incl. VAT; a synthetic planned charge (r66_inject,
// client-side only) billed in January but paid in March lands in MARCH; states (loading / error / empty); מנהלה + recruiter.
// node scripts/r67/seed.mjs create && node scripts/r67/qa.mjs && node scripts/r67/seed.mjs delete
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
const vat = d.settings.vat_rate_bp
const N = C.clampRecover(d.settings.recover_months)
const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const ILS2 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const money = (ag) => (ag % 100 === 0 ? ILS0 : ILS2).format(ag / 100) // = DrillDownDialog money()
const norm = (s) => String(s ?? '').replace(/[‎‏‪-‮ ]/g, ' ').replace(/\s+/g, ' ').trim()
const has = (txt, sub) => norm(txt).includes(norm(sub))
const RGB = { collected: 'rgb(22, 101, 52)', upcoming: 'rgb(22, 163, 74)', late: 'rgb(234, 88, 12)', missing: 'rgb(244, 63, 94)', track: 'rgb(241, 245, 249)' }
const MEANING = { collected: 'כבר נכנס לבנק', upcoming: 'חויב, ייפרע בהמשך החודש', late: 'חויב, מועד הפירעון עבר', missing: 'טרם חויב — צריך עוד לסגור' }
const LABEL = { collected: 'נכנס עד כה', upcoming: 'בפירעון עד סוף החודש', late: 'באיחור', missing: 'חסר' }

function expected(x) {
  const pic = C.buildPicture({ events: x.events, deals: x.deals, serviceNameById: stMap, clients: x.clients, hours: x.row7, today, pendingHoursRows: x.hours })
  const inp = inputOf({ ...d, events: x.events, deals: x.deals, clients: x.clients, hours: x.hours })
  const plan = C.requiredRevenuePlan({ ...inp, horizon: C.planHorizon(N) }, { recoverByMonth: C.recoverByMonth(today, N) })
  const t = C.currentMonthTarget(inp, plan, N)
  const bar = C.targetBar(t, C.dueIncVat(pic, vat))
  const tg = C.monthTargets(plan)
  const base = C.buildCashflow({ ...inp, horizon: C.planHorizon(N) })
  const cards = C.monthCardsIncVat(pic, vat).map((c, k) => ({
    ...c, v: tg.has(c.key) ? C.monthVsTarget(c.total, tg.get(c.key)) : null,
    engine: [...base.months[k + 1].invoiced, ...base.months[k + 1].planned].reduce((s, l) => s + l.amount, 0),
  }))
  return { pic, bar, iv: C.inIncVat(pic, vat), cards, base }
}
const R = expected({ events: ev, deals: tx, clients: cl, row7: hr, hours: ph })
console.log('bar', R.bar, 'in', [R.iv.P, R.iv.ytd, R.iv.C, R.iv.T, R.iv.pct], 'cards', R.cards.map((c) => [c.key, c.total, c.engine]))
check('[data] real: every month card = the engine\'s inflow of that month (incl. VAT, to the agora)', R.cards.every((c) => c.total === c.engine), JSON.stringify(R.cards.map((c) => [c.total, c.engine])))
check('[data] real: "נגבה החודש" incl. VAT = "נכנס עד כה" to the agora (₪66,861.16)', R.iv.P === R.bar.collected, `${R.iv.P} vs ${R.bar.collected}`)

// Tailwind v4 computes text colours as oklch(…): the reference is a probe element carrying the same class
const tw = (p, cls) => p.ev(`(()=>{const e=document.createElement('span');e.className=${JSON.stringify(cls)};document.body.appendChild(e);const c=getComputedStyle(e).color;e.remove();return c})()`)
// desktop: a table header; mobile (cards, no <th>): the label in the sheet's text
const head = (d, h) => (d?.heads?.length ? d.heads.some((x) => x.split('\n')[0] === h) : h === 'סכום' ? false : has(d?.text, h))
const css = (p, sel, prop) => p.ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});return e?getComputedStyle(e)[${JSON.stringify(prop)}]:null})()`)
const drillInfo = (p) => p.ev(`(()=>{const d=document.querySelector('[data-testid=drilldown-dialog]');if(!d)return null;return JSON.stringify({title:d.querySelector('[data-testid=drill-title]')?.innerText,sub:d.querySelector('[data-testid=drill-subtitle]')?.innerText,note:d.querySelector('[data-testid=drill-top-note]')?.innerText??null,rows:d.querySelectorAll('[data-testid=drill-row]').length,text:d.innerText,dir:d.closest('[dir]')?.getAttribute('dir'),heads:[...d.querySelectorAll('th')].map(t=>t.innerText.trim())})})()`).then((x) => (x ? JSON.parse(x) : null))
const openDrill = async (p, tid) => { await p.clickTid(tid); await p.wait(`!!document.querySelector('[data-testid=drilldown-dialog]')`, 6000); await sleep(500); const i = await drillInfo(p); await p.escape(); await sleep(300); return i }
const ds = async (p, tid) => JSON.parse(await p.ev(`JSON.stringify(Object.assign({}, document.querySelector('[data-testid="${tid}"]')?.dataset ?? {}))`))
const lum = (rgb) => { const c = rgb.match(/\d+/g).slice(0, 3).map(Number).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
const ratio = (a, b) => { const x = lum(a), z = lum(b); return (Math.max(x, z) + 0.05) / (Math.min(x, z) + 0.05) }

/** the whole colour language + numbers of תמונת מצב on one surface */
async function surface(p, W, X, mobile) {
  check(`${W} תמונת מצב rendered`, await p.wait(`!!document.querySelector('[data-testid=month-target]') && !!document.querySelector('[data-testid=m-m1-target]')`, 20000))
  await sleep(600)
  // ── A + B: the bar ──
  const segs = JSON.parse(await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=month-target-bar] > div')].map(e=>{const r=e.getBoundingClientRect();const cs=getComputedStyle(e);return {tid:e.dataset.testid,state:e.dataset.state,bg:cs.backgroundColor,img:cs.backgroundImage,title:e.title,w:r.width,l:r.left,r:r.right}}))`))
  check(`${W} bar: 4 segments in order נכנס · בפירעון · באיחור · חסר`, segs.map((s) => s.state).join() === 'collected,upcoming,late,missing', JSON.stringify(segs.map((s) => s.state)))
  check(`${W} bar: testids kept (month-target-bar-collected|upcoming|late|missing)`, segs.map((s) => s.tid).join() === 'month-target-bar-collected,month-target-bar-upcoming,month-target-bar-late,month-target-bar-missing')
  for (const s of segs) check(`${W} bar ${s.state}: solid ${RGB[s.state]}, no stripes`, s.bg === RGB[s.state] && s.img === 'none', `${s.bg} ${s.img}`)
  const amt = { collected: X.bar.collected, upcoming: X.bar.upcoming, late: X.bar.late, missing: X.bar.missing }
  for (const s of segs) check(`${W} bar ${s.state}: tooltip "${LABEL[s.state]}: ${money(amt[s.state])} — ${MEANING[s.state]}"`, s.title === `${LABEL[s.state]}: ${money(amt[s.state])} — ${MEANING[s.state]}`, s.title)
  const vis = segs.filter((s) => s.w > 0.5)
  check(`${W} bar: RTL — נכנס starts at the right, each next segment to its left`, vis.every((s, i) => i === 0 || s.r <= vis[i - 1].l + 1), JSON.stringify(vis.map((s) => [s.state, Math.round(s.l), Math.round(s.r)])))
  const track = await css(p, '[data-testid=month-target-bar]', 'backgroundColor')
  check(`${W} bar track = light neutral slate-100 (≠ חסר)`, track === RGB.track && track !== RGB.missing, track)
  for (const s of segs) {
    const rt = ratio(s.bg, track), rw = ratio(s.bg, 'rgb(255, 255, 255)'), rc = ratio(s.bg, 'rgb(249, 254, 251)')
    check(`${W} contrast ${s.state}: ≥ 3:1 vs track (${rt.toFixed(2)}), white (${rw.toFixed(2)}), the target card (${rc.toFixed(2)})`, rt >= 3 && rw >= 3 && rc >= 3)
  }
  // legend
  const leg = JSON.parse(await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=month-target-legend] > span')].map(e=>{const sw=e.querySelector('[data-testid^=month-target-swatch-]');const r=sw.getBoundingClientRect();return {tid:e.dataset.testid,text:e.innerText,bg:getComputedStyle(sw).backgroundColor,w:r.width,h:r.height,title:e.title}}))`))
  check(`${W} legend: same order + testids (month-target-collected|upcoming|late|missing)`, leg.map((l) => l.tid).join() === 'month-target-collected,month-target-upcoming,month-target-late,month-target-missing')
  for (const [i, l] of leg.entries()) {
    const s = segs[i].state
    check(`${W} legend ${s}: swatch = the segment colour, ~10×10, "${LABEL[s]} ${money(amt[s])}"`, l.bg === segs[i].bg && Math.abs(l.w - 10) <= 1 && Math.abs(l.h - 10) <= 1 && has(l.text, `${LABEL[s]} ${money(amt[s])}`), JSON.stringify(l))
  }
  check(`${W} יעד החודש: ${money(X.bar.target)} and status in rose (חסר)`, has(await p.tidText('month-target-title'), money(X.bar.target)) && (await css(p, '[data-testid=month-target-status]', 'color')) === (await tw(p, 'text-rose-700')))
  check(`${W} target = נכנס + בפירעון + באיחור + חסר (identity)`, X.bar.target === X.bar.collected + X.bar.upcoming + X.bar.late + X.bar.missing || X.bar.covered)
  // ── C + D: "מה נכנס" ──
  const accent = async (tid) => JSON.parse(await p.ev(`(()=>{const e=document.querySelector('[data-testid=${tid}]');const cs=getComputedStyle(e);return JSON.stringify({w:cs.borderRightWidth,c:cs.borderRightColor,s:e.dataset.state,val:getComputedStyle(document.querySelector('[data-testid=${tid}-value]')).color})})()`))
  const green800 = await tw(p, 'text-green-800')
  for (const tid of ['m-p', 'm-ytd', 'm-t']) {
    const a = await accent(tid)
    check(`${W} ${tid}: green accent 3px on the RIGHT (RTL start) + green value`, a.w === '3px' && a.c === RGB.collected && a.s === 'collected' && a.val === green800, JSON.stringify(a))
  }
  check(`${W} "נגבה החודש" = ${money(X.iv.P)} = "נכנס עד כה" (incl. VAT)`, has(await p.tidText('m-p-value'), money(X.iv.P)) && X.iv.P === X.bar.collected && has(await p.tidText('month-target-collected'), money(X.iv.P)))
  check(`${W} "נגבה מתחילת השנה" = ${money(X.iv.ytd)} (incl. VAT)`, has(await p.tidText('m-ytd-value'), money(X.iv.ytd)))
  check(`${W} "מתוך…" = ${money(X.iv.C)} מתוך ${money(X.iv.T)} · ${X.iv.pct}%`, has(await p.tidText('m-t'), `${money(X.iv.C)} מתוך ${money(X.iv.T)}`) && has(await p.tidText('m-t'), `${X.iv.pct}% נגבו`))
  check(`${W} "מה נכנס (כולל מע״מ)" title note`, has(await p.tidText('row-in-note'), '(כולל מע״מ)'))
  // ── C: "צריך להיכנס החודש" ──
  const sw2 = await css(p, '[data-testid=m-r2-swatch]', 'backgroundColor'), sw3 = await css(p, '[data-testid=m-r3-swatch]', 'backgroundColor')
  check(`${W} due card: בפירעון swatch green-600, באיחור swatch orange-600`, sw2 === RGB.upcoming && sw3 === RGB.late, `${sw2} ${sw3}`)
  const c2 = await css(p, '[data-testid=m-r2-value]', 'color'), c3 = await css(p, '[data-testid=m-r3-value]', 'color'), ct = await css(p, '[data-testid=m-due-value]', 'color')
  check(`${W} due card: בפירעון amount green (${c2}), באיחור amount orange (${c3}) — no longer inverted`, c2 === (await tw(p, 'text-green-700')) && (X.bar.late === 0 || c3 === (await tw(p, 'text-orange-700'))))
  check(`${W} due card: total stays neutral`, ct !== c2 && ct !== c3, ct)
  check(`${W} due card numbers = the bar's (${money(X.bar.upcoming)} / ${money(X.bar.late)})`, has(await p.tidText('m-r2-value'), money(X.bar.upcoming)) && has(await p.tidText('m-r3-value'), money(X.bar.late)))
  // ── C + E: month cards ──
  for (let k = 1; k <= 3; k++) {
    const c = X.cards[k - 1], t = await ds(p, `m-m${k}-target`), txt = await p.tidText(`m-m${k}`)
    check(`${W} ${c.label}: amount ${money(c.total)} incl. VAT = engine ${money(c.engine)}`, has(txt, money(c.total)) && c.total === c.engine, norm(txt))
    check(`${W} ${c.label}: "חויב ${money(c.billed)} · צפוי לחיוב ${money(c.planned)}"`, has(txt, `חויב ${money(c.billed)} · צפוי לחיוב ${money(c.planned)}`))
    check(`${W} ${c.label}: target ${money(c.v.target)} / expected = the card amount (one basis)`, Number(t.target) === c.v.target && Number(t.expected) === c.total, JSON.stringify(t))
    const want = c.v.above ? `מעל היעד ב-${money(-c.v.gap)}` : `${c.v.pct}% מהיעד · חסר ${money(c.v.gap)}`
    check(`${W} ${c.label}: "${want}"`, has(await p.tidText(`m-m${k}-gap`), want))
    const b = JSON.parse(await p.ev(`(()=>{const e=document.querySelector('[data-testid=m-m${k}-bar-expected]'),g=document.querySelector('[data-testid=m-m${k}-bar-missing]');return JSON.stringify({e:e&&getComputedStyle(e).backgroundColor,ew:e?.style.width,g:g&&getComputedStyle(g).backgroundColor,gap:getComputedStyle(document.querySelector('[data-testid=m-m${k}-gap]')).color})})()`))
    check(`${W} ${c.label}: bar expected = green-600 (${b.ew}), gap = rose${c.v.above ? ' (none: above)' : ''}, gap text ${c.v.above ? 'green' : 'rose'}`,
      b.e === RGB.upcoming && b.ew === `${Math.round(c.v.fill * 1000) / 10}%` && (c.v.above ? b.g === null : b.g === RGB.missing) && b.gap === (await tw(p, c.v.above ? 'text-green-700' : 'text-rose-700')), JSON.stringify(b))
  }
  check(`${W} no stripes anywhere in תמונת מצב`, await p.ev(`[...document.querySelectorAll('[data-testid=status-picture] *')].every(e=>!getComputedStyle(e).backgroundImage.includes('repeating'))`))
  // ── NO REGRESSION ──
  const rows = await p.count('[data-testid=row-in],[data-testid=row-due],[data-testid=row-tobill],[data-testid=row-forecast],[data-testid=row-deals],[data-testid=row-bonus],[data-testid=row-hours]')
  const tids = ['month-target', 'month-target-title', 'month-target-status', 'month-target-plan', 'm-p', 'm-ytd', 'm-t', 'due-card', 'm-due', 'm-r2', 'm-r3', 'm-r4', 'm-r4rem', 'm-m1', 'm-m2', 'm-m3', 'm-open', 'm-closed', 'm-fallen', 'm-hours', 'row-due-note']
  const missing = []
  for (const t of tids) if (!(await p.tidText(t))) missing.push(t)
  if (!mobile) for (const t of ['month-target-link', 'late-open-reports']) if (!(await p.tidText(t))) missing.push(t)
  check(`${W} NO REGRESSION: 7 rows + every card/line/link present${mobile ? ' (mobile: no links, as before)' : ' ("שנה בתזרים", "פתח בדוחות חיוב")'}`, rows === 7 && missing.length === 0, `rows ${rows} missing ${missing}`)
  if (mobile) check(`${W} mobile still has no /cashflow + /billing-reports links`, !(await p.tidText('month-target-link')) && !(await p.tidText('late-open-reports')))
  check(`${W} RTL`, (await p.ev(`document.querySelector('[data-testid=status-picture]').closest('[dir]')?.getAttribute('dir') ?? document.documentElement.dir`)) === 'rtl')
  check(`${W} no horizontal page scroll`, await p.hscroll())
  // drills
  const dp = await openDrill(p, 'm-p')
  check(`${W} drill נגבה החודש: one amount column "כולל מע״מ", total ${money(X.iv.P)}`, head(dp, 'כולל מע״מ') && !head(dp, 'סכום') && has(dp.text, money(X.iv.P)) && dp.dir === 'rtl', JSON.stringify(dp?.heads))
  const dt = await openDrill(p, 'm-t')
  check(`${W} drill "מתוך…": incl. VAT, total ${money(X.iv.T)}`, head(dt, 'כולל מע״מ') && has(dt.text, money(X.iv.T)))
  const d1 = await openDrill(p, 'm-m1')
  check(`${W} drill ${X.cards[0].label}: "לפי חודש התשלום הצפוי" + incl. VAT column + total ${money(X.cards[0].total)} + target note`,
    has(d1?.sub, 'לפי חודש התשלום הצפוי') && head(d1, 'כולל מע״מ') && has(d1.text, money(X.cards[0].total)) && has(d1.note, `יעד החודש לפי התוכנית ${money(X.cards[0].v.target)}`), JSON.stringify([d1?.sub, d1?.heads, d1?.note]))
}

async function shots(p, tag) {
  for (const [tid, name] of [['month-target', 'bar-legend'], ['row-in', 'row-in'], ['row-due', 'row-due'], ['row-forecast', 'row-forecast']]) {
    await p.ev(`document.querySelector('[data-testid=${tid}]').scrollIntoView({block:'center'})`); await sleep(300); await p.shot(`r67-${tag}-${name}`)
  }
}

async function desktop(width) {
  const p = await launch('admin', width)
  const W = `[${width}]`
  await p.nav('/', 3000); await p.closePopups()
  await surface(p, W, R, false)
  await shots(p, String(width))
  const g = await p.guard()
  check(`${W} guard: no write, no edge call (the read RPC list_profiles_for_attendance blocked = nothing sent)`, g.blocked.filter((b) => !b.url.endsWith('/rpc/list_profiles_for_attendance')).length === 0 && g.writes.length === 0, JSON.stringify(g))
  p.close()
}

async function mobileView() {
  const p = await launch('admin', 375, { mobile: true, height: 812 })
  await p.nav('/m/dashboard', 3500)
  await surface(p, '[375 /m]', R, true)
  await shots(p, 'm375')
  const g = await p.guard()
  check('[375 /m] guard: nothing written', g.blocked.filter((b) => !b.url.endsWith('/rpc/list_profiles_for_attendance')).length === 0 && g.writes.length === 0, JSON.stringify(g))
  p.close()
}

// ── E2 synthetic: a planned charge billed in January, paid שוטף+30 → March (client-side only) ──
const uid = (n) => `00000000-0000-4000-8000-0000000067${String(n).padStart(2, '0')}`
const LC = { id: uid(30), name: '[TEST-R67] לקוח שוטף+30', hourly_rate: null, payment_terms: 'שוטף+30' }
const DEAL = {
  id: uid(40), client_id: LC.id, client_name: LC.name, position_name: '[TEST-R67] משרה', candidate_name: '[TEST-R67] מועמדת', service_type: 'גיוס', service_type_id: GIYUS,
  salary: 0, commission_percent: null, net_invoice_amount: 20000, commission_amount: 20000, service_lead: '[TEST-R67]', entry_date: '2026-12-01', billing_month: 12, billing_year: 2026,
  close_date: '2026-12-01', closing_month: 12, closing_year: 2026, payment_date: null, payment_status: 'ממתין', is_billable: true, invoice_number: null, notes: '[TEST-R67]',
  created_at: '2026-12-12T00:00:00Z', kind: 'service', work_start_date: '2027-01-01', period_start: null, period_end: null, warranty_end_date: null, needs_approval: false,
  approved_at: '2026-12-01T00:00:00Z', approved_by: null, placement_status: 'active', placement_status_date: null, placement_original_net: null, custom_fields: {}, supplier_id: null, supplier_percent: null,
}
const EV = {
  id: uid(50), transaction_id: uid(40), event_index: 1, amount: 20000, supplier_amount: 0, description: '[TEST-R67] חיוב ינואר', status: 'pending', billing_date: '2027-01-10',
  invoice_number: null, invoice_date: null, due_date: null, payment_date: null, receipt_number: null, advance_applied: 0, cancelled_reason: null, invoice_sent: false, invoice_send_date: null,
  created_at: '2026-12-12T00:00:00Z', updated_at: '2026-12-12T00:00:00Z',
}
const INJ = { clients: [LC], transactions: [DEAL], billing_events: [EV] }
const S = expected({ events: [...ev, EV], deals: [...tx, DEAL], clients: [...cl, LC], row7: hr, hours: ph })
const payMonth = C.plannedPaymentDate('2027-01-10', 'שוטף+30', today).date.slice(0, 7)

async function synthetic() {
  const p = await launch('admin', 1440)
  const W = '[1440 TEST-R67]'
  check(`${W} the engine pays it in ${payMonth} (billed 10/01/2027, שוטף+30)`, payMonth === '2027-03')
  check(`${W} expected: January unchanged, March +${money(C.grossOf(2000000, vat))}`, S.cards[0].total === R.cards[0].total && S.cards[2].total - R.cards[2].total === C.grossOf(2000000, vat))
  await p.nav('/cashflow', 3500); await p.wait(`!!document.querySelector('[data-testid=cf-plan-inflow-3]')`, 15000); await sleep(700)
  const blockBefore = Number((await ds(p, 'cf-plan-inflow-3')).agorot)
  await p.ev(`localStorage.setItem('r66_inject', ${JSON.stringify(JSON.stringify(INJ))})`)
  await p.nav('/', 3500); await p.closePopups()
  await p.wait(`!!document.querySelector('[data-testid=m-m3-target]')`, 20000); await sleep(600)
  check(`${W} January card unchanged (${money(S.cards[0].total)})`, has(await p.tidText('m-m1-value'), money(S.cards[0].total)))
  check(`${W} March card = ${money(S.cards[2].total)} (the charge lands in its PAYMENT month) = engine`, has(await p.tidText('m-m3-value'), money(S.cards[2].total)) && S.cards[2].total === S.cards[2].engine)
  const m3 = await openDrill(p, 'm-m3')
  check(`${W} March drill lists the charge with planned 10/01/2027 + expected payment in March`, has(m3?.text, '[TEST-R67] חיוב ינואר') && has(m3.text, '10/01/2027') && /\d\d\/03\/2027/.test(m3.text))
  const m1 = await openDrill(p, 'm-m1')
  check(`${W} January drill does NOT list it`, !has(m1?.text, '[TEST-R67]'))
  await p.nav('/cashflow', 3500)
  await p.wait(`!!document.querySelector('[data-testid=cf-plan-inflow-3]')`, 15000); await sleep(700)
  check(`${W} /cashflow: the March–May block grows by the same ${money(C.grossOf(2000000, vat))} (same month, one source)`, Number((await ds(p, 'cf-plan-inflow-3')).agorot) - blockBefore === C.grossOf(2000000, vat))
  await p.ev(`localStorage.removeItem('r66_inject')`)
  // states
  await p.ev(`localStorage.setItem('r66_delay','5000')`); await p.send('Page.navigate', { url: 'https://app.banani-hr.com/' })
  { // each loading state is polled on its own: the picture's rows may arrive before the plan does
    const seen = { target: false, picture: false }
    const t0 = Date.now()
    while (Date.now() - t0 < 14000 && !(seen.target && seen.picture)) {
      const r = JSON.parse(await p.ev(`JSON.stringify({t:!!document.querySelector('[data-testid=month-target-loading]'),p:!!document.querySelector('[data-testid=picture-loading]')})`))
      seen.target ||= r.t; seen.picture ||= r.p
      await sleep(100)
    }
    check('[state] loading: "טוען יעד החודש…" and "טוען תמונת מצב…" both shown (no half bar)', seen.target && seen.picture, JSON.stringify(seen))
  }
  await sleep(8000); await p.ev(`localStorage.removeItem('r66_delay')`)
  await p.ev(`localStorage.setItem('r66_fail','billing_events')`); await p.nav('/', 6000); await p.closePopups()
  check('[state] error: "לא ניתן לטעון את תמונת המצב" + "נסה שוב" and no half bar', (await p.wait(`!!document.querySelector('[data-testid=picture-error]')`, 15000)) && !!(await p.tidText('month-target-error')) && !(await p.tidText('month-target-bar')))
  await p.ev(`localStorage.removeItem('r66_fail')`)
  await p.ev(`localStorage.setItem('r66_empty','billing_events')`); await p.nav('/', 6000); await p.closePopups()
  await p.wait(`!!document.querySelector('[data-testid=m-p]')`, 15000); await sleep(500)
  check('[state] empty events: "נגבה החודש" ₪0, "מתוך…" "—", the colours still the map', has(await p.tidText('m-p-value'), money(0)) && norm(await p.tidText('m-t-value')) === '—' && (await css(p, '[data-testid=m-p]', 'borderRightColor')) === RGB.collected)
  await p.ev(`document.querySelector('[data-testid=month-target]').scrollIntoView({block:'center'})`); await sleep(300); await p.shot('r67-state-empty')
  await p.ev(`localStorage.removeItem('r66_empty')`)
  const g = await p.guard()
  check('[1440] synthetic guard: no write, no edge call', g.blocked.filter((b) => !b.url.endsWith('/rpc/list_profiles_for_attendance')).length === 0 && g.writes.length === 0, JSON.stringify(g))
  p.close()
}

async function roles() {
  for (const role of ['administration', 'recruiter']) {
    const p = await launch(role, 1440)
    await p.nav('/', 4000); await p.closePopups()
    check(`[role ${role}] sees none of it (no תמונת מצב, no target, no due card)`, !(await p.tidText('status-picture')) && !(await p.tidText('month-target')) && !(await p.tidText('due-card')))
    p.close()
  }
}

await desktop(1440)
await desktop(1024)
await mobileView()
await synthetic()
await roles()
summary()
