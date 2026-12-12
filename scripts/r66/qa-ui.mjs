// Repair 66 QA — live UI (app.banani-hr.com), [TEST-R66] users, guarded fetch (no write outside cashflow_*, no edge fn).
// node scripts/r66/qa-ui.mjs → real data: desktop 1440 + 1024 (dashboard + /cashflow), mobile 375 (/m/dashboard);
// synthetic advance cases injected CLIENT-SIDE (r66_inject — nothing written); states; role gates.
import { launch, sleep } from './cdp.mjs'
import { check, summary, svc } from './lib.mjs'
import { C, loadReal, inputOf } from './engine.mjs'

const d = await loadReal()
const today = d.today
const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
const [ev, tx, st, cl, hr] = await Promise.all([svc.from('billing_events').select('*'), svc.from('transactions').select('*'), svc.from('service_types').select('id, name'),
  svc.from('clients').select('id, name, hourly_rate'), svc.from('hours_log').select('client_id, client_name, hours').eq('month', m).eq('year', y).is('billed_transaction_id', null)])
const stMap = new Map(st.data.map((s) => [s.id, s.name]))
const GIYUS = st.data.find((s) => s.name === 'גיוס').id
const vat = d.settings.vat_rate_bp
const N = C.clampRecover(d.settings.recover_months)
const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const money = (ag) => ILS0.format(Math.round(ag / 100))
const exact = (ag) => C.fmtAg(ag)
const norm = (s) => String(s ?? '').replace(/[‎‏‪-‮ ]/g, ' ').replace(/\s+/g, ' ').trim()
const has = (txt, sub) => norm(txt).includes(norm(sub))
const sum = (ls) => ls.reduce((s, l) => s + l.amount, 0)

/** expected numbers for a set of events / deals (the same pure functions the pages run) */
function expected(events, deals) {
  const pic = C.buildPicture({ events, deals, serviceNameById: stMap, clients: cl.data, hours: hr.data, today })
  const due = C.dueIncVat(pic, vat)
  const inp = inputOf({ ...d, events, deals })
  const plan = C.requiredRevenuePlan({ ...inp, horizon: C.planHorizon(N) }, { recoverByMonth: C.recoverByMonth(today, N) })
  const bar = C.targetBar(C.currentMonthTarget(inp, plan, N), due)
  const base = C.buildCashflow({ ...inp, horizon: C.planHorizon(N) })
  return { pic, due, bar, base }
}
const R = expected(ev.data, tx.data)
const credit = C.creditLine(d.settings.credit_limit_agorot, R.base.months[0].opening)
const loan = d.expenses.find((e) => e.tag === 'loan')
console.log('expected (real)', { balanceToday: exact(R.base.months[0].opening), credit, target: exact(R.bar.target), upcoming: exact(R.due.upcoming), late: exact(R.due.late), missing: exact(R.bar.missing), pipe: money(sum(R.base.pipeline)) })

