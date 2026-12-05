// [TEST-R49] data: deltas on the dashboard, fallen/unapproved exclusion, הפק from row 4 (MOCK only), deal link round-trip,
// empty/loading/error states, roles. Paperless/e-mail functions are blocked by the cdp.mjs fetch guard.
import { launch } from './cdp.mjs'
import { svc, sql, state, signIn, TAG } from './lib.mjs'
let fails = 0
const check = (n, c, x = '') => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + String(x).slice(0, 400)}`) }
const num = (s) => { const m = /[\d,]+(\.\d+)?/.exec((s ?? '').replace(/[^\d.,\-]/g, ' ')); return m ? Number(m[0].replace(/,/g, '')) : NaN }
const S = state()
const admin = await signIn('admin')
const KEYS = ['m-p', 'm-r2', 'm-r3', 'm-r4', 'm-r4rem', 'm-m1', 'm-m2', 'm-m3', 'm-open', 'm-fallen']
const read = async (p) => { const o = {}; for (const k of KEYS) o[k] = num(await p.ev(`document.querySelector('[data-testid="${k}-value"]')?.innerText ?? null`)); return o }
const p = await launch('admin', 1440)
const goHome = async () => { await p.nav('https://app.banani-hr.com/', 5000); await p.closePopups(); await p.wait(`!!document.querySelector('[data-testid=m-p]')`, 15000) }
await goHome()
const base = await read(p)
console.log('baseline', JSON.stringify(base))

// ── seed ──
const today = (await sql(`select (now() at time zone 'Asia/Jerusalem')::date::text d`)).body[0].d
const mk = async (label, o = {}) => {
  const { data: t, error } = await svc.from('transactions').insert({
    kind: 'service', client_id: S.clientId, client_name: TAG + ' לקוח', service_type: 'גיוס', service_type_id: 'f21ce310-c65b-4077-b47e-ec9aad0d060a',
    service_lead: TAG, position_name: `${TAG} ${label}`, candidate_name: `${TAG} מועמד`, salary: 20000, commission_percent: 15,
    net_invoice_amount: o.net, entry_date: '2026-11-01', needs_approval: !!o.unapproved, approved_at: o.unapproved ? null : new Date().toISOString(),
    custom_fields: { position_number: 'R49001', candidate_number: 'C49001' },
  }).select('id').single()
  if (error) throw new Error(error.message)
  const rows = o.events.map((e, i) => ({
    transaction_id: t.id, event_index: i + 1, amount: e.amount, description: `${TAG} ${label} ${i + 1}`, billing_date: e.billing ?? '2026-12-01',
    status: e.status, advance_applied: 0, supplier_amount: 0, invoice_number: e.inv ?? null, invoice_date: e.invd ?? null,
    due_date: e.due ?? null, due_date_is_manual: !!e.due, receipt_number: e.rec ?? null, payment_date: e.paid ?? null,
  }))
  const r = await svc.from('billing_events').insert(rows).select('id,status,due_date')
  if (r.error) throw new Error(r.error.message)
  return { id: t.id, events: r.data }
}
const A = await mk('A-normal', { net: 3800, events: [
  { amount: 1000, status: 'to_bill', billing: '2026-12-01' },                       // row 4
  { amount: 600, status: 'pending', billing: '2027-01-15' },                        // forecast m1 planned
  { amount: 500, status: 'billed', inv: 'T49-1', invd: '2026-11-20', due: '2026-12-31' }, // row 2
  { amount: 700, status: 'billed', inv: 'T49-2', invd: '2026-10-20', due: '2026-11-30' }, // row 3 (late)
  { amount: 400, status: 'paid', inv: 'T49-3', invd: '2026-11-01', due: '2026-11-30', rec: 'R49-3', paid: today },   // P
  { amount: 600, status: 'billed', inv: 'T49-4', invd: '2026-12-01', due: '2027-02-10' }, // m2 billed
] })
const F = await mk('F-fallen', { net: 2300, events: [
  { amount: 1000, status: 'to_bill', billing: '2026-12-01' },                       // survives the fall, but fallen ⇒ excluded from row 4
  { amount: 800, status: 'pending', billing: '2027-01-20' },                        // cancelled by the fall
  { amount: 500, status: 'billed', inv: 'T49-F1', invd: '2026-11-25', due: '2026-12-28' }, // real money — stays in row 2
] })
const r1 = await admin.client.rpc('set_placement_status', { p_transaction_id: F.id, p_status: 'not_completed', p_date: today })
check('fallen deal set via set_placement_status', !r1.error, r1.error)
const U = await mk('U-unapproved', { net: 900, unapproved: true, events: [{ amount: 900, status: 'pending', billing: '2027-01-25' }] })
await svc.from('transactions').update({ net_invoice_amount: 900 }).eq('id', U.id)
const dEvents = (await svc.from('billing_events').select('amount,status').in('transaction_id', [A.id, F.id, U.id])).data
console.log('   seeded events', dEvents.length)

await goHome()
const after = await read(p)
console.log('after', JSON.stringify(after))
const d = (k) => Math.round((after[k] - base[k]) * 100) / 100
check('row 2 +500 (A) +500 (F billed stays)', d('m-r2') === 1000, d('m-r2'))
check('row 3 +700', d('m-r3') === 700, d('m-r3'))
check('P +400', d('m-p') === 400, d('m-p'))
check('row 4 +1000 only (fallen to_bill excluded, unapproved excluded)', d('m-r4') === 1000, d('m-r4'))
check('forecast m1 +600 planned (fallen cancelled + unapproved excluded) and no billed', d('m-m1') === 600, d('m-m1'))
check('forecast m2 +600 billed', d('m-m2') === 600, d('m-m2'))
check('row 6 fallen +1', d('m-fallen') === 1, d('m-fallen'))
// BillingReports bucket "לחיוב עכשיו" includes the fallen deal's surviving to_bill event (the dashboard must NOT)
const bucket = (await sql(`select coalesce(sum(amount),0) s from billing_events where status='to_bill'`)).body[0].s
console.log('   Σ status to_bill (BillingReports bucket) =', bucket, ' dashboard row4 =', after['m-r4'], ' (difference = fallen deal survivors, by design)')
// drill: row 4 lists the TEST event, with the הפק action from the shared component
await p.clickTid('m-r4'); await p.sleep(800)
const rows4 = await p.ev(`[...document.querySelectorAll('[data-testid=drill-row]')].map(r=>r.innerText)`)
check('row-4 drill shows only A-normal event', rows4.length >= 1 && rows4.some((t) => t.includes('A-normal')) && !rows4.some((t) => t.includes('F-fallen')), rows4.join('|'))
const issueBtn = await p.count('[data-testid=paperless-issue-btn]')
check('הפק button present in the drill (shared component)', issueBtn >= 1, issueBtn)
await p.shot('drill-r4')
await p.clearReqs()
await p.clickTid('paperless-issue-btn'); await p.sleep(1500)
const dlg = await p.ev(`[...document.querySelectorAll('[role=dialog]')].map(d=>d.innerText).join('\\n---\\n')`)
check('same PaperlessIssueDialog opened (title)', /הפקת חשבון עסקה בפייפרלס/.test(dlg), dlg.slice(0, 300))
const reqs = await p.reqs()
check('only the guarded preview request fired — no issue / send', reqs.every((r) => r.body.action === 'preview') && reqs.length <= 1, JSON.stringify(reqs))
await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await p.sleep(500)
// deal link round trip
await p.clickTid('drill-open-deal'); await p.sleep(2500)
const dealDlg = await p.ev(`[...document.querySelectorAll('[role=dialog]')].map(d=>d.innerText).join('|').slice(0,200)`)
check('deal opens in place (TransactionDialog) and drill closed', (await p.count('[data-testid=drilldown-dialog]')) === 0 && dealDlg.length > 20, dealDlg)
await p.shot('deal-from-drill')
await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await p.sleep(1200)
check('closing the deal returns to the drill-down', (await p.count('[data-testid=drilldown-dialog]')) === 1)
await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await p.sleep(400)
// client link
await p.clickTid('m-r2'); await p.sleep(700)
const href = await p.ev(`document.querySelector('[data-testid=drill-client-link]')?.getAttribute('href')`)
check('client name links to /clients?q=', /^\/clients\?q=/.test(href ?? ''), href)
// fallen drill: billed vs cancelled
await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await p.sleep(400)
await p.clickTid('m-fallen'); await p.sleep(700)
const frow = await p.ev(`[...document.querySelectorAll('[data-testid=drill-row]')].map(r=>r.innerText).find(t=>t.includes('F-fallen'))`)
console.log('   fallen row:', JSON.stringify(frow))
check('fallen row: billed ₪1,500 and cancelled ₪800', /1,500/.test(frow ?? '') && /800/.test(frow ?? ''), frow)
await p.shot('drill-fallen')
await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await p.sleep(400)
// widths
check('[1440] no horizontal scroll', await p.hscroll())
p.close()
const q = await launch('admin', 1024)
await q.nav('https://app.banani-hr.com/', 5000); await q.closePopups(); await q.wait(`!!document.querySelector('[data-testid=m-p]')`, 15000)
check('[1024] no horizontal scroll', await q.hscroll())
await q.shot('dashboard-1024')
await q.clickTid('m-r3'); await q.sleep(700); await q.shot('drill-late-1024')
check('[1024] drill dialog fits (no horizontal scroll)', await q.hscroll())
q.close()

// ── loading + error states ──
for (const mode of ['error', 'loading']) {
  const e = await launch('admin', 1440)
  await e.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const o=window.fetch.bind(window);window.fetch=function(u,i){const url=String((u&&u.url)||u);if(url.includes('/rest/v1/billing_events')&&!window.__passed){return ${mode === 'error' ? `Promise.resolve(new Response('{"message":"qa"}',{status:500,headers:{'content-type':'application/json'}}))` : `new Promise(r=>setTimeout(()=>r(o(u,i)),6000))`}}return o(u,i)}})()` })
  await e.nav('https://app.banani-hr.com/', 3500); await e.closePopups()
  if (mode === 'error') { await e.wait(`!!document.querySelector('[data-testid=picture-error]')`, 15000); check('error state: Hebrew message + retry, rest of dashboard renders', (await e.count('[data-testid=picture-error]')) === 1 && /לא ניתן לטעון/.test(await e.text('[data-testid=picture-error]') ?? '') && (await e.ev(`document.body.innerText.includes('לוח תשלומים') || document.body.innerText.includes('חיובים אחרונים') || document.body.innerText.includes('מתחילת השנה')`)), await e.text('[data-testid=picture-error]')); await e.shot('error-state') }
  else { const ok = await e.wait(`!!document.querySelector('[data-testid=picture-loading]')`, 5000); check('loading state visible', ok); await e.shot('loading-state') }
  e.close()
}
console.log(fails ? `FAILS ${fails}` : 'ALL PASS')
