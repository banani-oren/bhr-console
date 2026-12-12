// Repair 68 — the INITIAL real import: the SAME parser as finance-sync, over the locally synced SharePoint folder (READ-ONLY there).
//   node scripts/r68/import-local.mjs           → dry run (prints the summary, writes nothing)
//   node scripts/r68/import-local.mjs --apply   → inserts movements (dedupe_key ON CONFLICT DO NOTHING), a sync run, file rows,
//                                                and the newest bank balance as a cashflow_bank_balances row if newer than the latest.
// Prints a summary only — never an account number, never a full card number.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { env, REF } from '../paperless-probe/_env.mjs'
import { F, FOLDER, parseFolder } from './fin.mjs'
const apply = process.argv.includes('--apply')
const svc = createClient(`https://${REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const must = (r, what) => { if (r.error) throw new Error(what + ': ' + r.error.message); return r.data }
const settings = must(await svc.from('finance_sync_settings').select('*').single(), 'settings')
if (!settings.business_account_suffix) throw new Error('finance_sync_settings.business_account_suffix is empty — run apply-data.mjs first')
const cats = must(await svc.from('finance_categories').select('id,name'), 'categories')
const unassigned = cats.find((c) => c.name === F.UNASSIGNED).id
const rules = must(await svc.from('finance_category_rules').select('*'), 'rules')
const files = parseFolder({ businessAccountSuffix: settings.business_account_suffix, privateCards: settings.private_cards })
const res = F.buildImport(files.map((f) => ({ path: f.rel, parsed: f.parsed })), rules, unassigned)
const perSource = {}
for (const f of files) { const k = (f.parsed.source ?? 'other') + ':' + f.parsed.status; perSource[k] = (perSource[k] ?? 0) + 1 }
console.log('files per source:', JSON.stringify(perSource))
console.log('stats:', JSON.stringify(res.stats))
console.log('balance in the newest bank file:', res.balance ? `${res.balance.as_of} ${F.agorotToDecimal(res.balance.amount_agorot)}` : 'none')
if (!apply) { console.log('DRY RUN — nothing written'); process.exit(0) }

const run = must(await svc.from('finance_sync_runs').insert({ trigger: 'local', files_seen: res.stats.files_seen }).select('id').single(), 'run')
let inserted = 0
for (let i = 0; i < res.rows.length; i += 500) {
  const chunk = res.rows.slice(i, i + 500).map((r) => ({ ...r, sync_run_id: run.id }))
  const got = must(await svc.from('finance_movements').upsert(chunk, { onConflict: 'dedupe_key', ignoreDuplicates: true }).select('id'), 'insert')
  inserted += got.length
}
const sha = (rel) => createHash('sha1').update(readFileSync(FOLDER + '/' + rel)).digest('hex')
must(await svc.from('finance_sync_files').upsert(res.files.map((f) => ({ path: f.path, sha1: sha(f.path), status: f.status, rows: f.rows, last_run_id: run.id, updated_at: new Date().toISOString() }))), 'files')
let balanceRow = 'not newer'
if (res.balance) {
  const latest = must(await svc.from('cashflow_bank_balances').select('as_of').order('as_of', { ascending: false }).limit(1), 'latest')[0]
  if (!latest || res.balance.as_of > latest.as_of) {
    must(await svc.from('cashflow_bank_balances').insert({ as_of: res.balance.as_of, amount_agorot: res.balance.amount_agorot, note: `סנכרון דף חשבון (Repair 68) · ${res.balance.as_of.split('-').reverse().join('/')}`, created_by: null }), 'balance')
    balanceRow = 'inserted ' + res.balance.as_of
  }
}
must(await svc.from('finance_sync_runs').update({
  finished_at: new Date().toISOString(), files_imported: res.stats.files_ok, files_skipped: { ...res.stats.skipped, private_rows: res.stats.private_rows },
  rows_inserted: inserted, rows_duplicate: res.stats.rows_duplicate_in_files + (res.rows.length - inserted),
}).eq('id', run.id), 'run update')
must(await svc.from('finance_sync_settings').update({ last_synced_at: new Date().toISOString() }).eq('singleton', true), 'settings')
console.log(`APPLIED — run ${run.id.slice(0, 8)}: inserted ${inserted}, already in DB ${res.rows.length - inserted}, balance ${balanceRow}`)