// ── synthetic [TEST-R66] cases (client-side only) ──
const T = (id, o) => ({
  id, client_id: null, client_name: '[TEST-R66] לקוח', position_name: o.pos, candidate_name: null, service_type: 'גיוס', service_type_id: GIYUS,
  salary: 0, commission_percent: null, net_invoice_amount: o.net, commission_amount: o.net, service_lead: '[TEST-R66]', entry_date: '2026-12-01',
  billing_month: 12, billing_year: 2026, close_date: '2026-12-01', closing_month: 12, closing_year: 2026, payment_date: null, payment_status: 'ממתין',
  is_billable: true, invoice_number: null, notes: '[TEST-R66]', created_at: '2026-12-12T00:00:00Z', kind: 'service', work_start_date: null,
  warranty_end_date: null, needs_approval: false, approved_at: '2026-12-01T00:00:00Z', approved_by: null, placement_status: 'active',
  placement_status_date: null, placement_original_net: null, custom_fields: {}, supplier_id: null, supplier_percent: null,
})
const E = (id, tid, o) => ({
  id, transaction_id: tid, event_index: 1, amount: o.amount, supplier_amount: 0, description: '[TEST-R66] מקדמה', status: o.status,
  billing_date: o.billing, invoice_number: o.inv ?? null, invoice_date: o.inv ? o.billing : null, due_date: o.due ?? null, payment_date: null,
  receipt_number: null, advance_applied: 0, cancelled_reason: null, invoice_sent: !!o.inv, invoice_send_date: o.inv ? o.billing : null,
  created_at: '2026-12-12T00:00:00Z', updated_at: '2026-12-12T00:00:00Z',
})
const uid = (n) => `00000000-0000-4000-8000-0000000066${String(n).padStart(2, '0')}`
const synthTx = [T(uid(1), { pos: '[TEST-R66] future', net: 10000 }), T(uid(2), { pos: '[TEST-R66] overdue', net: 20000 }), T(uid(3), { pos: '[TEST-R66] planned', net: 8000 })]
const synthEv = [
  E(uid(11), uid(1), { amount: 3000, status: 'billed', inv: 'T66-1', billing: '2026-12-01', due: '2026-12-28' }),
  E(uid(12), uid(2), { amount: 4000, status: 'billed', inv: 'T66-2', billing: '2026-11-01', due: '2026-12-01' }),
  E(uid(13), uid(3), { amount: 2000, status: 'to_bill', billing: '2026-12-20' }),
]
const S = expected([...ev.data, ...synthEv], [...tx.data, ...synthTx])

const drillInfo = (p) => p.ev(`(()=>{const d=document.querySelector('[data-testid=drilldown-dialog]');if(!d)return null;return JSON.stringify({title:d.querySelector('[data-testid=drill-title]')?.innerText,rows:d.querySelectorAll('[data-testid=drill-row]').length,totals:d.querySelector('[data-testid=drill-totals]')?.innerText??null,text:d.innerText,dir:d.getAttribute('dir')||d.closest('[dir]')?.getAttribute('dir')})})()`).then((x) => (x ? JSON.parse(x) : null))
const openDrill = async (p, tid) => { await p.clickTid(tid); await p.wait(`!!document.querySelector('[data-testid=drilldown-dialog]')`, 6000); await sleep(500); const i = await drillInfo(p); await p.escape(); await sleep(300); return i }
const ds = async (p, tid) => JSON.parse(await p.ev(`JSON.stringify(Object.assign({}, document.querySelector('[data-testid=${tid}]')?.dataset ?? {}))`))

async function dashboard(p, W, X, label) {
  await p.nav('/', 3000); await p.closePopups()
  check(`${W} ${label} dashboard: target + due card rendered`, await p.wait(`!!document.querySelector('[data-testid=month-target]') && !!document.querySelector('[data-testid=due-card]')`, 15000))
  await sleep(800)
  const mt = await ds(p, 'month-target'), dc = await ds(p, 'due-card')
  check(`${W} ${label} target bar = due card (בפירעון/באיחור)`, mt.upcoming === dc.upcoming && mt.late === dc.late)
  check(`${W} ${label} numbers = expected: target ${exact(X.bar.target)} · בפירעון ${exact(X.due.upcoming)} · באיחור ${exact(X.due.late)} · חסר ${exact(X.bar.missing)}`,
    [mt.target, mt.collected, mt.upcoming, mt.late, mt.gap].map(Number).join() === [X.bar.target, X.bar.collected, X.due.upcoming, X.due.late, X.bar.gap].join(), JSON.stringify(mt))
  check(`${W} ${label} identity: target = נכנס + בפירעון + באיחור + חסר (agorot)`, X.bar.target === X.bar.collected + X.due.upcoming + X.due.late + X.bar.missing || X.bar.covered)
  const r3 = await openDrill(p, 'm-r3')
  check(`${W} ${label} באיחור drill lists contguard's advance (₪5,900), total ${exact(X.due.late)}`, r3?.text.includes('contguard') && has(r3.totals, exact(X.due.late)), norm(r3?.totals))
  check(`${W} ${label} row 6 "פתוחות" = ${X.pic.row6.open.length}`, (await p.tidText('m-open-value')) === String(X.pic.row6.open.length))
  return { r3 }
}

