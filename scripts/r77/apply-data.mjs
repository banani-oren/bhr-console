// Repair 77 Part A — the ONLY real rows changed (Oren 15/12/2026, after עידית's 14/12 e-mail). Dry by default (inside a
// rolled-back transaction); --apply commits. Idempotent. Audit actor via bhr.audit_actor_name. Never prints card numbers.
//  1. "מס הכנסה" (manual, taxes) → active=false, review_note "מוחלף במקדמות 11% מחושבות — עידית 12/2026"
//     (+ any ACTIVE manual row that duplicates a computed tax: a name with מע"מ / מקדמות in category מסים)
//  2. "ביטוח לאומי" → ₪7,913 monthly, day 15 (its card unchanged)
//  3. NEW "ניכויים ביטוח לאומי (עובדים)" ₪1,057 monthly, מסים, day 15, no VAT, on settings.tax_card_ref
import { mkdirSync, writeFileSync } from 'node:fs'
import { sql, svc } from '../r76/lib.mjs'
const APPLY = process.argv.includes('--apply')
const ACTOR = 'Repair 77 · מיסים מחושבים מההכנסה בפועל (אורן 15/12/2026, עידית 14/12)'
const NOTE = 'מוחלף במקדמות 11% מחושבות — עידית 12/2026'
const NEW = 'ניכויים ביטוח לאומי (עובדים)'
const q = (s) => String(s).replace(/'/g, "''")
const must = (ok, msg) => { if (!ok) throw new Error('STOP — ' + msg) }
const mask = (r) => r && ({ ...r, card_ref: r.card_ref ? r.card_ref.split(':')[0] + ':****' : null })
const snap = async () => (await svc.from('cashflow_expenses').select('*').eq('category', 'taxes').order('name')).data
const settings = (await svc.from('cashflow_settings').select('advance_tax_rate_bp, vat_rate_bp, tax_card_ref').single()).data
must(settings.advance_tax_rate_bp === 1100, `advance_tax_rate_bp is ${settings.advance_tax_rate_bp}, expected 1100`)
must(settings.vat_rate_bp === 1800, `vat_rate_bp is ${settings.vat_rate_bp}, expected 1800`)
must(/^(max|cal|amex):[0-9]{4}$/.test(settings.tax_card_ref ?? ''), 'settings.tax_card_ref is not set')
const before = await snap()
console.log('BEFORE (category מסים)', JSON.stringify(before.map(mask), null, 1))
const mh = before.filter((e) => e.name === 'מס הכנסה')
must(mh.length === 1, 'expected exactly one "מס הכנסה" row')
const dup = before.filter((e) => e.active && e.id !== mh[0].id && /מע"?מ|מקדמות/.test(e.name))
const bl = before.filter((e) => e.name === 'ביטוח לאומי')
must(bl.length === 1, 'expected exactly one "ביטוח לאומי" row')
const deactivate = [mh[0], ...dup].filter((e) => e.active || e.review_note !== NOTE)
console.log('WILL DEACTIVATE', deactivate.map((e) => [e.name, Number(e.amount_agorot) / 100, e.active]))
const stmts = [`select set_config('bhr.audit_actor_name', '${q(ACTOR)}', true)`]
for (const e of deactivate) stmts.push(`update public.cashflow_expenses set active = false, review_note = '${q(NOTE)}' where id = '${e.id}'`)
stmts.push(`update public.cashflow_expenses set amount_agorot = 791300, frequency = 'monthly', day_of_month = 15 where id = '${bl[0].id}' and (amount_agorot <> 791300 or frequency <> 'monthly' or day_of_month <> 15)`)
if (!before.some((e) => e.name === NEW)) {
  stmts.push(`insert into public.cashflow_expenses (name, category, amount_agorot, includes_vat, frequency, day_of_month, start_month, end_month, active, payment_method, card_ref, match_pattern)
    values ('${q(NEW)}', 'taxes', 105700, false, 'monthly', 15, '2026-12-01', null, true, 'card', '${q(settings.tax_card_ref)}', 'ביטוח לאומי')`)
}
const t0 = new Date(Date.now() - 1000).toISOString()
const r = await sql(`begin;\n${stmts.join(';\n')};\n${APPLY ? 'commit' : 'rollback'};`)
if (r.status >= 300) throw new Error(JSON.stringify(r.body))
console.log(APPLY ? 'APPLIED' : 'DRY RUN (rolled back)')
const after = await snap()
console.log('AFTER (category מסים)', JSON.stringify(after.map(mask), null, 1))
const audit = APPLY ? (await sql(`select table_name, action, row_label, actor_name, occurred_at, changes from audit_log where occurred_at >= '${t0}' and table_name = 'cashflow_expenses' order by id`)).body : []
console.log('AUDIT', JSON.stringify(audit, (k, v) => (k === 'card_ref' && typeof v === 'string' ? v.split(':')[0] + ':****' : v), 1))
mkdirSync('scripts/r77/out', { recursive: true })
if (APPLY) writeFileSync('scripts/r77/out/apply-data.json', JSON.stringify({ before, after, audit }, null, 1))
