// node scripts/r86/seed-data.mjs create|delete — synthetic [TEST-R86] rows for the live QA, 01-02/2025 (no real data there, and
// before the sync window, so a real sync could never touch them): 3 Paperless documents (matched to a payment of the month before /
// suggested / no payment), 2 card charges, one old sync run that covers the two months. delete removes them and verifies 0 left.
import { svc, sql, state, saveState, TAG } from './lib.mjs'
const must = (r) => { if (r.error) throw new Error(r.error.message); return r.data }
if (process.argv[2] === 'create') {
  const mv = (k, d, amount, name) => ({ source: 'max', account_ref: '9086', txn_date: d, charge_date: '2025-03-10', description: `${TAG} ${name}`, merchant_norm: `[test-r86] ${name}`, amount, kind: 'spend', category_id: null, dedupe_key: `TEST-R86|${k}` })
  const m = must(await svc.from('finance_movements').insert([mv('paid', '2025-01-31', '236.00', 'אופיס דיפו'), mv('sug', '2025-02-12', '500.00', 'מפעל הדפוס')]).select('id, dedupe_key'))
  const ex = (k, d, total, supplier) => ({ source: 'api', paperless_doc_id: `TEST-R86-${k}`, period: d.slice(0, 7), doc_date: d, supplier, supplier_ref: `test-r86-${k}`, doc_number: `T86-${k}`, account_name: `משרדיות ${TAG}`, amount_total: total, vat: '0.00', amount_ex_vat: total, dedupe_key: `api|TEST-R86-${k}` })
  const e = must(await svc.from('paperless_expenses').insert([ex('paid', '2025-02-01', '236.00', 'אופיס דיפו'), ex('sug', '2025-02-11', '550.00', 'מפעל הדפוס'), ex('nopay', '2025-01-09', '999.00', 'זכוכית ומראות')]).select('id, paperless_doc_id'))
  must(await svc.from('paperless_expense_syncs').insert({ started_at: '2025-03-01T08:00:00Z', finished_at: '2025-03-01T08:00:05Z', status: 'ok', window_from: '2025-01-01', window_to: '2025-02-28', fetched: 3, inserted: 3, updated: 0, removed: 0, error: TAG }))
  saveState({ ...state(), movs: Object.fromEntries(m.map((x) => [x.dedupe_key.split('|')[1], x.id])), exps: Object.fromEntries(e.map((x) => [x.paperless_doc_id.slice(9), x.id])) })
  console.log('created', JSON.stringify({ movs: state().movs, exps: state().exps }))
} else {
  must(await svc.from('finance_movements').delete().like('dedupe_key', 'TEST-R86|%'))
  must(await svc.from('paperless_expenses').delete().like('dedupe_key', 'api|TEST-R86-%'))
  must(await svc.from('paperless_expense_syncs').delete().eq('error', TAG))
  const ids = Object.values(state().users ?? {}).map((u) => `'${u.id}'`).join(',')
  if (ids) await sql(`delete from recon_user_prefs where profile_id in (${ids})`)
  console.log('left', JSON.stringify((await sql(`select (select count(*) from finance_movements where dedupe_key like 'TEST-R86%')::int m, (select count(*) from paperless_expenses where dedupe_key like '%TEST-R86%')::int e,
    (select count(*) from paperless_expense_syncs where error='${TAG}')::int s, (select count(*) from entry_checks c where not exists (select 1 from paperless_expenses p where p.id=c.paperless_expense_id))::int c`)).body))
}
