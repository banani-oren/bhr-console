// Repair 71 Part D — first-run report for Oren (READ-ONLY): per source B1–B6 how many rows got a counterpart, the missing ₪ +
// input VAT at risk before / after B1 + B6 per month (01–11/2026), the owner withdrawals (B1) list, the top 20 rows still
// without any counterpart. Output → stdout + scripts/r71/out/report.json (git-ignored: real numbers).
import { mkdirSync, writeFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { env, REF } from '../paperless-probe/_env.mjs'
import { M } from './bundle.mjs'
const E = M.EV
const svc = createClient(`https://${REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const must = (r) => { if (r.error) throw new Error(r.error.message); return r.data }
const page = async (t, cols) => { const out = []; for (let f = 0; ; f += 1000) { const r = must(await svc.from(t).select(cols).order('id').range(f, f + 999)); out.push(...r); if (r.length < 1000) return out } }
const dec = (v) => { const s = String(v ?? '0'); const neg = s.startsWith('-'); const [i, f = ''] = s.replace('-', '').split('.'); const a = Number(i || 0) * 100 + Number((f + '00').slice(0, 2)); return neg ? -a : a }
const [movs, cats, exps, decs, aliases, syncs, fps, labels] = await Promise.all([
  page('finance_movements', 'id, source, account_ref, txn_date, charge_date, description, merchant_norm, amount, kind, category_id, original_amount, original_currency, reference, provider_note'),
  must(await svc.from('finance_categories').select('id, name')), page('paperless_expenses', 'id, doc_date, supplier, doc_number, account_name, amount_total, vat, removed_at'),
  must(await svc.from('expense_recon_decisions').select('*')), must(await svc.from('supplier_aliases').select('merchant_norm, supplier_key')),
  must(await svc.from('paperless_expense_syncs').select('status, window_from, window_to')), page('private_credit_fingerprints', 'id, txn_date, amount, reference'),
  page('movement_labels', 'movement_id, label'),
])
const cat = new Map(cats.map((c) => [c.id, c.name]))
const mv = movs.map((m) => ({ ...m, amount: dec(m.amount), original_amount: m.original_amount == null ? null : dec(m.original_amount), category: cat.get(m.category_id) ?? null }))
const ex = exps.map((e) => ({ ...e, amount_total: dec(e.amount_total), vat: dec(e.vat) }))
const fp = fps.map((f) => ({ ...f, amount: dec(f.amount) }))
const owner = E.ownerTransfers(mv, fp)
const covered = M.coveredMonths(syncs)
const before = M.reconcileExpenses({ movements: mv, expenses: ex, decisions: decs, aliases, coveredMonths: covered })
const after = M.reconcileExpenses({ movements: mv, expenses: ex, decisions: decs, aliases, coveredMonths: covered, ownerTransferIds: new Set(owner.keys()) })
const months = Array.from({ length: 11 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)
const ils = (ag) => '₪' + (ag / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dmy = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const inRange = (m) => m.txn_date >= '2026-01-01' && m.txn_date <= '2026-11-30'
const transfers = mv.filter((m) => inRange(m) && m.source === 'bank' && m.kind === 'spend' && m.amount > 0 && /העברה|העב\.|שיק|זה"ב/.test(m.description))

// counterpart per source (01–11/2026, candidate movements = spend > 0)
const taken = new Set(after.movements.filter((x) => x.status === 'documented').flatMap((x) => x.expenseIds))
const labelMap = new Map(labels.map((l) => [l.movement_id, l.label]))
const ctx = { all: mv, expenses: ex, owner, labels: labelMap, taken }
const cand = mv.filter((m) => inRange(m) && m.kind === 'spend' && m.amount > 0)
const per = { B1_owner: 0, B2_note: 0, B3_paperless: 0, B4_recurrence: 0, B5_cheque: 0, B6_payroll: 0, B7_label: 0 }
const evOf = new Map()
for (const m of cand) {
  const ev = E.evidenceFor(m, ctx); evOf.set(m.id, ev)
  const k = new Set(ev.lines.map((l) => l.kind))
  if (k.has('owner')) per.B1_owner++; if (k.has('bit')) per.B2_note++; if (k.has('paperless')) per.B3_paperless++; if (k.has('recurrence')) per.B4_recurrence++
  if (k.has('cheque')) per.B5_cheque++; if (k.has('payroll')) per.B6_payroll++; if (k.has('label')) per.B7_label++
}
console.log('== counterparts per source, 01–11/2026 (' + cand.length + ' business charges) ==')
console.log(JSON.stringify(per))
const ownerRows = mv.filter((m) => owner.has(m.id) && inRange(m)).sort((a, b) => a.txn_date.localeCompare(b.txn_date))
console.log(`\n== B1 owner withdrawals: ${ownerRows.length} of ${transfers.length} transfers/cheques in 01–11/2026 · ${ils(ownerRows.reduce((s, m) => s + m.amount, 0))} ==`)
for (const m of ownerRows) console.log(`  ${dmy(m.txn_date)} · ${m.description.trim()} · ${ils(m.amount)} · אסמכתא ${m.reference ?? '—'}${owner.get(m.id).sameRef ? '' : ' (אסמכתא שונה)'}`)
const ownerAll = mv.filter((m) => owner.has(m.id))
if (ownerAll.length !== ownerRows.length) console.log(`  (+ ${ownerAll.length - ownerRows.length} in 12/2026)`)

console.log('\n== missing + VAT at risk, before → after (B1 + B6) ==')
const monthRows = []
let tb = 0, ta = 0, vb = 0, va = 0
for (const ym of months) {
  const b = M.reconMonth(before, ym), a = M.reconMonth(after, ym)
  monthRows.push({ ym, missingBefore: b.missing, missingAfter: a.missing, vatBefore: b.vatAtRisk, vatAfter: a.vatAtRisk, pctBefore: b.pct, pctAfter: a.pct })
  tb += b.missing; ta += a.missing; vb += b.vatAtRisk; va += a.vatAtRisk
  console.log(`  ${ym.slice(5)}/${ym.slice(0, 4)}: חסרה ${ils(b.missing)} → ${ils(a.missing)} · מע"מ בסיכון ${ils(b.vatAtRisk)} → ${ils(a.vatAtRisk)} · מתועד ${b.pct}% → ${a.pct}%`)
}
console.log(`  סה"כ: חסרה ${ils(tb)} → ${ils(ta)} · מע"מ בסיכון ${ils(vb)} → ${ils(va)}`)

const missingNow = after.movements.filter((x) => inRange(x.m) && (x.status === 'missing' || x.status === 'pending_source'))
const bare = missingNow.filter((x) => !evOf.get(x.m.id)?.lines.some((l) => ['owner', 'bit', 'paperless', 'payroll', 'label', 'cheque'].includes(l.kind)))
  .sort((a, b) => b.m.amount - a.m.amount).slice(0, 20)
console.log(`\n== top 20 still without any counterpart (of ${missingNow.length} missing) ==`)
for (const x of bare) {
  const r = evOf.get(x.m.id)?.recurrence
  console.log(`  ${dmy(x.m.txn_date)} · ${ils(x.m.amount)} · ${x.m.description.trim()} · אסמכתא ${x.m.reference ?? '—'}${r ? ` · חוזר ${r.count} פעמים מאז ${r.since.slice(5)}/${r.since.slice(0, 4)} ב-${r.day} לחודש` : ''}`)
}
mkdirSync('scripts/r71/out', { recursive: true })
writeFileSync('scripts/r71/out/report.json', JSON.stringify({ per, owner: ownerRows.map((m) => ({ id: m.id, date: m.txn_date, desc: m.description, amount: m.amount, ref: m.reference })), monthRows, top: bare.map((x) => x.m.id) }, null, 1))
