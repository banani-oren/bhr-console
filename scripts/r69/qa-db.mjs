// Repair 69 QA — DB: RLS by role over REST with real JWTs (admin · מנהלה · recruiter · anon), constraints, the decision
// guard, audit, and the deployed paperless-expenses gates (action 'status' only — never 'sync', no Paperless call).
// Needs: seed.mjs create + seed-data.mjs create. Touches only [TEST-R69] rows.
import { svc, anon, sql, signIn, check, summary, URL_, env } from './lib.mjs'
const TABLES = ['paperless_expenses', 'paperless_expense_syncs', 'supplier_aliases', 'expense_recon_decisions', 'expense_recon_months']
const mv = (await svc.from('finance_movements').select('id, description').like('dedupe_key', 'TEST-R69|%')).data
const ex = (await svc.from('paperless_expenses').select('id, doc_number').like('dedupe_key', 'api|TEST-R69-%')).data
const M = Object.fromEntries(mv.map((m) => [m.description.replace('[TEST-R69] ', ''), m.id]))
const E = Object.fromEntries(ex.map((e) => [e.doc_number, e.id]))
check('seed present (5 movements, 4 docs)', mv.length === 5 && ex.length === 4)

// schema
const cols = await sql(`select table_name, count(*)::int n from information_schema.columns where table_schema='public' and table_name = any(array['${TABLES.join("','")}']) group by 1`)
check('5 tables exist', cols.body.length === 5, JSON.stringify(cols.body))
const rls = await sql(`select relname, relrowsecurity from pg_class where relname = any(array['${TABLES.join("','")}'])`)
check('RLS on for all 5', rls.body.every((r) => r.relrowsecurity))

// admin
const A = await signIn('admin')
for (const t of TABLES) { const r = await A.client.from(t).select('id').limit(1); check(`admin reads ${t}`, !r.error, r.error?.message) }
const pe = await A.client.from('paperless_expenses').select('id').like('dedupe_key', 'api|TEST-R69-%')
check('admin sees the 4 test docs', pe.data?.length === 4)
const peW = await A.client.from('paperless_expenses').update({ supplier: 'x' }).eq('id', E.Te1).select()
check('admin can NOT write paperless_expenses (read-only, edge fn only)', !!peW.error || peW.data.length === 0, peW.error?.message)
const syW = await A.client.from('paperless_expense_syncs').insert({ status: 'ok' })
check('admin can NOT write paperless_expense_syncs', !!syW.error)
const d1 = await A.client.from('expense_recon_decisions').insert({ movement_id: M['מסעדה'], decision: 'private' }).select().single()
check('admin inserts a decision', !d1.error && d1.data.created_by === A.id, d1.error?.message)
const noReason = await A.client.from('expense_recon_decisions').insert({ movement_id: M['מסעדה'], decision: 'no_invoice', reason: '  ' })
check('no_invoice without a reason refused', !!noReason.error)
const badTarget = await A.client.from('expense_recon_decisions').insert({ paperless_expense_id: E.Te3, decision: 'private' })
check('private without a movement refused (target CHECK)', !!badTarget.error)
const badTarget2 = await A.client.from('expense_recon_decisions').insert({ movement_id: M['מסעדה'], decision: 'cash' })
check('cash on a movement refused (reverse-list decision)', !!badTarget2.error)
const edit = await A.client.from('expense_recon_decisions').update({ decision: 'uploaded' }).eq('id', d1.data.id).select()
check('editing a decision refused by the guard', !!edit.error && /ניתן רק לבטל/.test(edit.error.message), edit.error?.message)
const rev = await A.client.from('expense_recon_decisions').update({ revoked_at: new Date().toISOString() }).eq('id', d1.data.id).select().single()
check('revoking works once, revoked_by = admin', !rev.error && rev.data.revoked_by === A.id, rev.error?.message)
const rev2 = await A.client.from('expense_recon_decisions').update({ revoked_at: new Date().toISOString() }).eq('id', d1.data.id).select()
check('revoking twice refused', !!rev2.error && /כבר בוטלה/.test(rev2.error.message))
const del = await A.client.from('expense_recon_decisions').delete().eq('id', d1.data.id).select()
check('admin can NOT delete a decision (append-only)', !!del.error || del.data.length === 0)
const al = await A.client.from('supplier_aliases').insert({ merchant_norm: '[test-r69] קפה גרג', supplier_key: 'test-r69-e2', supplier_name: 'ספק אחר' }).select().single()
check('admin inserts an alias', !al.error, al.error?.message)
const alDup = await A.client.from('supplier_aliases').insert({ merchant_norm: '[test-r69] קפה גרג', supplier_key: 'test-r69-e2' })
check('duplicate alias refused (unique)', !!alDup.error)
const alDel = await A.client.from('supplier_aliases').delete().eq('id', al.data.id).select()
check('admin deletes an alias', !alDel.error && alDel.data.length === 1)
const mo = await A.client.from('expense_recon_months').upsert({ month: '2025-03', snapshot: { test: 1 } }, { onConflict: 'month' }).select().single()
const mo2 = await A.client.from('expense_recon_months').upsert({ month: '2025-03', snapshot: { test: 2 } }, { onConflict: 'month' }).select().single()
check('month snapshot upsert (one row per month, updated_at moves)', !mo.error && !mo2.error && mo2.data.id === mo.data.id && mo2.data.snapshot.test === 2 && mo2.data.updated_at >= mo.data.updated_at, mo.error?.message ?? mo2.error?.message)
const badMonth = await A.client.from('expense_recon_months').insert({ month: '2025-3', snapshot: {} })
check('bad month format refused', !!badMonth.error)

