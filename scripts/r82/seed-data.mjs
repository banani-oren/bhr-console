// node scripts/r82/seed-data.mjs create|delete — synthetic [TEST-R82] rows for the live QA in 08/2025 (no real data, no other
// QA month). merchant_norm carries "[test-r82]" so no real row joins them. One TEST-only category rule ("[test-r82] עמלה",
// priority 99) is the rule "אשר ככלל" is exercised on — a real rule is never approved by the QA. delete removes everything.
import { svc, sql, state, saveState } from './lib.mjs'
const cmd = process.argv[2]
const T = '[TEST-R82]'
const CAT = { fee: 'ab90af1e-b50d-4e25-acc4-b6fb96e3fa83', priv: 'b1c392d6-fc56-4976-be11-f6e4fd949670' }
const mv = (k, o) => ({
  source: o.src ?? 'max', account_ref: o.src === 'bank' ? 'mizrahi-business' : '9082', txn_date: o.d, charge_date: o.d, description: `${T} ${o.desc}`,
  merchant_norm: `[test-r82] ${o.mn}`, amount: o.a, kind: 'spend', category_id: o.cat ?? null, dedupe_key: `TEST-R82|${k}`, provider_category: o.pc ?? null, reference: o.ref ?? null,
})
if (cmd === 'create') {
  const rule = await svc.from('finance_category_rules').insert({ pattern: '[test-r82] עמלה', match_field: 'description', category_id: CAT.fee, priority: 99 }).select('id').single()
  if (rule.error) throw new Error(rule.error.message)
  const r = await svc.from('finance_movements').insert([
    mv('priv', { d: '2025-08-03', a: '249.90', desc: 'חנות בגדים', mn: 'fashion shop', pc: 'אופנה', cat: CAT.priv }),
    mv('fee', { src: 'bank', d: '2025-08-04', a: '12.50', desc: '[test-r82] עמלה חודשית', mn: 'fee', cat: CAT.fee }),
    mv('s1', { d: '2025-08-10', a: '140.00', desc: 'אביזרי תאורה בדיקה', mn: 'lights supplier', ref: 'A77' }),
    mv('s2', { d: '2025-08-20', a: '153.00', desc: 'אביזרי תאורה בדיקה', mn: 'lights supplier' }),
    mv('ap', { d: '2025-08-05', a: '39.90', desc: 'APPLE.COM/BILL', mn: 'apple.com/bill' }),
  ]).select('id, dedupe_key')
  if (r.error) throw new Error(r.error.message)
  const ids = Object.fromEntries(r.data.map((x) => [x.dedupe_key.split('|')[1], x.id]))
  saveState({ ...state(), movs: ids, ruleId: rule.data.id })
  console.log('created', JSON.stringify(ids), 'rule', rule.data.id)
} else {
  const ids = ((await svc.from('finance_movements').select('id').like('dedupe_key', 'TEST-R82|%')).data ?? []).map((x) => x.id)
  if (ids.length) await svc.from('expense_recon_decisions').delete().in('movement_id', ids)
  await svc.from('invoice_requests').delete().like('supplier_key', '[test-r82]%')
  await svc.from('supplier_contacts').delete().like('supplier_key', '[test-r82]%')
  await svc.from('recon_rule_approvals').delete().in('rule_id', ((await svc.from('finance_category_rules').select('id').like('pattern', '[test-r82]%')).data ?? []).map((x) => x.id))
  await svc.from('finance_category_rules').delete().like('pattern', '[test-r82]%')
  await svc.from('finance_movements').delete().like('dedupe_key', 'TEST-R82|%')
  const left = await sql(`select (select count(*) from finance_movements where dedupe_key like 'TEST-R82|%' or description like '%TEST-R82%')::int m,
    (select count(*) from finance_category_rules where pattern like '[test-r82]%')::int r, (select count(*) from supplier_contacts where supplier_key like '[test-r82]%')::int c,
    (select count(*) from invoice_requests where supplier_key like '[test-r82]%')::int q,
    (select count(*) from expense_recon_decisions d where d.movement_id is not null and not exists (select 1 from finance_movements m where m.id = d.movement_id))::int d,
    (select count(*) from recon_rule_approvals where kind = 'category_rule' and rule_id is null)::int a`)
  console.log('left', JSON.stringify(left.body))
}
