// Repair 71 — one-time backfill over the local FINANCE folder (READ-ONLY there), with the SAME parser as finance-sync:
//   (1) finance_sync_settings.private_account_suffix from env R71_PRIVATE_SUFFIX (never in code),
//   (2) the new detail columns (value_date, reference, balance_after, txn_type, provider_note, fx_rate, pay_method) on rows
//       already in finance_movements, matched by dedupe_key (the key is unchanged),
//   (3) private_credit_fingerprints from the private statement (credits: date, amount, אסמכתא — nothing else).
//   node scripts/r71/backfill.mjs            → dry run (counts only)
//   node scripts/r71/backfill.mjs --apply    → writes
// Prints counts only — never an account number, a description of the private account or an amount from it.
import { createClient } from '@supabase/supabase-js'
import { env, REF, sql } from '../paperless-probe/_env.mjs'
import { F, parseFolder } from '../r68/fin.mjs'
const apply = process.argv.includes('--apply')
const svc = createClient(`https://${REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const must = (r, what) => { if (r.error) throw new Error(what + ': ' + r.error.message); return r.data }
let settings = must(await svc.from('finance_sync_settings').select('*').single(), 'settings')
const suffix = process.env.R71_PRIVATE_SUFFIX ?? settings.private_account_suffix
if (!suffix || !/^[0-9]{3,6}$/.test(suffix)) throw new Error('set R71_PRIVATE_SUFFIX (the private account\'s last digits)')
if (apply && settings.private_account_suffix !== suffix) {
  must(await svc.from('finance_sync_settings').update({ private_account_suffix: suffix }).eq('singleton', true), 'settings update')
  console.log('settings: private_account_suffix set')
}
const files = parseFolder({ businessAccountSuffix: settings.business_account_suffix, privateCards: settings.private_cards, privateAccountSuffix: suffix })
const res = F.buildImport(files.map((f) => ({ path: f.rel, parsed: f.parsed })), [], '00000000-0000-0000-0000-000000000000')
console.log('files:', JSON.stringify(Object.entries(files.reduce((a, f) => { const k = (f.parsed.source ?? 'other') + ':' + f.parsed.status; a[k] = (a[k] ?? 0) + 1; return a }, {}))))
console.log('private files with fingerprints:', files.filter((f) => f.parsed.privateCredits?.length).length, '· fingerprints:', res.fingerprints.length)

// existing keys
const have = new Set()
for (let from = 0; ; from += 1000) {
  const rows = must(await svc.from('finance_movements').select('dedupe_key').order('id').range(from, from + 999), 'keys')
  for (const r of rows) have.add(r.dedupe_key)
  if (rows.length < 1000) break
}
const DETAIL = ['value_date', 'reference', 'balance_after', 'txn_type', 'provider_note', 'fx_rate', 'pay_method']
const upd = res.rows.filter((r) => have.has(r.dedupe_key) && DETAIL.some((k) => r[k] != null)).map((r) => Object.fromEntries([['dedupe_key', r.dedupe_key], ...DETAIL.map((k) => [k, r[k] ?? null])]))
const notInDb = res.rows.filter((r) => !have.has(r.dedupe_key)).length
const perSource = {}
for (const r of upd) perSource[r.dedupe_key.split('|')[0]] = (perSource[r.dedupe_key.split('|')[0]] ?? 0) + 1
console.log('rows with details to fill:', upd.length, JSON.stringify(perSource), '· file rows not in the DB (not inserted here):', notInDb)
console.log('detail coverage:', JSON.stringify(Object.fromEntries(DETAIL.map((k) => [k, upd.filter((r) => r[k] != null).length]))))
if (!apply) { console.log('DRY RUN — nothing written'); process.exit(0) }

let updated = 0
for (let i = 0; i < upd.length; i += 300) {
  const chunk = JSON.stringify(upd.slice(i, i + 300)).replace(/'/g, "''")
  const r = await sql(`with v as (select * from jsonb_to_recordset('${chunk}'::jsonb) as x(dedupe_key text, value_date date, reference text, balance_after numeric, txn_type text, provider_note text, fx_rate text, pay_method text))
    update public.finance_movements m set value_date = v.value_date, reference = v.reference, balance_after = v.balance_after, txn_type = v.txn_type, provider_note = v.provider_note, fx_rate = v.fx_rate, pay_method = v.pay_method
    from v where m.dedupe_key = v.dedupe_key returning m.id`)
  if (r.status >= 300) throw new Error('update: ' + JSON.stringify(r.body).slice(0, 300))
  updated += r.body.length
}
let fpIns = 0
for (let i = 0; i < res.fingerprints.length; i += 500) fpIns += must(await svc.from('private_credit_fingerprints').upsert(res.fingerprints.slice(i, i + 500), { onConflict: 'dedupe_key', ignoreDuplicates: true }).select('id'), 'fingerprints').length
console.log(`APPLIED — details on ${updated} rows · fingerprints inserted ${fpIns} (of ${res.fingerprints.length})`)
