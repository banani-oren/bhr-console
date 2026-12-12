// node scripts/r68/seed-data.mjs create|delete — [TEST-R68] rows for the live QA: 3 one-time expenses on 20/12 (MAX card,
// Cal card, bank) and 3 unassigned card movements in 01/2025 (merchant "[test-r68] ..."). delete removes them, the rule the
// assignment created and verifies 0 left. Nothing real is touched.
import { svc, sql } from './lib.mjs'
const cmd = process.argv[2]
const T = '[TEST-R68]'
if (cmd === 'create') {
  const base = { category: 'business_fixed', includes_vat: false, frequency: 'one_time', day_of_month: 20, start_month: '2026-12-01', end_month: null, active: true }
  const r1 = await svc.from('cashflow_expenses').insert([
    { ...base, name: `${T} כרטיס מקס`, amount_agorot: 12300, payment_method: 'card', card_ref: 'max:8425', match_pattern: 'test-r68-max' },
    { ...base, name: `${T} כרטיס כאל`, amount_agorot: 45600, payment_method: 'card', card_ref: 'cal:7002', match_pattern: 'test-r68-cal' },
    { ...base, name: `${T} בנק`, amount_agorot: 78900, payment_method: 'bank' },
  ]).select('id, name')
  console.log('expenses', r1.error?.message ?? r1.data.length)
  const mv = (i, a) => ({ source: 'max', account_ref: '9001', txn_date: '2025-01-0' + i, charge_date: '2025-01-15', description: `${T} שולחן ${i}`, merchant_norm: '[test-r68] שולחן', amount: a, kind: 'spend', category_id: null, dedupe_key: `TEST-R68|${i}` })
  const r2 = await svc.from('finance_movements').insert([mv(1, '100.00'), mv(2, '250.50'), { ...mv(3, '-20.00'), description: `${T} שולחן זיכוי` }]).select('id')
  console.log('movements', r2.error?.message ?? r2.data.length)
} else {
  await svc.from('cashflow_expenses').delete().like('name', `${T}%`)
  await svc.from('finance_movements').delete().like('dedupe_key', 'TEST-R68|%')
  await svc.from('finance_category_rules').delete().ilike('pattern', '[test-r68]%')
  const left = await sql(`select (select count(*) from cashflow_expenses where name like '[TEST-R68]%')::int e, (select count(*) from finance_movements where dedupe_key like 'TEST-R68|%' or description like '%TEST-R68%')::int m, (select count(*) from finance_category_rules where pattern ilike '[test-r68]%')::int r`)
  console.log('left', JSON.stringify(left.body))
}