async function desktop(width) {
  const p = await launch('admin', width)
  const W = `[${width}]`
  await dashboard(p, W, R, 'real')
  check(`${W} kept: every dashboard row`, (await p.count('[data-testid=row-in],[data-testid=row-due],[data-testid=row-tobill],[data-testid=row-forecast],[data-testid=row-deals],[data-testid=row-bonus],[data-testid=row-hours]')) === 7)
  check(`${W} RTL (dashboard)`, (await p.ev(`document.querySelector('[data-testid=status-picture]').closest('[dir]')?.getAttribute('dir') ?? document.documentElement.dir`)) === 'rtl')
  check(`${W} no horizontal page scroll (dashboard)`, await p.hscroll())
  await p.shot(`dash-${width}`)

  // ── /cashflow, real data ──
  await p.nav('/cashflow', 3000)
  check(`${W} /cashflow Block 1 rendered`, await p.wait(`!!document.querySelector('[data-testid=cf-block-now]')`, 15000))
  await sleep(700)
  const bal = await ds(p, 'cf-now-balance')
  check(`${W} balance today = ${exact(R.base.months[0].opening)} (statement −₪87,269.62 + carried)`, Number(bal.agorot) === R.base.months[0].opening, bal.agorot)
  check(`${W} balance sub: "לפי היתרה שהוזנה ב-10/12/2026"`, has(await p.tidText('cf-now-balance'), 'לפי היתרה שהוזנה ב-10/12/2026'))
  const cr = await ds(p, 'cf-now-credit'), crTxt = await p.tidText('cf-now-credit')
  check(`${W} credit line: "מסגרת: ${money(credit.limit)} · נותרו ${money(credit.remaining)}"`, has(crTxt, `מסגרת: ${money(credit.limit)} · נותרו ${money(credit.remaining)}`), norm(crTxt))
  check(`${W} credit line data = limit + balance, low (red)`, Number(cr.limit) === 9000000 && Number(cr.remaining) === credit.remaining && cr.low === '1'
    && (await p.ev(`document.querySelector('[data-testid=cf-now-credit]').classList.contains('text-red-600')`)))
  check(`${W} credit line sits inside the balance card, above "עדכן"`, await p.ev(`(()=>{const c=document.querySelector('[data-testid=cf-now-balance]');const a=c.querySelector('[data-testid=cf-now-credit]'),b=c.querySelector('[data-testid=cf-balance-btn]');return !!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING)})()`))
  check(`${W} Block 1: still 4 numbers + pipeline line ${money(sum(R.base.pipeline))} · ${R.base.pipeline.length}`, (await p.count('[data-testid=cf-now-balance],[data-testid=cf-now-in],[data-testid=cf-now-out],[data-testid=cf-now-end]')) === 4
    && has(await p.tidText('cf-now-pipeline'), `${money(sum(R.base.pipeline))} · ${R.base.pipeline.length} משרות`))
  const pi = await openDrill(p, 'cf-now-pipeline')
  check(`${W} pipeline drill: remainders only (contguard ₪57,820, QA ₪11,564)`, pi?.rows === 2 && has(pi.text, exact(5782000)) && has(pi.text, exact(1156400)), norm(pi?.totals))
  const jan = await openDrill(p, 'cf-plan-outflow-1')
  check(`${W} Block 3 January "יוצא" drill lists the loan ₪10,000 on 18/01/2027`, jan?.text.includes(loan.name) && jan.text.includes('18/01/2027') && has(jan.text, exact(1000000)), jan?.title)
  check(`${W} Block 3 January outflow = engine`, Number((await ds(p, 'cf-plan-outflow-1')).agorot) === R.base.months[1].outflow)
  await p.clickTid('cf-advanced-toggle'); await sleep(900)
  await p.clickTid('cf-cat-toggle-business_fixed'); await sleep(500)
  check(`${W} advanced table: loan item row under עסקי קבוע, ₪10,000 in Jan/Feb/Mar`, (await p.ev(`(()=>{const r=document.querySelector('[data-testid="cf-item-row-${loan.id}"]');return r?r.innerText:null})()`))?.split('10,000').length - 1 === 3)
  await p.clickTid('cf-insights-toggle'); await sleep(600)
  const col = await p.tidText('cf-insight-collections')
  check(`${W} "כסף שכבר מגיע לך": באיחור 1 חשבונות ${money(sum(R.base.overdueAll))}, no pipeline`, has(col, 'באיחור: 1 חשבונות') && !col.includes('בתהליך גיוס'), norm(col).slice(0, 200))
  check(`${W} kept: Blocks 1–3 + advanced`, (await p.count('[data-testid=cf-block-now],[data-testid=cf-block-plan],[data-testid=cf-block-months],[data-testid=cf-advanced]')) === 4)
  check(`${W} RTL (/cashflow)`, (await p.ev(`document.querySelector('[data-testid=cf-block-now]').closest('[dir]')?.getAttribute('dir') ?? document.documentElement.dir`)) === 'rtl')
  check(`${W} no horizontal page scroll (/cashflow)`, await p.hscroll())
  await p.ev('window.scrollTo(0,0)'); await p.shot(`cashflow-${width}`)

  // ── synthetic [TEST-R66] advance cases (injected client-side) ──
  await p.ev(`localStorage.setItem('r66_inject', ${JSON.stringify(JSON.stringify({ transactions: synthTx, billing_events: synthEv }))})`)
  const sx = await dashboard(p, W, S, 'TEST-R66')
  check(`${W} TEST-R66 future advance → בפירעון +${exact(C.grossOf(300000, vat))}`, S.due.upcoming - R.due.upcoming === C.grossOf(300000, vat))
  check(`${W} TEST-R66 overdue advance → באיחור +${exact(C.grossOf(400000, vat))}, listed in the drill`, S.due.late - R.due.late === C.grossOf(400000, vat) && sx.r3?.text.includes('[TEST-R66]'))
  await p.nav('/cashflow', 3000); await p.wait(`!!document.querySelector('[data-testid=cf-now-pipeline]')`, 15000); await sleep(700)
  const sp = await ds(p, 'cf-now-pipeline')
  const addPipe = C.grossOf(700000, vat) + C.grossOf(1600000, vat) + C.grossOf(600000, vat)
  check(`${W} TEST-R66 בתהליך גיוס grows by the REMAINDERS only (7,000 + 16,000 + 6,000 + VAT = ${exact(addPipe)})`, Number(sp.agorot) - sum(R.base.pipeline) === addPipe, sp.agorot)
  check(`${W} TEST-R66 "ייכנס עוד החודש" grows by the future + overdue + planned advances`, Number((await ds(p, 'cf-now-in')).agorot) === S.base.months[0].inflow
    && S.base.months[0].inflow - R.base.months[0].inflow === C.grossOf(300000, vat) + C.grossOf(400000, vat) + (S.base.months[0].planned.some((l) => l.id.endsWith(uid(13))) ? C.grossOf(200000, vat) : 0))
  const spi = await openDrill(p, 'cf-now-pipeline')
  check(`${W} TEST-R66 pipeline drill: 3 test positions, no advance amounts`, (spi?.text.match(/\[TEST-R66\]/g) ?? []).length >= 3 && !has(spi.text, exact(C.grossOf(300000, vat))) && !has(spi.text, exact(C.grossOf(400000, vat))))
  await p.ev(`localStorage.removeItem('r66_inject')`)
  const g = await p.guard()
  check(`${W} guard: no write, no edge-function call`, g.blocked.length === 0 && g.writes.length === 0, JSON.stringify(g))
  p.close()
}

