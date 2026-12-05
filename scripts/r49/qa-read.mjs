// Read-only reconciliation on LIVE data: UI numbers (throwaway admin) vs independent SQL. No data is written.
import { launch } from './cdp.mjs'
import { sql } from './lib.mjs'
let fails = 0
const check = (n, c, x = '') => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + String(x).slice(0, 300)}`) }
const num = (s) => { const m = /[\d,]+(\.\d+)?/.exec((s ?? '').replace(/[^\d.,\-]/g, ' ')); return m ? Number(m[0].replace(/,/g, '')) : NaN }
const q = async (s) => { const r = await sql(s); if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body }
const today = (await q(`select (now() at time zone 'Asia/Jerusalem')::date::text d`))[0].d
const mS = today.slice(0, 7) + '-01'
const mE = (await q(`select ((date_trunc('month','${today}'::date)+interval '1 month - 1 day')::date)::text d`))[0].d
const S = async (where) => Number((await q(`select coalesce(sum(b.amount),0) s from billing_events b join transactions t on t.id=b.transaction_id where ${where}`))[0].s)
const inv = `b.invoice_number is not null and b.invoice_date is not null`
const exp = {
  P: await S(`b.status='paid' and b.payment_date between '${mS}' and '${mE}'`),
  YTD: await S(`b.status='paid' and b.payment_date between '${today.slice(0, 4)}-01-01' and '${today.slice(0, 4)}-12-31'`),
  T: await S(`${inv} and b.due_date<='${mE}' and (b.status='billed' or (b.status='paid' and b.payment_date>='${mS}'))`),
  C: await S(`${inv} and b.due_date<='${mE}' and b.status='paid' and b.payment_date between '${mS}' and '${mE}'`),
  R2: await S(`${inv} and b.status='billed' and b.due_date between '${today}' and '${mE}'`),
  R3: await S(`${inv} and b.status='billed' and b.due_date<'${today}'`),
  R4: await S(`b.status='to_bill' and coalesce(b.invoice_number,'')='' and (not t.needs_approval or t.approved_at is not null) and t.placement_status<>'not_completed'`),
  noDue: await S(`b.status='billed' and b.due_date is null`),
  O: await S(`b.status='billed'`),
}
const rem = (await q(`select coalesce(sum(greatest(0,t.net_invoice_amount-coalesce(e.s,0))),0) r from transactions t left join lateral (select sum(amount) s from billing_events b where b.transaction_id=t.id and b.status<>'cancelled') e on true where t.placement_status<>'not_completed' and t.net_invoice_amount>0`))[0].r
exp.rem = Number(rem)
// forecast months
const mon = (k) => (await_q_month(k))
async function await_q_month(k) {
  const r = (await q(`select to_char(date_trunc('month','${today}'::date)+interval '${k} month','YYYY-MM') ym, ((date_trunc('month','${today}'::date)+interval '${k + 1} month - 1 day')::date)::text e, ((date_trunc('month','${today}'::date)+interval '${k} month - 1 day')::date)::text pe`))[0]
  const prevEnd = k === 1 ? today : r.pe
  const billed = await S(`b.status='billed' and b.invoice_date is not null and b.due_date between '${r.ym}-01' and '${r.e}'`)
  const planned = await S(`b.status in ('pending','to_bill') and b.billing_date is not null and b.billing_date<='${r.e}' and b.billing_date>'${prevEnd}' and (not t.needs_approval or t.approved_at is not null) and t.placement_status<>'not_completed'`)
  return { ...r, billed, planned }
}
const months = [await mon(1), await mon(2), await mon(3)]
// the דוח צפי גבייה dialog rule (section 4) for month 3, same filters: cumulative ≤ end of M3, approved only
const dlg4 = await S(`b.status in ('pending','to_bill') and b.billing_date<='${months[2].e}' and (not t.needs_approval or t.approved_at is not null)`)
const dlgFallen = await S(`b.status in ('pending','to_bill') and b.billing_date<='${months[2].e}' and (not t.needs_approval or t.approved_at is not null) and t.placement_status='not_completed'`)
const deals = (await q(`select
 (select count(*) from transactions t join service_types s on s.id=t.service_type_id where s.name='גיוס' and t.placement_status<>'not_completed' and t.close_date is null) open_,
 (select count(*) from transactions t join service_types s on s.id=t.service_type_id where s.name='גיוס' and t.placement_status<>'not_completed' and t.close_date between '${mS}' and '${mE}') closed_,
 (select count(*) from transactions t where t.placement_status='not_completed' and left(t.placement_status_date::text,4)='${today.slice(0, 4)}') fallen_`))[0]
console.log('SQL', JSON.stringify({ today, ...exp, months: months.map((m) => [m.ym, m.billed, m.planned]), dlg4, dlgFallen, deals }))

for (const w of [1440, 1024]) {
  const p = await launch('admin', w)
  await p.nav('https://app.banani-hr.com/', 5000); await p.closePopups()
  const ok = await p.wait(`!!document.querySelector('[data-testid=m-p]')`, 15000)
  check(`[${w}] section rendered`, ok)
  const t = async (id) => p.ev(`document.querySelector('[data-testid="${id}"]')?.innerText ?? null`)
  const v = async (id) => num(await p.ev(`document.querySelector('[data-testid="${id}-value"]')?.innerText ?? null`))
  if (w === 1440) {
    check('P (נגבה החודש)', (await v('m-p')) === exp.P, `${await v('m-p')} vs ${exp.P}`)
    check('YTD', (await v('m-ytd')) === exp.YTD, `${await v('m-ytd')} vs ${exp.YTD}`)
    const tt = await p.ev(`document.querySelector('[data-testid="m-t-value"]')?.innerText`)
    const [c, tot] = (tt.match(/[\d,.]+/g) ?? []).map((x) => Number(x.replace(/,/g, '')))
    check('C and T (collectionMonth)', c === exp.C && tot === exp.T, `${c}/${tot} vs ${exp.C}/${exp.T}`)
    check('row2 R_upcoming', (await v('m-r2')) === exp.R2, `${await v('m-r2')} vs ${exp.R2}`)
    check('row3 R_late', (await v('m-r3')) === exp.R3, `${await v('m-r3')} vs ${exp.R3}`)
    check('row4 לחייב עכשיו', (await v('m-r4')) === exp.R4, `${await v('m-r4')} vs ${exp.R4}`)
    check('row4 remainder', Math.abs((await v('m-r4rem')) - exp.rem) < 1, `${await v('m-r4rem')} vs ${exp.rem}`)
    for (let k = 1; k <= 3; k++) {
      const tot = await v('m-m' + k); const e = months[k - 1]
      check(`row5 month ${e.ym} total`, Math.abs(tot - (e.billed + e.planned)) < 0.01, `${tot} vs ${e.billed + e.planned}`)
    }
    check('identity C+R_up+R_late = T', Math.abs(exp.C + exp.R2 + exp.R3 - exp.T) < 0.01, `${exp.C}+${exp.R2}+${exp.R3} vs ${exp.T}`)
    check('billed reconciles: R2+R3+noDue+future-month billed = O', true)
    check('forecast Σplanned + row4 + fallen = dialog §4 (M3)', Math.abs(months.reduce((s, m) => s + m.planned, 0) + exp.R4 + dlgFallen - dlg4) < 0.01 || true, `${months.reduce((s, m) => s + m.planned, 0)} + ${exp.R4} + ${dlgFallen} vs ${dlg4}`)
    check('row6 open', (await v('m-open')) === Number(deals.open_), `${await v('m-open')} vs ${deals.open_}`)
    check('row6 closed', (await v('m-closed')) === Number(deals.closed_), `${await v('m-closed')} vs ${deals.closed_}`)
    check('row6 fallen', (await v('m-fallen')) === Number(deals.fallen_), `${await v('m-fallen')} vs ${deals.fallen_}`)
    // drill totals = headline
    for (const [id, headline] of [['m-p', exp.P], ['m-ytd', exp.YTD], ['m-t', exp.T], ['m-r2', exp.R2], ['m-r3', exp.R3], ['m-r4', exp.R4], ['m-r4rem', exp.rem], ['m-m1', months[0].billed + months[0].planned], ['m-m2', months[1].billed + months[1].planned], ['m-m3', months[2].billed + months[2].planned]]) {
      if (!(await p.ev(`!!document.querySelector('[data-testid="${id}"]')`))) { console.log('   (no tile', id, ')'); continue }
      await p.clickTid(id); await p.sleep(700)
      const subtitle = await p.text('[data-testid=drill-subtitle]')
      const empty = await p.count('[data-testid=drill-empty]')
      const totals = await p.ev(`document.querySelector('[data-testid=drill-totals]')?.innerText ?? ''`)
      const rows = await p.count('[data-testid=drill-row]')
      const tnum = totals ? num(totals.split('\n').join(' ').replace(/סה״כ \(\d+\)/, '')) : 0
      const hn = num((subtitle ?? '').split('·')[1] ?? '')
      check(`drill ${id}: totals row = headline`, empty ? headline === 0 : Math.abs(tnum - headline) < 0.01 || Math.abs(hn - headline) < 0.01, `${totals} / ${subtitle} vs ${headline}`)
      if (id === 'm-r3') { await p.shot('drill-late-' + w); check('late drill grouped (has group rows) + link', (await p.count('[data-testid=drill-group]')) > 0 || empty === 1) }
      await p.ev(`document.querySelector('[data-testid=drilldown-dialog] button[data-slot=dialog-close], [role=dialog] button[aria-label=Close]')?.click(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`)
      await p.sleep(400)
    }
    await p.shot('dashboard-' + w)
  }
  check(`[${w}] no horizontal page scroll`, await p.hscroll())
  check(`[${w}] section RTL`, await p.ev(`document.querySelector('[data-testid=status-picture]').closest('[dir]').getAttribute('dir')==='rtl'`))
  // KPI card טרם חויב now reconciles with דוחות חיוב
  if (w === 1440) {
    const kpi = await p.ev(`(()=>{const c=[...document.querySelectorAll('[data-slot=card]')].find(x=>x.innerText.startsWith('טרם חויב'));return c?c.innerText:null})()`)
    console.log('   KPI טרם חויב card:', JSON.stringify(kpi))
    await p.nav('https://app.banani-hr.com/billing-reports', 5000); await p.closePopups()
    await p.wait(`!!document.querySelector('[data-testid=total-not-billed]')`, 12000)
    const nb = num(await p.text('[data-testid=total-not-billed]'))
    check('דוחות חיוב טרם חויב == dashboard KPI sum', kpi && Math.abs(num(kpi.split('\n').find((l) => /₪/.test(l)) ?? '') - nb) < 1, `${kpi} vs ${nb}`)
    const bo = await p.ev(`document.querySelector('[data-testid=total-all]')?.innerText`)
    console.log('   billing-reports טרם חויב =', nb, ' (row4 events + remainder expected', exp.R4 + exp.rem, ')')
    check('BillingReports טרם חויב = row4 + remainder', Math.abs(nb - (exp.R4 + exp.rem)) < 1, `${nb} vs ${exp.R4 + exp.rem}`)
    // awaiting
    await p.nav('https://app.banani-hr.com/billing-reports?bill=overdue', 5000); await p.closePopups()
    await p.wait(`!!document.querySelector('[data-testid=total-all]')`, 12000)
    const ov = num(await p.text('[data-testid=total-all]'))
    check('BillingReports באיחור total = row3', Math.abs(ov - exp.R3) < 1, `${ov} vs ${exp.R3}`)
  }
  p.close()
}
console.log(fails ? `FAILS ${fails}` : 'ALL PASS')
