// node scripts/r71/seed-data.mjs create|delete — synthetic [TEST-R71] rows for the live QA, in 05/2025 (+ 04/06 for the
// recurrence / cheque series) — months with no real data and not used by the r69 / r70 seeds (they use 03/2025).
// merchant_norm carries "[test-r71]" so no real row joins a recurrence / series. One synthetic private-credit fingerprint
// (dedupe_key TEST-R71|…) makes the 01/05 transfer an owner withdrawal. delete removes everything they produced, verifies 0 left.
import { svc, sql } from './lib.mjs'
const cmd = process.argv[2]
const T = '[TEST-R71]'
const mv = (k, o) => ({
  source: o.src ?? 'bank', account_ref: o.src && o.src !== 'bank' ? o.card : 'mizrahi-business', txn_date: o.d, charge_date: o.c ?? o.d,
  description: `${T} ${o.desc}`, merchant_norm: `[test-r71] ${o.mn ?? o.desc}`, amount: o.a, kind: 'spend', category_id: null, dedupe_key: `TEST-R71|${k}`,
  reference: o.ref ?? null, balance_after: o.bal ?? null, value_date: o.vd ?? null, txn_type: o.type ?? null, provider_note: o.note ?? null,
  original_amount: o.oa ?? null, original_currency: o.oc ?? null, fx_rate: o.rate ?? null, pay_method: o.how ?? null, provider_category: o.pc ?? null,
})
if (cmd === 'create') {
  const r1 = await svc.from('finance_movements').insert([
    mv('owner', { d: '2025-05-01', a: '7000.00', desc: 'העברה באינטרנט (י)', mn: 'העברה באינטרנט בעלים', ref: '90824', bal: '-1234.56' }),
    mv('chq4', { d: '2025-04-10', a: '3211.00', desc: 'פירעון שיק (י)', mn: 'פירעון שיק', ref: '8880016' }),
    mv('chq5', { d: '2025-05-10', a: '3211.00', desc: 'פירעון שיק (י)', mn: 'פירעון שיק', ref: '8880018', bal: '-5000.00', vd: '2025-05-11' }),
    mv('chq6', { d: '2025-06-10', a: '3211.00', desc: 'פירעון שיק (י)', mn: 'פירעון שיק', ref: '8880020' }),
    mv('bit', { src: 'max', card: '9071', d: '2025-05-12', c: '2025-06-15', a: '260.00', desc: 'העברה ב BIT בנה"פ', type: 'רגילה', note: 'למי: ישראל בדיקה', pc: 'העברת כספים', how: 'תשלום בנייד' }),
    mv('rec4', { d: '2025-04-05', a: '1500.00', desc: 'העברה באינטרנט (י)', mn: 'העברה חוזרת', ref: '111' }),
    mv('rec5', { d: '2025-05-06', a: '1500.00', desc: 'העברה באינטרנט (י)', mn: 'העברה חוזרת', ref: '222' }),
    mv('rec6', { d: '2025-06-04', a: '1500.00', desc: 'העברה באינטרנט (י)', mn: 'העברה חוזרת', ref: '333' }),
    mv('pay', { d: '2025-05-09', a: '9000.00', desc: 'תשלום משכורות באינטרנט', ref: '444' }),
    mv('amex', { src: 'amex', card: '9072', d: '2025-05-14', c: '2025-06-10', a: '120.00', desc: 'מסעדה בדיקה', ref: '#555', note: 'אתר חו"ל' }),
    mv('fx', { src: 'max', card: '9071', d: '2025-05-20', c: '2025-06-15', a: '168.01', desc: 'MICROSOFT', type: 'חיוב חודשי', oa: '52.52', oc: 'USD', rate: '3.1060', how: 'אינטרנט', pc: 'חשמל ומחשבים' }),
  ]).select('id, dedupe_key')
  console.log('movements', r1.error?.message ?? r1.data.length)
  const ex = (k, d, total, vat, sup, acc) => ({ source: 'api', paperless_doc_id: `TEST-R71-${k}`, period: d.slice(0, 7), doc_date: d, supplier: sup, supplier_ref: `test-r71-${k}`, doc_number: `T71${k}`, account_name: `${acc} ${T}`, amount_total: total, vat, amount_ex_vat: (Number(total) - Number(vat)).toFixed(2), dedupe_key: `api|TEST-R71-${k}` })
  const r2 = await svc.from('paperless_expenses').insert([ex('e1', '2025-05-01', '3217.00', '490.73', 'קרסו נדל"ן', 'שכירות')]).select('id')
  console.log('expenses', r2.error?.message ?? r2.data.length)
  const r3 = await svc.from('paperless_expense_syncs').insert({ started_at: '2025-07-01T08:00:00Z', finished_at: '2025-07-01T08:00:05Z', status: 'ok', window_from: '2025-04-01', window_to: '2025-06-30', fetched: 1, inserted: 1, updated: 0, removed: 0, error: T })
  console.log('sync', r3.error?.message ?? 'ok')
  const r4 = await svc.from('private_credit_fingerprints').insert({ txn_date: '2025-05-01', amount: '7000.00', reference: '90824', dedupe_key: 'TEST-R71|2025-05-01|700000|90824|1' })
  console.log('fingerprint', r4.error?.message ?? 'ok')
  const rec4 = r1.data.find((x) => x.dedupe_key === 'TEST-R71|rec4').id
  const r5 = await svc.from('movement_labels').insert({ movement_id: rec4, label: `${T} חניה` })
  console.log('label', r5.error?.message ?? 'ok')
} else {
  const ids = ((await svc.from('finance_movements').select('id').like('dedupe_key', 'TEST-R71|%')).data ?? []).map((x) => x.id)
  if (ids.length) await svc.from('expense_recon_decisions').delete().in('movement_id', ids) // the guard allows delete (service role); labels cascade
  await svc.from('expense_recon_months').delete().in('month', ['2025-04', '2025-05', '2025-06'])
  await svc.from('supplier_aliases').delete().like('merchant_norm', '[test-r71]%')
  await svc.from('finance_movements').delete().like('dedupe_key', 'TEST-R71|%')
  await svc.from('paperless_expenses').delete().like('dedupe_key', 'api|TEST-R71-%')
  await svc.from('paperless_expense_syncs').delete().eq('error', T)
  await svc.from('private_credit_fingerprints').delete().like('dedupe_key', 'TEST-R71|%')
  const left = await sql(`select (select count(*) from finance_movements where dedupe_key like 'TEST-R71|%' or description like '%TEST-R71%')::int m,
    (select count(*) from paperless_expenses where dedupe_key like '%TEST-R71%' or account_name like '%TEST-R71%')::int e,
    (select count(*) from paperless_expense_syncs where error = '${T}')::int s,
    (select count(*) from supplier_aliases where merchant_norm like '[test-r71]%')::int a,
    (select count(*) from private_credit_fingerprints where dedupe_key like 'TEST-R71|%')::int f,
    (select count(*) from movement_labels where label like '%TEST-R71%')::int l,
    (select count(*) from expense_recon_decisions d where d.movement_id is not null and not exists (select 1 from finance_movements m where m.id = d.movement_id))::int d,
    (select count(*) from expense_recon_months where month in ('2025-04','2025-05','2025-06'))::int mo`)
  console.log('left', JSON.stringify(left.body))
}
