// loads the REAL P&L inputs (service role, READ-ONLY) in the shapes of src/lib/pnl.ts — shared by first-run + parity checks
import { svc } from './lib.mjs'
const toAg = (v) => Math.round(Number(v) * 100)
async function all(table, cols, f = (q) => q) {
  const out = []
  for (let i = 0; ; i += 1000) { const { data, error } = await f(svc.from(table).select(cols)).range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) return out }
}
export async function loadReal(year) {
  const income = (await all('paperless_income_docs', 'id, doc_date, doc_type, doc_number, client_name, amount_ex_vat, removed_at', (q) => q.is('removed_at', null)))
    .map((d) => ({ id: d.id, doc_date: d.doc_date, doc_type: d.doc_type, doc_number: d.doc_number, client_name: d.client_name, amount: toAg(d.amount_ex_vat) }))
  const pe = await all('paperless_expenses', 'id, doc_date, account_name, supplier, doc_number, amount_ex_vat, amount_total, vat, removed_at, supplier_ref, currency')
  const expenses = pe.map((e) => ({ id: e.id, doc_date: e.doc_date, account_name: e.account_name, supplier: e.supplier, doc_number: e.doc_number, amount: toAg(e.amount_ex_vat), removed_at: e.removed_at }))
  const cats = new Map((await all('finance_categories', 'id, name')).map((c) => [c.id, c.name]))
  const movRaw = await all('finance_movements', 'id, source, account_ref, kind, category_id, txn_date, charge_date, description, merchant_norm, amount, original_currency, reference')
  const movements = movRaw.map((m) => ({ id: m.id, source: m.source, account_ref: m.account_ref, kind: m.kind, category: m.category_id ? cats.get(m.category_id) ?? null : null, txn_date: m.txn_date, charge_date: m.charge_date, description: m.description, merchant_norm: m.merchant_norm, amount: toAg(m.amount), original_currency: m.original_currency, reference: m.reference }))
  const map = new Map((await all('pnl_account_map', 'account, section')).map((r) => [r.account, r.section]))
  const { data: reps } = await svc.from('idit_pnl_reports').select('id, as_of, received_at, status').eq('tax_year', year).eq('status', 'ok').order('received_at', { ascending: false }).limit(1)
  const rep = reps?.[0] ?? null
  const idit = rep ? (await all('idit_pnl_lines', 'section, account, kind, amounts, total', (q) => q.eq('report_id', rep.id).order('line_no'))).map((l) => ({ ...l, amounts: l.amounts.map(Number), total: Number(l.total) })) : null
  const paid = (await all('billing_events', 'id, payment_date, amount, transaction_id, status, transactions(client_name)', (q) => q.not('payment_date', 'is', null).neq('status', 'cancelled')))
    .map((e) => ({ id: e.id, payment_date: e.payment_date, amount: toAg(e.amount), client_name: e.transactions?.client_name ?? null, transaction_id: e.transaction_id }))
  const fingerprints = await all('private_credit_fingerprints', 'id, txn_date, amount, reference')
  const forwards = await all('invoice_forwards', 'movement_id, result, subject, created_at')
  const decisions = await all('expense_recon_decisions', '*')
  const aliases = await all('supplier_aliases', 'merchant_norm, supplier_key')
  const syncs = await all('paperless_expense_syncs', 'status, window_from, window_to')
  const links = await all('movement_document_links', 'movement_id, paperless_expense_id, revoked_at', (q) => q.is('revoked_at', null))
  const rules = (await all('recon_series_rules', 'id, paperless_expense_id, merchant_norms, payment_amount, revoked_at', (q) => q.is('revoked_at', null))).map((r) => ({ ...r, payment_amount: toAg(r.payment_amount) }))
  const reconExpenses = pe.map((e) => ({ id: e.id, doc_date: e.doc_date, supplier: e.supplier, supplier_ref: e.supplier_ref, doc_number: e.doc_number, account_name: e.account_name, amount_total: toAg(e.amount_total), vat: toAg(e.vat ?? 0), currency: e.currency, removed_at: e.removed_at }))
  return { income, expenses, movements, map, rep, idit, paid, fingerprints: fingerprints.map((f) => ({ ...f, amount: toAg(f.amount) })), forwards, decisions, aliases, syncs, links, rules, reconExpenses }
}
