// Repair 66 — real-data changes A (bank balance + credit line) and D (the ₪30,000 loan). Idempotent.
// Prints the affected rows before and after; the cashflow_* audit trigger (bhr_audit_row) logs each write.
import { mkdirSync, writeFileSync } from 'node:fs'
import { svc, sql } from './lib.mjs'
const must = (r) => { if (r.error) throw new Error(r.error.message); return r.data }
const snap = async () => ({
  balances: must(await svc.from('cashflow_bank_balances').select('*').order('as_of').order('created_at')),
  settings: must(await svc.from('cashflow_settings').select('*')),
  loan: must(await svc.from('cashflow_expenses').select('*').eq('tag', 'loan')),
})
const before = await snap()
console.log('BEFORE', JSON.stringify(before, null, 1))
const t0 = new Date().toISOString()

// A — the Mizrahi statement balance (keep the −47,500 row as history; newest as_of/created_at wins in latestBalance)
const BAL = { as_of: '2026-12-10', amount_agorot: -8726962, note: process.env.R66_BALANCE_NOTE ?? 'דף חשבון מזרחי 12/12/2026' }
if (!before.balances.some((b) => b.as_of === BAL.as_of && Number(b.amount_agorot) === BAL.amount_agorot)) {
  must(await svc.from('cashflow_bank_balances').insert({ ...BAL, created_by: before.balances[0]?.created_by ?? null }) // the admin who typed the first balance.select('id'))
}
// A — credit line ₪90,000
const s = before.settings[0]
if (Number(s.credit_limit_agorot) !== 9000000) must(await svc.from('cashflow_settings').update({ credit_limit_agorot: 9000000 }).eq('id', s.id).select('id'))

// D — the ₪30,000 loan received 18/11/2026: 3 × ₪10,000, Jan–Mar 2027, day 18 (estimated), no interest — AllJobs pattern
const LOAN = {
  name: 'החזר הלוואה ₪30,000 (התקבלה 18/11/2026)', category: 'business_fixed', amount_agorot: 3000000, includes_vat: false,
  frequency: 'installments', installments_count: 3, day_of_month: 18, start_month: '2027-01-01', end_month: null,
  review_note: 'מועד משוער — יעודכן מקליטת דף הבנק', active: true, tag: 'loan',
}
if (!before.loan.some((e) => e.name === LOAN.name)) must(await svc.from('cashflow_expenses').insert(LOAN).select('id'))

const after = await snap()
console.log('AFTER', JSON.stringify(after, null, 1))
const audit = await sql(`select table_name, action, row_label, actor_name, occurred_at, changes from audit_log where table_name like 'cashflow_%' and occurred_at >= now() - interval '30 minutes' order by occurred_at`)
console.log('AUDIT', JSON.stringify(audit.body, null, 1))
mkdirSync('scripts/r66/out', { recursive: true })
writeFileSync('scripts/r66/out/data-AD.json', JSON.stringify({ before, after, audit: audit.body }, null, 1))
