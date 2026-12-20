// Repair 83 §A — recompute the planned date (= recommended send date) of every OPEN גיוס placement event with THE
// engine rule (splitSendPlan via eventSendPlan). Open = not cancelled, no invoice number, no receipt number, no
// Paperless issue on record. Billed / paid / cancelled rows are history and never change.
// DRY by default; `--apply` writes in one transaction, audit actor "Repair 83 · תאריך שליחה מומלץ (אורן 20/12/2026)".
// Status follows the new date exactly like computeEventStatus: approved ∧ date ≤ today → to_bill, else pending.
import { writeFileSync, unlinkSync, mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
import { sql } from '../r76/lib.mjs'
const APPLY = process.argv.includes('--apply')
const ACTOR = 'Repair 83 · תאריך שליחה מומלץ (אורן 20/12/2026)'
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r83r-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const entry = resolve('src/lib/__r83r_entry.ts')
writeFileSync(entry, "export { eventSendPlan } from './sendDate'\nexport { isGiyusName } from './finance'\n")
const file = `${tmp}/r83r.bundle.mjs`
const stubPlugin = { name: 'stub-supabase', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
try { await build({ input: entry, resolve: { alias: { '@': resolve('src') } }, plugins: [stubPlugin], platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' }) } finally { unlinkSync(entry) }
const M = await import(pathToFileURL(file).href + '?t=' + Date.now())

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const r = await sql(`select t.id tid, t.client_name, t.custom_fields->>'position_number' pos,
    coalesce(nullif(trim(t.candidate_name),''), t.custom_fields->>'candidate_name', t.custom_fields->>'candidate_number') cand,
    t.work_start_date::text ws, t.warranty_end_date::text we, t.placement_status, (t.needs_approval is not true or t.approved_at is not null) appr,
    coalesce(st.name, t.service_type) svc, c.payment_split_json split, c.warranty_days wd,
    (select json_agg(json_build_object('event_index', x.event_index, 'description', x.description, 'advance_applied', x.advance_applied, 'status', x.status)) from billing_events x where x.transaction_id = t.id) sibs,
    e.id eid, e.event_index, e.description, e.advance_applied, e.status, e.billing_date::text bd
  from billing_events e join transactions t on t.id = e.transaction_id
  left join clients c on c.id = t.client_id left join service_types st on st.id = t.service_type_id
  where t.kind = 'service' and coalesce(st.name, t.service_type) = 'גיוס'
    and e.status in ('pending','to_bill') and e.invoice_number is null and e.receipt_number is null
    and e.paperless_issue_status is null and e.paperless_receipt_status is null
  order by t.client_name, e.event_index`)
if (r.status >= 300) throw new Error(JSON.stringify(r.body))
const rows = r.body
console.log(`open גיוס events: ${rows.length} (today ${today})`)
const moves = []
for (const x of rows) {
  if (x.placement_status === 'not_completed') continue // Repair 40 D6: a fallen deal's events are never regenerated
  const plan = M.eventSendPlan(x, x.sibs ?? [], { work_start_date: x.ws, warranty_end_date: x.we }, x.split, x.wd, M.isGiyusName(x.svc))
  if (!plan || plan.date === x.bd) continue
  const status = x.appr && plan.date <= today ? 'to_bill' : 'pending'
  moves.push({ ...x, newDate: plan.date, newStatus: status, basis: plan.basis, clamped: plan.clamped })
}
console.log(`events whose planned date changes: ${moves.length}`)
for (const m of moves) console.log(`  משרה ${m.pos ?? '—'} · ${m.client_name} · ${m.cand ?? '—'} · ${m.description} · ${m.bd} → ${m.newDate}${m.clamped ? ' (הוקדם — נקבע לפי התשלום הראשון/תחילת העבודה)' : ''} · תום אחריות ${m.we ?? '—'} · ${m.status} → ${m.newStatus}`)
mkdirSync('scripts/r83/out', { recursive: true })
writeFileSync('scripts/r83/out/recompute.json', JSON.stringify({ today, open: rows.length, moves }, null, 1))
if (!APPLY || moves.length === 0) console.log(APPLY ? 'nothing to apply' : 'DRY RUN — nothing written')
else await applyMoves()
async function applyMoves() {
const q = (s) => String(s).replace(/'/g, "''")
const stmts = [`select set_config('bhr.audit_actor_name', '${q(ACTOR)}', true)`,
  ...moves.map((m) => `update public.billing_events set billing_date = '${m.newDate}', status = '${m.newStatus}'
    where id = '${m.eid}' and status in ('pending','to_bill') and invoice_number is null and receipt_number is null and paperless_issue_status is null and billing_date = '${m.bd}'`)]
const w = await sql(`begin;\n${stmts.join(';\n')};\ncommit;`)
if (w.status >= 300) throw new Error(JSON.stringify(w.body))
console.log(`APPLIED ${moves.length}`)
}
