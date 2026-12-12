// Repair 67 F2 (Oren 12/12/2026): "אגד · CANVA מתקדמים" was entered by mistake and must not be in the system.
// Deleted ONLY if it has no billing event, no Paperless link, no payment and no linked hours — through the existing
// delete path public.delete_transaction (the same RPC DeleteTransactionDialog calls), as the admin (auth.uid() = Oren's
// admin profile via request.jwt.claims, so the role check and the audit log are the normal ones). --dry = rolled back.
import { mkdirSync, writeFileSync } from 'node:fs'
import { sql, svc } from '../r66/lib.mjs'
const DRY = process.argv.includes('--dry')
const ID = 'b27403ef-edef-4294-a56f-b727132ebd90'
const tx = (await svc.from('transactions').select('*').eq('id', ID)).data
if (!tx.length) { console.log('already deleted — nothing to do'); process.exit(0) }
const ev = (await svc.from('billing_events').select('*').eq('transaction_id', ID)).data
const hrs = (await svc.from('hours_log').select('id').eq('billed_transaction_id', ID)).data
console.log('BEFORE', JSON.stringify({ deal: tx[0], events: ev, hours: hrs.length }, null, 1))
const blocked = ev.some((e) => e.invoice_number || e.receipt_number || e.payment_date || e.paperless_document_id || e.paperless_issue_status || e.status === 'paid' || e.status === 'billed')
if (ev.length || hrs.length || blocked) { console.log('NOT DELETED — the deal has billing events / hours; report to Oren'); process.exit(2) }
const admin = (await svc.from('profiles').select('id, full_name, role, status').eq('role', 'admin').eq('status', 'active').ilike('full_name', '%אורן%')).data
if (admin.length !== 1) throw new Error('admin profile not unique: ' + JSON.stringify(admin))
const claims = JSON.stringify({ sub: admin[0].id, role: 'authenticated' })
const t0 = new Date(Date.now() - 1000).toISOString()
const r = await sql(`begin;
select set_config('request.jwt.claims', '${claims}', true);
select set_config('request.jwt.claim.sub', '${admin[0].id}', true);
select public.delete_transaction('${ID}'::uuid) as result;
select count(*)::int as left_rows from public.transactions where id = '${ID}';
${DRY ? 'rollback' : 'commit'};`)
console.log(DRY ? 'DRY RUN (rolled back)' : 'COMMITTED', JSON.stringify(r.body))
const after = (await svc.from('transactions').select('id').eq('id', ID)).data
console.log('AFTER rows', after.length)
const audit = DRY ? [] : (await svc.from('audit_log').select('occurred_at, actor_name, table_name, action, row_label').eq('row_id', ID).gte('occurred_at', t0)).data
console.log('AUDIT', JSON.stringify(audit))
mkdirSync('scripts/r67/out', { recursive: true })
if (!DRY) writeFileSync('scripts/r67/out/data-F2.json', JSON.stringify({ before: { deal: tx[0], events: ev }, after: after.length, audit }, null, 1))
