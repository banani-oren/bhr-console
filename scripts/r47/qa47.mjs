// Repair 47 QA on the LIVE app. [TEST-R47] data only. No Paperless, no e-mail.
import { launch } from './cdp.mjs'
import { svc, sql, state, signIn, TAG } from './lib.mjs'
let fails = 0
const check = (n, c, x = '') => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + String(x).slice(0, 300)}`) }
const s = state()
const num = (t) => Number(String(t ?? '').replace(/[^\d.-]/g, '')) // "₪1,333" -> 1333
const ag = (v) => Math.round(Number(v) * 100)

// ── 1. real-data baseline: live page vs DB, old vs new formula ──
{
  const deals = (await sql(`select t.id, t.placement_status ps, t.net_invoice_amount net from transactions t where t.client_name not like '${TAG}%'`)).body
  const evs = (await sql(`select e.transaction_id tid, e.amount, e.status from billing_events e join transactions t on t.id=e.transaction_id where t.client_name not like '${TAG}%'`)).body
  const by = new Map(); for (const e of evs) (by.get(e.tid) ?? by.set(e.tid, []).get(e.tid)).push(e)
  let evNotBilled = 0, evAll = 0, remNew = 0, remOld = 0
  for (const e of evs) { if (e.status === 'cancelled') continue; evAll += ag(e.amount); if (e.status === 'pending' || e.status === 'to_bill') evNotBilled += ag(e.amount) }
  for (const d of deals) {
    const alive = (by.get(d.id) ?? []).filter((e) => e.status !== 'cancelled').reduce((a, e) => a + ag(e.amount), 0)
    const r = Math.max(0, ag(d.net ?? 0) - alive)
    remOld += r; if (d.ps !== 'not_completed') remNew += r
  }
  const p = await launch('admin', 1440)
  await p.nav('https://app.banani-hr.com/billing-reports', 5000); await p.closePopups()
  await p.wait(`document.querySelectorAll('tbody tr').length>0`, 15000)
  const nb = num(await p.text('[data-testid=total-not-billed]')), all = num(await p.text('[data-testid=total-all]'))
  console.log(`   live טרם חויב=${nb} סה"כ=${all} | DB new=${(evNotBilled + remNew) / 100} / ${(evAll + remNew) / 100} | OLD would be ${(evNotBilled + remOld) / 100} / ${(evAll + remOld) / 100} | fallen phantom = ${(remOld - remNew) / 100}`)
  check('live טרם חויב == DB (events + non-fallen remainders)', nb * 100 === evNotBilled + remNew, nb)
  check('live סה"כ == DB', all * 100 === evAll + remNew, all)
  check('old code inflated by exactly the fallen remainders (₪17,100 on 2026-12-05)', remOld - remNew === 1710000, (remOld - remNew) / 100)
  check('no remainder row of a fallen deal on the page', (await p.ev(`[...document.querySelectorAll('[data-testid=remainder-row]')].some(r=>/מנהל חשבונות|מוקד המכירות/.test(r.innerText))`)) === false)
  p.close()
}