async function mobile() {
  const p = await launch('admin', 375, { mobile: true, height: 812 })
  await p.nav('/m/dashboard', 3000)
  check('[375] /m/dashboard: target + due card', await p.wait(`!!document.querySelector('[data-testid=month-target]') && !!document.querySelector('[data-testid=due-card]')`, 15000))
  await sleep(800)
  const mt = await ds(p, 'month-target'), dc = await ds(p, 'due-card')
  check('[375] numbers = desktop expected (target, בפירעון, באיחור, gap)', [mt.target, mt.upcoming, mt.late, mt.gap].map(Number).join() === [R.bar.target, R.due.upcoming, R.due.late, R.bar.gap].join() && dc.late === mt.late)
  const i = await openDrill(p, 'm-r3')
  check('[375] באיחור drill: contguard advance, total incl. VAT', i?.text.includes('contguard') && has(i.totals, exact(R.due.late)))
  check('[375] read-only: no link to /cashflow', !(await p.tidText('month-target-link')))
  check('[375] RTL', (await p.ev(`document.querySelector('[data-testid=month-target]').closest('[dir]')?.getAttribute('dir') ?? document.documentElement.dir`)) === 'rtl')
  check('[375] no horizontal page scroll', await p.hscroll())
  await p.shot('m-dashboard-375')
  const g = await p.guard()
  check('[375] guard: nothing written', g.blocked.length === 0 && g.writes.length === 0)
  p.close()
}

