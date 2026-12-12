// node scripts/r69/seed-data.mjs create|delete — synthetic [TEST-R69] rows for the live QA, all in 03/2025 (a month with no
// real data): 5 card / bank movements, 4 Paperless expense docs and ONE old sync run covering 2025-03 (so the month is
// "covered"). The tag sits in the docs' account name (a tag in the supplier name would itself be a name match). delete removes them + every decision / alias / month snapshot they produced and verifies 0 left.
import { svc, sql } from './lib.mjs'
const cmd = process.argv[2]
const T = '[TEST-R69]'
if (cmd === 'create') {
  const mv = (k, d, a, desc, src = 'max', ref = '9069') => ({ source: src, account_ref: ref, txn_date: d, charge_date: src === 'bank' ? d : '2025-04-10', description: `${T} ${desc}`, merchant_norm: `[test-r69] ${desc}`, amount: a, kind: 'spend', category_id: null, dedupe_key: `TEST-R69|${k}` })
  const r1 = await svc.from('finance_movements').insert([
    mv('m1', '2025-03-05', '236.00', 'אופיס דיפו'),
    mv('m2', '2025-03-10', '58.00', 'קפה גרג'),
    mv('m3', '2025-03-15', '1180.00', 'מחשבים פלוס'),
    mv('m4', '2025-03-20', '300.00', 'מסעדה'),
    mv('m5', '2025-03-22', '99.00', 'העברה לספק', 'bank', '0000'),
  ]).select('id')
  console.log('movements', r1.error?.message ?? r1.data.length)
  const ex = (k, d, total, vat, sup, acc) => ({ source: 'api', paperless_doc_id: `TEST-R69-${k}`, period: d.slice(0, 7), doc_date: d, supplier: sup, supplier_ref: `test-r69-${k}`, doc_number: `T${k}`, account_name: `${acc} ${T}`, amount_total: total, vat, amount_ex_vat: (Number(total) - Number(vat)).toFixed(2), dedupe_key: `api|TEST-R69-${k}` })
  const r2 = await svc.from('paperless_expenses').insert([
    ex('e1', '2025-03-05', '236.00', '36.00', 'אופיס דיפו בעמ', 'משרדיות'),
    ex('e2', '2025-03-12', '58.40', '8.91', 'ספק אחר', 'כיבודים'),
    ex('e3', '2025-03-25', '590.00', '90.00', 'רואה חשבון', 'הנהלת חשבונות'),
    ex('e4', '2025-03-08', '450.00', '68.64', 'דפוס', 'פרסום'),
  ]).select('id')
  console.log('expenses', r2.error?.message ?? r2.data.length)
  const r3 = await svc.from('paperless_expense_syncs').insert({ started_at: '2025-04-01T08:00:00Z', finished_at: '2025-04-01T08:00:05Z', status: 'ok', window_from: '2025-03-01', window_to: '2025-03-31', fetched: 4, inserted: 4, updated: 0, removed: 0, error: T })
  console.log('sync', r3.error?.message ?? 'ok')
} else {
  await svc.from('expense_recon_months').delete().in('month', ['2025-02', '2025-03'])
  await svc.from('supplier_aliases').delete().like('merchant_norm', '[test-r69]%')
  await svc.from('finance_movements').delete().like('dedupe_key', 'TEST-R69|%')
  await svc.from('paperless_expenses').delete().like('dedupe_key', 'api|TEST-R69-%')
  await svc.from('paperless_expense_syncs').delete().eq('error', T)
  const left = await sql(`select (select count(*) from finance_movements where dedupe_key like 'TEST-R69|%' or description like '%TEST-R69%')::int m,
    (select count(*) from paperless_expenses where dedupe_key like '%TEST-R69%' or account_name like '%TEST-R69%')::int e,
    (select count(*) from paperless_expense_syncs where error = '${T}')::int s,
    (select count(*) from supplier_aliases where merchant_norm like '[test-r69]%')::int a,
    (select count(*) from expense_recon_decisions d where not exists (select 1 from finance_movements m where m.id = d.movement_id) and not exists (select 1 from paperless_expenses e where e.id = d.paperless_expense_id))::int d,
    (select count(*) from expense_recon_months where month in ('2025-02','2025-03'))::int mo`)
  console.log('left', JSON.stringify(left.body))
}