// ── 2. seed TEST deals ──
const admin = await signIn('admin')
const mk = async (label, net, events) => {
  const { data: t, error } = await svc.from('transactions').insert({ kind: 'service', client_id: s.clientId, client_name: TAG + ' לקוח', service_type: 'גיוס', service_type_id: 'f21ce310-c65b-4077-b47e-ec9aad0d060a', service_lead: TAG, position_name: `${TAG} ${label}`, candidate_name: `${TAG} מועמד ${label}`, salary: 20000, commission_percent: 15, net_invoice_amount: net, entry_date: '2026-12-01', approved_at: new Date().toISOString(), custom_fields: {} }).select('id').single()
  if (error) throw new Error(error.message)
  const { error: e2 } = await svc.from('billing_events').insert(events.map((e, i) => ({ transaction_id: t.id, event_index: i + 1, amount: e.amount, description: `${TAG} ${label} אירוע ${i + 1}`, billing_date: e.bd, status: e.status, supplier_amount: 0, advance_applied: 0 })))
  if (e2) throw new Error(e2.message)
  return t.id
}
const three = [{ amount: 1000, bd: '2026-12-01', status: 'to_bill' }, { amount: 600, bd: '2026-12-10', status: 'pending' }, { amount: 1400, bd: '2027-02-01', status: 'pending' }]
const A = await mk('FALL-A', 3000, three)
const B = await mk('FALL-B', 3000, three.map((e) => ({ ...e, bd: '2027-03-01' })))
const C = await mk('FALL-C', 3000, three)
const D = await mk('CTRL', 2000, [{ amount: 500, bd: '2027-01-01', status: 'pending' }])
const fall = async (id) => { const r = await admin.client.rpc('set_placement_status', { p_transaction_id: id, p_status: 'not_completed', p_date: '2026-12-05', p_dry_run: false }); if (r.error) throw new Error(r.error.message); return r.data }
for (const id of [A, B, C]) await fall(id)
const net = async (id) => Number((await svc.from('transactions').select('net_invoice_amount').eq('id', id).single()).data.net_invoice_amount)
console.log('   nets after fall A/B/C:', await net(A), await net(B), await net(C))
check('A net = surviving advance (1000)', (await net(A)) === 1000)
check('B (every event cancelled) net = 0', (await net(B)) === 0)
// C: like Oren — hand-delete the surviving event after the fall → net stays 1000, no events alive
await svc.from('billing_events').delete().eq('transaction_id', C).eq('event_index', 1)
check('C: phantom reproduced (net 1000, no live event)', (await net(C)) === 1000 && (await svc.from('billing_events').select('id').eq('transaction_id', C).neq('status', 'cancelled')).data.length === 0)

const exp = (await sql(`select coalesce(sum(amount) filter (where status<>'cancelled'),0) billed, coalesce(sum(amount) filter (where status='cancelled' and cancelled_reason='placement_not_completed'),0) lost, count(*) n, count(*) filter (where status='cancelled') ncanc from billing_events where description like '${TAG}%' and transaction_id <> '${D}'`)).body[0]
console.log('   expected fallen footer:', JSON.stringify(exp))

