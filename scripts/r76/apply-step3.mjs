// Repair 76 Step 3 — contguard "VP marketing" (explicitly requested by Oren 13/12/2026; the ONLY real record changed).
// node scripts/r76/apply-step3.mjs [--apply]   (default = DRY: everything inside a rolled-back transaction). Idempotent.
//  deal: start / close / warranty cleared (+ closing month/year, legacy custom_fields.sign_date). Opening 10/12/2026,
//        salary 45,000, 120%, advance ₪5,000, status active, no candidate — asserted, not changed.
//  events: the 30% ₪14,700 + 70% ₪34,300 rows — verified: no invoice number, no Paperless status, no receipt, no
//        e-mail log — removed exactly as save_transaction_with_events removes un-issued rows. Any document → STOP.
//  the advance event: asserted byte-identical before / after. NEVER touches Paperless, never e-mails.
import { mkdirSync, writeFileSync } from 'node:fs'
import { sql, svc } from '../r74/lib.mjs'
const APPLY = process.argv.includes('--apply')
const ACTOR = 'Repair 76 · אין מועמד → אין אירועי השמה · contguard VP marketing (אורן 13/12/2026)'
const { data: cl } = await svc.from('clients').select('id, name').ilike('name', 'contguard')
if (cl?.length !== 1) throw new Error('contguard client not unique: ' + JSON.stringify(cl))
const { data: found } = await svc.from('transactions').select('id').eq('client_id', cl[0].id).ilike('position_name', 'VP marketing%')
if (found?.length !== 1) throw new Error('VP marketing deal not unique: ' + JSON.stringify(found))
const ID = found[0].id
const snap = async () => {
  const t = (await svc.from('transactions').select('*').eq('id', ID).single()).data
  const ev = (await svc.from('billing_events').select('*').eq('transaction_id', ID).order('event_index')).data
  const mails = (await svc.from('billing_event_emails').select('*').in('billing_event_id', ev.map((e) => e.id))).data ?? []
  return { ...t, events: ev, emails: mails }
}
const before = await snap()
console.log('DEAL ID', ID)
console.log('BEFORE', JSON.stringify(before, null, 1))
// assertions on the deal
const must = (ok, msg) => { if (!ok) throw new Error('STOP — ' + msg) }
must(before.entry_date === '2026-12-10', 'opening date is not 10/12/2026')
must(Number(before.salary) === 45000 && Number(before.commission_percent) === 120, 'salary / % changed')
must(Number(before.custom_fields?.advance_amount) === 5000 && before.custom_fields?.advance_type === 'fixed', 'advance is not fixed ₪5,000')
must(before.placement_status === 'active', 'status is not active')
must(!(before.candidate_name ?? '').trim() && !String(before.custom_fields?.candidate_number ?? '').trim(), 'the deal HAS a candidate')
const adv = before.events.filter((e) => Number(e.advance_applied) > 0)
must(adv.length === 1, 'expected exactly one advance event')
const placement = before.events.filter((e) => !(Number(e.advance_applied) > 0))
for (const e of placement) {
  must(e.status === 'pending' || e.status === 'to_bill', `event ${e.event_index} is ${e.status}`)
  must(!e.invoice_number && !e.invoice_date && !e.receipt_number && !e.payment_date, `event ${e.event_index} has a document number / date`)
  must(!e.paperless_issue_status && !e.paperless_receipt_status && !e.paperless_document_id && !e.paperless_pdf_path, `event ${e.event_index} has a Paperless status`)
  must(!before.emails.some((m) => m.billing_event_id === e.id), `event ${e.event_index} has an e-mail log`)
}
console.log('VERIFIED: placement events without invoice / Paperless / receipt / e-mail log:', placement.map((e) => [e.event_index, e.description, e.amount, e.status]))
const q = (s) => String(s).replace(/'/g, "''")
const cf = { ...(before.custom_fields ?? {}), sign_date: null }
const stmts = [
  `select set_config('bhr.audit_actor_name', '${q(ACTOR)}', true)`,
  `update public.transactions set work_start_date = null, close_date = null, closing_month = null, closing_year = null, warranty_end_date = null,
     custom_fields = '${q(JSON.stringify(cf))}'::jsonb
   where id = '${ID}' and placement_status = 'active' and coalesce(trim(candidate_name), '') = ''`,
]
if (placement.length) stmts.push(`delete from public.billing_events where id in (${placement.map((e) => `'${e.id}'`).join(',')})
   and status in ('pending','to_bill') and invoice_number is null and receipt_number is null and paperless_issue_status is null and coalesce(advance_applied,0) = 0`)
const t0 = new Date(Date.now() - 1000).toISOString()
const r = await sql(`begin;\n${stmts.join(';\n')};\n${APPLY ? 'commit' : 'rollback'};`)
if (r.status >= 300) throw new Error(JSON.stringify(r.body))
console.log(APPLY ? 'APPLIED' : 'DRY RUN (rolled back)')
const after = await snap()
console.log('AFTER', JSON.stringify(after, null, 1))
const advAfter = after.events.find((e) => e.id === adv[0].id)
console.log('ADVANCE BYTE-IDENTICAL:', JSON.stringify(adv[0]) === JSON.stringify(advAfter))
console.log('ADVANCE E-MAIL LOG IDENTICAL:', JSON.stringify(before.emails.filter((m) => m.billing_event_id === adv[0].id)) === JSON.stringify(after.emails.filter((m) => m.billing_event_id === adv[0].id)))
const audit = APPLY ? (await sql(`select table_name, action, row_label, actor_name, occurred_at, changes from audit_log where occurred_at >= '${t0}' and (row_id = '${ID}' or parent_id = '${ID}') order by id`)).body : []
console.log('AUDIT', JSON.stringify(audit, null, 1))
mkdirSync('scripts/r76/out', { recursive: true })
if (APPLY) writeFileSync('scripts/r76/out/step3.json', JSON.stringify({ before, after, audit }, null, 1))
