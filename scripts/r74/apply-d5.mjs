// Repair 74 D5 — fix Oren's real deal contguard · "VP marketing" (explicitly requested, 13/12/2026). The ONLY real record
// changed. node scripts/r74/apply-d5.mjs [--dry]   (--dry = everything inside a rolled-back transaction). Idempotent.
//  deal: salary 45,000 (fee 54,000 @120%), advance fixed ₪5,000 (custom_fields), opening 10/12/2026, start / close /
//        warranty cleared, status active, no candidate.
//  events: the two ₪0 placement rows (no invoice, no Paperless status, no receipt — verified first) are removed exactly
//        as save_transaction_with_events removes open rows when the start date is cleared; the advance is created:
//        index 1, ₪5,000, "גיוס · מקדמה", billing_date 10/12/2026, to_bill, advance_applied 5,000.
//  NEVER touches Paperless. Every write runs with bhr.audit_actor_name set (auth.uid() is null here).
import { mkdirSync, writeFileSync } from 'node:fs'
import { sql, svc } from './lib.mjs'
const DRY = process.argv.includes('--dry')
const ACTOR = 'Repair 74 · עסקת מקדמה contguard VP marketing (אורן 13/12/2026)'
const OPEN = '2026-12-10'
const { data: cl } = await svc.from('clients').select('id, name').ilike('name', 'contguard')
if (cl?.length !== 1) throw new Error('contguard client not unique: ' + JSON.stringify(cl))
const { data: found } = await svc.from('transactions').select('id, position_name, entry_date, service_lead').eq('client_id', cl[0].id).ilike('position_name', 'VP marketing%')
if (found?.length !== 1) throw new Error('VP marketing deal not unique: ' + JSON.stringify(found))
const ID = found[0].id
const OPS = (await svc.from('transactions').select('id').eq('client_id', cl[0].id).ilike('position_name', 'VP Operations%')).data.map((r) => r.id)
console.log('DEAL ID', ID, JSON.stringify(found[0]), '· VP Operations ids', OPS)
const snap = async (ids) => {
  const tx = (await svc.from('transactions').select('*').in('id', ids)).data
  const ev = (await svc.from('billing_events').select('*').in('transaction_id', ids).order('event_index')).data
  return tx.map((t) => ({ ...t, events: ev.filter((e) => e.transaction_id === t.id) }))
}
const before = (await snap([ID]))[0]
const opsBefore = await snap(OPS)
console.log('BEFORE', JSON.stringify(before, null, 1))
const q = (s) => String(s).replace(/'/g, "''")
const advanceExists = before.events.some((e) => Number(e.advance_applied) > 0 && e.status !== 'cancelled')
const open = before.events.filter((e) => e.status === 'pending' || e.status === 'to_bill')
for (const e of open) {
  if (e.invoice_number || e.receipt_number || e.paperless_issue_status || e.paperless_receipt_status || e.invoice_date || e.payment_date) throw new Error('event carries a document — refusing: ' + e.id)
}
const toRemove = open.filter((e) => !(Number(e.advance_applied) > 0))
const others = before.events.filter((e) => !open.includes(e))
if (others.length) throw new Error('unexpected billed/paid/cancelled events — refusing: ' + JSON.stringify(others.map((e) => e.id)))
const cf = { ...(before.custom_fields ?? {}), salary: 45000, commission_percent: 120, net_invoice_amount: 54000, commission_amount: 54000, advance_type: 'fixed', advance_amount: 5000, sign_date: null }
const stmts = [
  `select set_config('bhr.audit_actor_name', '${q(ACTOR)}', true)`,
  `update public.transactions set salary = 45000, commission_percent = 120, net_invoice_amount = 54000, commission_amount = 54000,
     entry_date = '${OPEN}', billing_month = 12, billing_year = 2026,
     work_start_date = null, close_date = null, closing_month = null, closing_year = null, warranty_end_date = null,
     custom_fields = '${q(JSON.stringify(cf))}'::jsonb
   where id = '${ID}' and placement_status = 'active' and coalesce(candidate_name, '') = ''`,
]
if (toRemove.length) stmts.push(`delete from public.billing_events where id in (${toRemove.map((e) => `'${e.id}'`).join(',')}) and status in ('pending','to_bill') and invoice_number is null and receipt_number is null and paperless_issue_status is null`)
if (!advanceExists) stmts.push(`insert into public.billing_events (transaction_id, event_index, amount, description, billing_date, status, invoice_number, payment_date, receipt_number, advance_applied, supplier_amount)
   values ('${ID}', 1, 5000, 'גיוס · מקדמה', '${OPEN}', 'to_bill', null, null, null, 5000, 0)`)
stmts.push(`select t.salary, t.net_invoice_amount, t.entry_date, t.close_date, t.work_start_date, t.warranty_end_date, t.custom_fields->>'advance_type' as adv_type,
   (select json_agg(json_build_object('i', e.event_index, 'amount', e.amount, 'status', e.status, 'date', e.billing_date, 'adv', e.advance_applied) order by e.event_index) from public.billing_events e where e.transaction_id = t.id) as events
   from public.transactions t where t.id = '${ID}'`)
const t0 = new Date(Date.now() - 1000).toISOString()
const r = await sql(`begin;\n${stmts.join(';\n')};\n${DRY ? 'rollback' : 'commit'};`)
if (r.status >= 300) throw new Error(JSON.stringify(r.body))
console.log(DRY ? 'DRY RUN (rolled back)' : 'APPLIED', JSON.stringify(r.body).slice(0, 300))
const after = (await snap([ID]))[0]
console.log('AFTER', JSON.stringify(after, null, 1))
const opsAfter = await snap(OPS)
console.log('VP OPERATIONS UNTOUCHED:', JSON.stringify(opsBefore) === JSON.stringify(opsAfter))
console.log('VP OPERATIONS modelling:', JSON.stringify(opsAfter.map((t) => ({ entry: t.entry_date, close: t.close_date, start: t.work_start_date, warranty: t.warranty_end_date, salary: t.salary, net: t.net_invoice_amount, events: t.events.map((e) => [e.event_index, e.amount, e.status, e.invoice_number]) }))))
const audit = DRY ? [] : (await sql(`select table_name, action, row_label, actor_name, occurred_at, changes from audit_log where occurred_at >= '${t0}' and (row_id = '${ID}' or parent_id = '${ID}') order by id`)).body
console.log('AUDIT', JSON.stringify(audit, null, 1))
mkdirSync('scripts/r74/out', { recursive: true })
if (!DRY) writeFileSync('scripts/r74/out/d5.json', JSON.stringify({ before, after, audit, opsBefore, opsAfter }, null, 1))
