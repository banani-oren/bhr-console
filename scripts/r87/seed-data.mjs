// node scripts/r87/seed-data.mjs create|delete — synthetic [TEST-R87] rows of 09/2025 for the live UI QA (no real row joins them).
import { svc, sql, state, saveState } from './lib.mjs'
const T = '[TEST-R87]'
export const SUP = { tami: 'תמי 4 בדיקה', one: 'ספק אחד', area: 'ספק אזור אישי', form: 'ספק טופס', none: 'ספק ללא כתובת', err: 'ספק תקלה', auto: 'ספק אוטומטי', portal: 'APPLE.COM/BILL' }
if (process.argv[2] === 'create') {
  const row = (k, d, a, x = '') => ({ source: 'max', account_ref: '9087', txn_date: d, charge_date: d, description: `${T} ${SUP[k]}`, merchant_norm: `[test-r87] ${k}`, amount: a, kind: 'spend', dedupe_key: `TEST-R87|${k}${x}` })
  const r = await svc.from('finance_movements').insert([...Object.keys(SUP).map((k, i) => row(k, '2025-09-1' + i, '14' + i + '.00')), row('tami', '2025-09-25', '140.00', '2')]).select('id, dedupe_key')
  if (r.error) throw new Error(r.error.message)
  saveState({ ...state(), movs: Object.fromEntries(r.data.map((x) => [x.dedupe_key.split('|')[1], x.id])) }); console.log('created', r.data.length)
} else if (process.argv[2] === 'delete') {
  const ids = ((await svc.from('finance_movements').select('id').like('dedupe_key', 'TEST-R87|%')).data ?? []).map((x) => x.id)
  if (ids.length) await svc.from('expense_recon_decisions').delete().in('movement_id', ids)
  await svc.from('invoice_requests').delete().like('supplier_key', '[test-r87]%'); await svc.from('supplier_contacts').delete().like('supplier_key', '[test-r87]%')
  await svc.from('finance_movements').delete().like('dedupe_key', 'TEST-R87|%')
  console.log('left', JSON.stringify((await sql(`select (select count(*) from finance_movements where dedupe_key like 'TEST-R87%' or description like '%TEST-R87%')::int m, (select count(*) from supplier_contacts where supplier_key like '[test-r87]%')::int c, (select count(*) from invoice_requests where supplier_key like '[test-r87]%')::int q, (select count(*) from expense_recon_decisions d where d.movement_id is not null and not exists (select 1 from finance_movements m where m.id = d.movement_id))::int d`)).body))
}
