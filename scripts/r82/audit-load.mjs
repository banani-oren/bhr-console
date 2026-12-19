// Repair 82: loads the real recon inputs (READ-ONLY) + bundles the old matcher (git ref, default d310c7c) — used by audit.mjs and first-run.mjs.
import { execSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { build } from 'rolldown'
import { createClient } from '@supabase/supabase-js'
import { env, REF } from '../paperless-probe/_env.mjs'
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const ref = process.argv.includes('--old-ref') ? process.argv[process.argv.indexOf('--old-ref') + 1] : 'd310c7c'
const bundle = async (src, name) => {
  const f = `${tmp}/r82-${name}.ts`; writeFileSync(f, src)
  const out = `${tmp}/r82-${name}.mjs`
  await build({ input: f, platform: 'node', output: { file: out, format: 'esm' }, logLevel: 'silent' })
  return import(pathToFileURL(out).href + '?t=' + Date.now())
}
export const OLD = await bundle(execSync(`git show ${ref}:src/lib/expenseMatch.ts`, { encoding: 'utf8', maxBuffer: 1 << 24 }), 'old')
export const { M: NEW } = await import('../r81/bundle.mjs')
const EV = NEW.EV
const svc = createClient(`https://${REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const must = (r) => { if (r.error) throw new Error(r.error.message); return r.data }
const page = async (t, cols) => { const out = []; for (let f = 0; ; f += 1000) { const r = must(await svc.from(t).select(cols).order('id').range(f, f + 999)); out.push(...r); if (r.length < 1000) return out } }
const dec = (v) => { const s = String(v ?? '0'); const neg = s.startsWith('-'); const [i, f = ''] = s.replace('-', '').split('.'); const a = Number(i || 0) * 100 + Number((f + '00').slice(0, 2)); return neg ? -a : a }
export async function load() {
  const [movs, cats, exps, decs, aliases, syncs, fps, links, rules, catRules, approvals, settings] = await Promise.all([
    page('finance_movements', 'id, source, account_ref, txn_date, charge_date, description, merchant_norm, amount, kind, category_id, original_amount, original_currency, provider_category, reference'),
    must(await svc.from('finance_categories').select('id, name')),
    page('paperless_expenses', 'id, doc_date, supplier, supplier_ref, doc_number, account_name, amount_total, vat, currency, removed_at'),
    must(await svc.from('expense_recon_decisions').select('*')), must(await svc.from('supplier_aliases').select('merchant_norm, supplier_key')),
    must(await svc.from('paperless_expense_syncs').select('status, window_from, window_to')), page('private_credit_fingerprints', 'id, txn_date, amount, reference'),
    must(await svc.from('movement_document_links').select('movement_id, paperless_expense_id, revoked_at').is('revoked_at', null)),
    must(await svc.from('recon_series_rules').select('id, paperless_expense_id, merchant_norms, payment_amount, revoked_at').is('revoked_at', null)),
    must(await svc.from('finance_category_rules').select('id, pattern, match_field, source, from_date, category_id, priority')),
    must(await svc.from('recon_rule_approvals').select('*')),
    must(await svc.from('cashflow_settings').select('vat_rate_bp').limit(1)),
  ])
  const cat = new Map(cats.map((c) => [c.id, c.name]))
  const movements = movs.map((m) => ({ ...m, amount: dec(m.amount), original_amount: m.original_amount == null ? null : dec(m.original_amount), category: cat.get(m.category_id) ?? null }))
  const expenses = exps.map((e) => ({ ...e, amount_total: dec(e.amount_total), vat: dec(e.vat) }))
  const owner = EV.ownerTransfers(movements, fps.map((f) => ({ ...f, amount: dec(f.amount) })))
  const base = { movements, expenses, decisions: decs, aliases, coveredMonths: NEW.coveredMonths(syncs), ownerTransferIds: new Set(owner.keys()), links, seriesRules: rules.map((r) => ({ ...r, payment_amount: dec(r.payment_amount) })) }
  return { base, categoryRules: catRules.map((r) => ({ ...r, category: cat.get(r.category_id) })), approvals, vatBp: settings[0]?.vat_rate_bp ?? 1800 }
}