// audit
const au = await sql(`select table_name, action, row_label, actor_name from audit_log where row_id in ('${d1.data.id}', '${al.data.id}', '${mo.data.id}') order by id`)
check('audit: decision insert + revoke, alias insert + delete, month insert + update', au.body.length >= 6, JSON.stringify(au.body.map((x) => `${x.table_name}:${x.action}`)))
check('audit labels Hebrew, actor = the admin', au.body.every((x) => x.row_label && /TEST-R69/.test(x.actor_name ?? '')), JSON.stringify(au.body.map((x) => x.row_label)))

// מנהלה + recruiter + anon
for (const role of ['administration', 'recruiter']) {
  const U = await signIn(role)
  for (const t of TABLES) { const r = await U.client.from(t).select('id').limit(5); check(`${role} reads 0 rows of ${t}`, !r.error ? r.data.length === 0 : true, r.error?.message ?? '') }
  const w = await U.client.from('expense_recon_decisions').insert({ movement_id: M['מסעדה'], decision: 'private' })
  check(`${role} can NOT insert a decision`, !!w.error)
  const w2 = await U.client.from('supplier_aliases').insert({ merchant_norm: '[test-r69] x', supplier_key: 'y' })
  check(`${role} can NOT insert an alias`, !!w2.error)
  const w3 = await U.client.from('expense_recon_months').insert({ month: '2025-02', snapshot: {} })
  check(`${role} can NOT close a month`, !!w3.error)
  const f = await fetch(`${URL_}/functions/v1/paperless-expenses`, { method: 'POST', headers: { Authorization: `Bearer ${U.token}`, apikey: env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'status' }) })
  check(`${role}: paperless-expenses → 403`, f.status === 403, String(f.status))
}
const an = anon()
for (const t of TABLES) { const r = await an.from(t).select('id').limit(1); check(`anon cannot read ${t}`, !!r.error || r.data.length === 0) }
const fa = await fetch(`${URL_}/functions/v1/paperless-expenses`, { method: 'POST', headers: { apikey: env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: '{"action":"status"}' })
check('anon: paperless-expenses → 401', fa.status === 401, String(fa.status))
const fs = await fetch(`${URL_}/functions/v1/paperless-expenses`, { method: 'POST', headers: { Authorization: `Bearer ${A.token}`, apikey: env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: '{"action":"status"}' })
const js = await fs.json()
check('admin: status → ok + last run (no Paperless call)', fs.status === 200 && js.ok && !!js.last, JSON.stringify(js).slice(0, 160))

// clean what this script made (the decision row stays revoked; it cascades with the seed)
await svc.from('expense_recon_months').delete().eq('month', '2025-03')
summary()
