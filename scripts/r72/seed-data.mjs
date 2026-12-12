// node scripts/r72/seed-data.mjs create|delete|add-late — synthetic [TEST-R72] rows for the harness + the live QA, in 07–11/2025
// (months no other seed uses: r69/r70 = 03/2025, r71 = 04–06/2025). merchant_norm carries "[test-r72]" and the amounts are odd
// (₪1,080.44 / ₪2,777.11 / ₪512.34 / ₪333.33) so no real row joins a series, a candidate or a recurrence.
//   create   = 4 equal payments of one supplier (07–10) + ONE consolidated doc (T72-1 = 4 × ₪1,080.44) + a restaurant + a charge whose
//              doc sits under another name (T72-2) + a charge whose invoice is "in the mail" + a sync row covering 07–11/2025
//   add-late = the 5th payment (11/2025) — after "אשר והחל" it must come back as missing with "התשלומים עברו את סכום חשבונית T72-1"
//   delete   = everything above + notes / checks / links / rules / decisions / aliases they produced; verifies 0 left
import { svc, sql } from './lib.mjs'
const cmd = process.argv[2]
const T = '[TEST-R72]'
const mv = (k, o) => ({
  source: o.src ?? 'max', account_ref: o.src === 'bank' ? 'mizrahi-business' : '9072', txn_date: o.d, charge_date: o.c ?? o.d,
  description: `${T} ${o.desc}`, merchant_norm: `[test-r72] ${o.desc}`, amount: o.a, kind: 'spend', category_id: null, dedupe_key: `TEST-R72|${k}`,
})
const SUP = 'ספק ניסוי'
if (cmd === 'create') {
  const r1 = await svc.from('finance_movements').insert([
    mv('s1', { d: '2025-07-10', a: '1080.44', desc: SUP }),
    mv('s2', { d: '2025-08-10', a: '1080.44', desc: SUP }),
    mv('s3', { d: '2025-09-10', a: '1080.44', desc: SUP }),
    mv('s4', { d: '2025-10-10', a: '1080.44', desc: SUP }),
    mv('priv', { d: '2025-09-15', a: '333.33', desc: 'מסעדה ניסוי' }),
    mv('other', { d: '2025-09-20', a: '2777.11', desc: 'חברה בשם מסחרי' }),
    mv('mail', { d: '2025-10-20', a: '512.34', desc: 'ספק מייל ניסוי' }),
  ]).select('id, dedupe_key')
  console.log('movements', r1.error?.message ?? r1.data.length)
  const ex = (k, d, total, vat, sup) => ({ source: 'api', paperless_doc_id: `TEST-R72-${k}`, period: d.slice(0, 7), doc_date: d, supplier: sup, supplier_ref: `test-r72-${k}`, doc_number: `T72${k}`, account_name: `פרסום ${T}`, amount_total: total, vat, amount_ex_vat: (Number(total) - Number(vat)).toFixed(2), dedupe_key: `api|TEST-R72-${k}` })
  const r2 = await svc.from('paperless_expenses').insert([
    ex('1', '2025-10-05', '4321.76', '659.25', `${T} ${SUP} בעמ`),
    ex('2', '2025-09-25', '2777.11', '423.63', `${T} שם רשמי אחר`),
  ]).select('id')
  console.log('expenses', r2.error?.message ?? r2.data.length)
  const r3 = await svc.from('paperless_expense_syncs').insert({ started_at: '2025-12-01T08:00:00Z', finished_at: '2025-12-01T08:00:05Z', status: 'ok', window_from: '2025-07-01', window_to: '2025-11-30', fetched: 2, inserted: 2, updated: 0, removed: 0, error: T })
  console.log('sync', r3.error?.message ?? 'ok')
} else if (cmd === 'add-late') {
  const r = await svc.from('finance_movements').insert([mv('s5', { d: '2025-11-10', a: '1080.44', desc: SUP })]).select('id')
  console.log('late', r.error?.message ?? r.data.length)
} else if (cmd === 'delete') {
  const ids = ((await svc.from('finance_movements').select('id').like('dedupe_key', 'TEST-R72|%')).data ?? []).map((x) => x.id)
  const exp = ((await svc.from('paperless_expenses').select('id').like('dedupe_key', 'api|TEST-R72-%')).data ?? []).map((x) => x.id)
  if (exp.length) await svc.from('recon_series_rules').delete().in('paperless_expense_id', exp)
  await svc.from('recon_notes').delete().like('supplier_key', '[test-r72]%') // checks cascade
  if (ids.length) {
    await svc.from('recon_notes').delete().in('movement_id', ids)
    await svc.from('expense_recon_decisions').delete().in('movement_id', ids)
    await svc.from('invoice_candidates').delete().in('movement_id', ids)
  }
  if (exp.length) await svc.from('expense_recon_decisions').delete().in('paperless_expense_id', exp)
  await svc.from('expense_recon_months').delete().in('month', ['2025-07', '2025-08', '2025-09', '2025-10', '2025-11'])
  await svc.from('supplier_aliases').delete().like('merchant_norm', '[test-r72]%')
  await svc.from('finance_movements').delete().like('dedupe_key', 'TEST-R72|%') // links cascade
  await svc.from('paperless_expenses').delete().like('dedupe_key', 'api|TEST-R72-%')
  await svc.from('paperless_expense_syncs').delete().eq('error', T)
  const left = await sql(`select (select count(*) from finance_movements where dedupe_key like 'TEST-R72|%' or description like '%TEST-R72%')::int m,
    (select count(*) from paperless_expenses where dedupe_key like '%TEST-R72%' or supplier like '%TEST-R72%')::int e,
    (select count(*) from paperless_expense_syncs where error = '${T}')::int s,
    (select count(*) from supplier_aliases where merchant_norm like '[test-r72]%')::int a,
    (select count(*) from recon_notes where supplier_key like '[test-r72]%' or text like '%TEST-R72%')::int n,
    (select count(*) from recon_note_checks c where not exists (select 1 from recon_notes n where n.id = c.note_id))::int c,
    (select count(*) from movement_document_links l where not exists (select 1 from finance_movements m where m.id = l.movement_id))::int l,
    (select count(*) from recon_series_rules r where 'TEST' = 'TEST' and exists (select 1 from unnest(r.merchant_norms) x where x like '[test-r72]%'))::int r,
    (select count(*) from expense_recon_decisions d where d.movement_id is not null and not exists (select 1 from finance_movements m where m.id = d.movement_id))::int d,
    (select count(*) from expense_recon_months where month in ('2025-07','2025-08','2025-09','2025-10','2025-11'))::int mo`)
  console.log('left', JSON.stringify(left.body))
}
