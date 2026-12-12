// node scripts/r70/seed-data.mjs create|delete — synthetic [TEST-R70] rows in 03/2025 (no real data in that month):
// 5 charges without a Paperless document + ONE old sync run covering 2025-03 (the month is "covered" → they are "missing").
// delete removes them + every candidate / forward / outbox / run they produced and verifies 0 left.
import { svc, sql } from './lib.mjs'
const cmd = process.argv[2]
const T = '[TEST-R70]'
if (cmd === 'create') {
  const mv = (k, d, a, desc, mn, src = 'max', ref = '9070', fx = null) => ({ source: src, account_ref: ref, txn_date: d, charge_date: src === 'bank' ? d : '2025-04-10', description: desc, merchant_norm: mn, amount: a, kind: 'spend', category_id: null, dedupe_key: `TEST-R70|${k}`, ...(fx ? { original_amount: fx[0], original_currency: fx[1] } : {}) })
  const r1 = await svc.from('finance_movements').insert([
    mv('t1', '2025-03-10', '335.47', 'ANTHROPIC CLAUDE SUB', 'test-r70 zyxanthro claude sub', 'max', '9070', ['90.00', 'USD']),
    mv('t2', '2025-03-25', '207.00', 'ANTHROPIC CLAUDE TEAM', 'test-r70 zyxanthro claude team', 'max', '9070', ['55.00', 'USD']),
    mv('t3', '2025-03-12', '160.49', 'הוט זיקסטל', 'test-r70 זיקסטל', 'max'),
    mv('t4', '2025-03-14', '69.00', 'מסעדת זיקס', 'test-r70 מסעדת זיקס', 'cal', '9071'),
    mv('t5', '2025-03-20', '1500.00', 'העברה באינטרנט', 'העברה באינטרנט', 'bank', '0000'),
  ]).select('id')
  console.log('movements', r1.error?.message ?? r1.data.length)
  const r3 = await svc.from('paperless_expense_syncs').insert({ started_at: '2025-04-01T08:00:00Z', finished_at: '2025-04-01T08:00:05Z', status: 'ok', window_from: '2025-03-01', window_to: '2025-03-31', fetched: 0, inserted: 0, updated: 0, removed: 0, error: T })
  console.log('sync', r3.error?.message ?? 'ok')
} else {
  const ids = ((await svc.from('finance_movements').select('id').like('dedupe_key', 'TEST-R70|%')).data ?? []).map((x) => x.id)
  if (ids.length) {
    await svc.from('invoice_forwards').delete().in('movement_id', ids)
    await svc.from('invoice_candidates').delete().in('movement_id', ids)
  }
  await svc.from('invoice_mail_outbox').delete().in('month', ['2025-02', '2025-03'])
  await svc.from('invoice_mail_runs').delete().in('month', ['2025-02', '2025-03'])
  await svc.from('finance_movements').delete().like('dedupe_key', 'TEST-R70|%')
  await svc.from('paperless_expense_syncs').delete().eq('error', T)
  const left = await sql(`select (select count(*) from finance_movements where dedupe_key like 'TEST-R70|%')::int m,
    (select count(*) from paperless_expense_syncs where error = '${T}')::int s,
    (select count(*) from invoice_candidates where month = '2025-03')::int c,
    (select count(*) from invoice_forwards f where not exists (select 1 from finance_movements m where m.id = f.movement_id))::int f,
    (select count(*) from invoice_mail_outbox where month in ('2025-02','2025-03'))::int o,
    (select count(*) from invoice_mail_runs where month in ('2025-02','2025-03'))::int r`)
  console.log('left', JSON.stringify(left.body))
}