// ── 3. browser QA at 1440 and 1024 ──
for (const w of [1440, 1024]) {
  console.log(`═══ ${w} ═══`)
  const p = await launch('admin', w)
  await p.nav(`https://app.banani-hr.com/billing-reports?client=${s.clientId}`, 5000); await p.closePopups()
  await p.wait(`document.querySelectorAll('tbody tr').length>0`, 15000)
  check('no horizontal PAGE scroll', await p.hscroll())
  const rem = await p.ev(`[...document.querySelectorAll('[data-testid=remainder-row]')].map(r=>r.innerText.replace(/\\s+/g,' '))`)
  check('only the NON-fallen control deal has a remainder row (₪1,500)', rem.length === 1 && /1,500/.test(rem[0]), JSON.stringify(rem))
  check('טרם חויב = A advance 1000 + CTRL 500 + CTRL remainder 1500 = 3000', num(await p.text('[data-testid=total-not-billed]')) === 3000, await p.text('[data-testid=total-not-billed]'))
  check('סה"כ = 3000 (no phantom from C)', num(await p.text('[data-testid=total-all]')) === 3000)
  check('fallen footer hidden outside the mode', (await p.count('[data-testid=fallen-totals]')) === 0)
  check('toggle exists next to "טרם נשלחו ללקוח"', await p.ev(`(()=>{const a=document.querySelector('[data-testid=unsent-filter]');const b=document.querySelector('[data-testid=fallen-filter]');return !!a&&!!b&&a.parentElement===b.parentElement&&b.innerText.trim()==='עסקאות שנפלו'})()`))
  await p.clickTid('fallen-filter')
  await p.wait(`location.search.includes('fallen=1')`)
  await p.wait(`document.querySelectorAll('[data-testid=fallen-totals]').length>0`, 10000)
  await p.shot(`fallen-${w}`)
  check('URL carries fallen=1', await p.ev(`location.search.includes('fallen=1')`))
  const rows = await p.ev(`[...document.querySelectorAll('tbody tr')].map(r=>r.innerText.replace(/\\s+/g,' '))`)
  check(`rows = events of A,B,C incl. cancelled (${exp.n})`, rows.length === Number(exp.n) && rows.every((r) => /FALL-/.test(r)), rows.length + ' ' + JSON.stringify(rows).slice(0, 200))
  check('cancelled rows visible with "מבוטל"', rows.filter((r) => /מבוטל/.test(r)).length === Number(exp.ncanc))
  check('chip "לא הושלמה · 05/12/26" on every row', (await p.count('[data-testid=fallen-chip]')) === rows.length && (await p.ev(`[...document.querySelectorAll('[data-testid=fallen-chip]')].every(c=>c.innerText.replace(/\\s+/g,' ').trim()==='לא הושלמה · 05/12/26')`)))
  check('no remainder rows in the mode', (await p.count('[data-testid=remainder-row]')) === 0)
  check('control deal not shown', !rows.some((r) => /CTRL/.test(r)))
  check('footer חויב / נגבה', num(await p.text('[data-testid=fallen-billed]')) === Number(exp.billed), await p.text('[data-testid=fallen-billed]'))
  check('footer בוטל בעקבות נפילה', num(await p.text('[data-testid=fallen-lost]')) === Number(exp.lost), await p.text('[data-testid=fallen-lost]'))
  check('existing totals still present', (await p.text('[data-testid=total-all]')) != null && (await p.count('[data-testid=total-not-billed]')) === 1)
  check('RTL', await p.ev(`document.querySelector('[data-testid=fallen-totals]').closest('[dir=rtl]')!==null`))
  check('no horizontal PAGE scroll (mode on)', await p.hscroll())
  // combine with search
  await p.setInput('input[placeholder^="חפש"]', 'FALL-A'); await p.wait(`document.querySelectorAll('tbody tr').length===3`, 6000)
  check('search combines (FALL-A → 3 rows)', (await p.count('tbody tr')) === 3)
  await p.setInput('input[placeholder^="חפש"]', 'zzz-none'); await p.sleepTo?.(0)
  await p.wait(`document.body.innerText.includes('אין חיובים להצגה')`, 6000)
  check('empty state under the mode', await p.ev(`document.body.innerText.includes('אין חיובים להצגה')`))
  await p.setInput('input[placeholder^="חפש"]', '')
  // reload persists
  await p.nav(`https://app.banani-hr.com/billing-reports?client=${s.clientId}&fallen=1`, 5000); await p.closePopups()
  await p.wait(`document.querySelectorAll('tbody tr').length>0`, 10000)
  check('mode persists on reload (aria-pressed)', await p.ev(`document.querySelector('[data-testid=fallen-filter]').getAttribute('aria-pressed')==='true'`))
  // another client → empty
  await p.nav(`https://app.banani-hr.com/billing-reports?client=00000000-0000-0000-0000-000000000000&fallen=1`, 4000); await p.closePopups()
  check('other client + mode → empty state', await p.wait(`document.body.innerText.includes('אין חיובים להצגה')`, 8000))
  // toggle off
  await p.nav(`https://app.banani-hr.com/billing-reports?client=${s.clientId}&fallen=1`, 4500); await p.closePopups()
  await p.clickTid('fallen-filter'); await p.wait(`!location.search.includes('fallen')`)
  check('toggle off clears the URL key', await p.ev(`!location.search.includes('fallen')`))
  // Transactions ps filter
  await p.nav(`https://app.banani-hr.com/transactions?ps=not_completed&q=${encodeURIComponent(TAG)}`, 5000); await p.closePopups()
  await p.wait(`document.querySelectorAll('tbody tr').length>0`, 10000)
  const trs = await p.ev(`[...document.querySelectorAll('tbody tr')].map(r=>r.innerText.replace(/\\s+/g,' '))`)
  check('Transactions ps=not_completed → the 3 fallen TEST deals, no CTRL', trs.length === 3 && trs.every((r) => /FALL-/.test(r)) && trs.every((r) => /לא הושלמה/.test(r)), JSON.stringify(trs).slice(0, 300))
  check('Transactions: no page h-scroll', await p.hscroll())
  p.close()
}
console.log(fails ? `\n${fails} FAILURES` : '\nALL PASS')
process.exit(fails ? 1 : 0)
