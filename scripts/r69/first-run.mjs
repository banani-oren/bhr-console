// Repair 69 E — the matcher on REAL data, read-only (no decision is written; statuses are only computed).
//   node scripts/r69/first-run.mjs [--month 2026-10] [--json]   → per month table + top 15 missing for 10 + 11/2026
import { writeFileSync, mkdirSync } from 'node:fs'
import { svc } from './lib.mjs'
import { M } from './bundle.mjs'
const dec = (v) => { const s = String(v ?? '0'); const neg = s.startsWith('-'); const [i, f = ''] = s.replace('-', '').split('.'); const a = Number(i) * 100 + Number((f + '00').slice(0, 2)); return neg ? -a : a }
const page = async (t, cols) => { const out = []; for (let f = 0; ; f += 1000) { const { data, error } = await svc.from(t).select(cols).order('id').range(f, f + 999); if (error) throw error; out.push(...data); if (data.length < 1000) return out } }
export async function loadRecon() {
  const [movs, cats, exps, decs, aliases, syncs, settings] = await Promise.all([
    page('finance_movements', 'id, source, account_ref, txn_date, charge_date, description, merchant_norm, amount, kind, category_id, original_currency'),
    svc.from('finance_categories').select('id, name').then((r) => r.data),
    page('paperless_expenses', 'id, doc_date, supplier, supplier_ref, doc_number, account_name, amount_total, vat, currency, removed_at'),
    svc.from('expense_recon_decisions').select('*').then((r) => r.data),
    svc.from('supplier_aliases').select('merchant_norm, supplier_key').then((r) => r.data),
    svc.from('paperless_expense_syncs').select('*').then((r) => r.data),
    svc.from('cashflow_settings').select('vat_rate_bp').single().then((r) => r.data),
  ])
  const catName = new Map(cats.map((c) => [c.id, c.name]))
  const covered = new Set()
  for (const s of syncs) if (s.status === 'ok') for (let ym = s.window_from.slice(0, 7); ym <= s.window_to.slice(0, 7);) { covered.add(ym); const [y, m] = ym.split('-').map(Number); ym = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}` }
  const r = M.reconcileExpenses({
    movements: movs.map((m) => ({ ...m, amount: dec(m.amount), category: catName.get(m.category_id) ?? null })),
    expenses: exps.map((e) => ({ ...e, amount_total: dec(e.amount_total), vat: dec(e.vat) })),
    decisions: decs, aliases, coveredMonths: covered,
  })
  return { r, vatBp: settings.vat_rate_bp }
}
if ((process.argv[1] ?? '').endsWith('first-run.mjs')) {
  const { r, vatBp } = await loadRecon()
  const ag = (x) => '₪' + (x / 100).toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const table = []
  for (let k = 1; k <= 11; k++) {
    const mo = M.reconMonth(r, `2026-${String(k).padStart(2, '0')}`, vatBp)
    table.push({ month: mo.month, business: ag(mo.business), matched: `${mo.pct}%`, documented: ag(mo.documented), suggested: ag(mo.suggested), missing: ag(mo.missing), vatAtRisk: ag(mo.vatAtRisk), paperlessNoPayment: mo.noPayment.length, notRequired: ag(mo.notRequired), private: ag(mo.privateSum) })
  }
  console.table(table)
  const how = {}; for (const x of r.movements) if (x.how) how[x.how] = (how[x.how] ?? 0) + 1
  console.log('match kinds:', JSON.stringify(how))
  for (const m of ['2026-10', '2026-11']) {
    const mo = M.reconMonth(r, m, vatBp)
    console.log(`\nTop 15 missing ${m}:`)
    for (const x of [...mo.rows.missing].sort((a, b) => b.m.amount - a.m.amount).slice(0, 15)) console.log(' ', x.m.txn_date, (x.m.source === 'bank' ? 'בנק' : `${x.m.source} ${x.m.account_ref}`).padEnd(9), ag(x.m.amount).padStart(12), x.m.description)
    if (process.argv.includes('--detail')) {
      console.log(`  documented ${m}:`); for (const x of mo.rows.documented) { const e = r.expenses.find((y) => y.e.id === x.expenseIds[0]).e; console.log('   ', x.how, x.m.txn_date, ag(x.m.amount), x.m.description, '↔', e.doc_date, ag(e.amount_total), e.supplier) }
      console.log(`  suggested ${m}:`); for (const x of mo.rows.suggested) { const e = r.expenses.find((y) => y.e.id === x.expenseIds[0]).e; console.log('   ', x.m.txn_date, ag(x.m.amount), x.m.description, '↔', e.doc_date, ag(e.amount_total), e.supplier) }
      console.log(`  paperless without payment ${m}:`); for (const x of mo.noPayment) console.log('   ', x.e.doc_date, ag(x.e.amount_total), x.e.supplier, x.e.account_name)
    }
  }
  mkdirSync('scripts/r69/out', { recursive: true })
  writeFileSync('scripts/r69/out/first-run.json', JSON.stringify(table, null, 1))
}