async function states() {
  let p = await launch('admin', 1440)
  await p.ev(`localStorage.setItem('r66_fail','cashflow_settings')`); await p.nav('/', 6000); await p.closePopups()
  check('[state] settings error → month-target-error, due card still there', (await p.wait(`!!document.querySelector('[data-testid=month-target-error]')`, 15000)) && !!(await p.tidText('due-card')))
  await p.nav('/cashflow', 6000)
  check('[state] settings error → /cashflow shows its error, no credit line', !(await p.tidText('cf-now-credit')) && (await p.ev(`document.body.innerText.includes('נסה שוב')`)))
  await p.ev(`localStorage.setItem('r66_fail','billing_events')`); await p.nav('/', 6000); await p.closePopups()
  check('[state] billing_events error → picture-error + month-target-error', (await p.wait(`!!document.querySelector('[data-testid=picture-error]')`, 15000)) && !!(await p.tidText('month-target-error')))
  await p.ev(`localStorage.removeItem('r66_fail')`)
  await p.ev(`localStorage.setItem('r66_empty','cashflow_bank_balances')`); await p.nav('/cashflow', 6000)
  await p.wait(`!!document.querySelector('[data-testid=cf-block-now]')`, 15000)
  check('[state] no balance → "לא הוזנה", no credit line (nothing to compute from)', has(await p.tidText('cf-now-balance-value'), 'לא הוזנה') && !(await p.tidText('cf-now-credit')))
  await p.ev(`localStorage.removeItem('r66_empty')`)
  await p.ev(`localStorage.setItem('r66_empty','billing_events')`); await p.nav('/', 6000); await p.closePopups()
  await p.wait(`!!document.querySelector('[data-testid=due-card]')`, 15000)
  check('[state] empty events → due card ₪0', (await p.ev(`document.querySelector('[data-testid=due-card]').dataset.total`)) === '0')
  await p.ev(`localStorage.removeItem('r66_empty')`)
  await p.ev(`localStorage.setItem('r66_delay','4000')`); await p.send('Page.navigate', { url: 'https://app.banani-hr.com/' })
  check('[state] loading → month-target-loading', await p.wait(`!!document.querySelector('[data-testid=month-target-loading]')`, 4000))
  await sleep(5000); await p.ev(`localStorage.removeItem('r66_delay')`)
  p.close()
  for (const role of ['administration', 'recruiter']) {
    p = await launch(role, 1440)
    await p.nav('/', 4000)
    check(`[role ${role}] no target / due card`, !(await p.tidText('month-target')) && !(await p.tidText('due-card')))
    await p.nav('/cashflow', 3000)
    check(`[role ${role}] /cashflow not shown (no balance, no credit line)`, !(await p.tidText('cf-block-now')) && !(await p.tidText('cf-now-credit')))
    p.close()
  }
}

await desktop(1440)
await desktop(1024)
await mobile()
await states()
summary()
