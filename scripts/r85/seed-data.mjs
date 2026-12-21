// node scripts/r85/seed-data.mjs create|delete — synthetic [TEST-R85] rows for the live QA, all in 06/2025 (no real data there,
// no other QA month): 7 card movements (documented · private · no_invoice · forwarded+ingested · found in mail · Apple portal ·
// plain missing), 1 Paperless doc + one old sync run covering 06/2025, a found candidate, an ingested forward and 4 Paperless
// answers (notification ids 'TEST-R85-…'). delete removes them + everything they produced and verifies 0 left.
import { svc, sql, state, saveState } from './lib.mjs'
const cmd = process.argv[2]
const T = '[TEST-R85]'
if (cmd === 'create') {
  const mv = (k, d, a, desc, mn) => ({ source: 'max', account_ref: '9085', txn_date: d, charge_date: '2025-07-10', description: `${T} ${desc}`, merchant_norm: `[test-r85] ${mn}`, amount: a, kind: 'spend', category_id: null, dedupe_key: `TEST-R85|${k}` })
  const r1 = await svc.from('finance_movements').insert([
    mv('doc', '2025-06-05', '236.00', 'אופיס דיפו', 'office depot'),
    mv('priv', '2025-06-06', '249.90', 'חנות בגדים', 'fashion'),
    mv('noinv', '2025-06-07', '12.50', 'עמלה חודשית', 'fee'),
    mv('ing', '2025-06-10', '590.00', 'רואה חשבון בדיקה', 'accountant'),
    mv('found', '2025-06-12', '335.47', 'ANTHROPIC CLAUDE', 'anthropic'),
    mv('apple', '2025-06-14', '39.90', 'APPLE.COM/BILL', 'apple.com/bill'),
    mv('miss', '2025-06-20', '777.00', 'ספק בדיקה', 'test supplier'),
  ]).select('id, dedupe_key')
  if (r1.error) throw new Error(r1.error.message)
  const id = Object.fromEntries(r1.data.map((x) => [x.dedupe_key.split('|')[1], x.id]))
  const r2 = await svc.from('paperless_expenses').insert({ source: 'api', paperless_doc_id: 'TEST-R85-e1', period: '2025-06', doc_date: '2025-06-05', supplier: 'אופיס דיפו בעמ', supplier_ref: 'test-r85-e1', doc_number: 'T85', account_name: `משרדיות ${T}`, amount_total: '236.00', vat: '36.00', amount_ex_vat: '200.00', dedupe_key: 'api|TEST-R85-e1' })
  if (r2.error) throw new Error(r2.error.message)
  const r3 = await svc.from('paperless_expense_syncs').insert({ started_at: '2025-07-01T08:00:00Z', finished_at: '2025-07-01T08:00:05Z', status: 'ok', window_from: '2025-06-01', window_to: '2025-06-30', fetched: 1, inserted: 1, updated: 0, removed: 0, error: T })
  if (r3.error) throw new Error(r3.error.message)
  for (const [k, decision, reason] of [['priv', 'private', null], ['noinv', 'no_invoice', `${T} עמלה`]]) {
    const d = await svc.from('expense_recon_decisions').insert({ movement_id: id[k], decision, reason })
    if (d.error) throw new Error(d.error.message)
  }
  const inbox = (await svc.from('invoice_mail_settings').select('paperless_inbox').limit(1).single()).data.paperless_inbox
  const f = await svc.from('invoice_forwards').insert({ movement_id: id.ing, message_id: 'TEST-R85-fw', to_address: inbox, subject: `${T} חשבונית`, graph_status: 'sent', result: 'ingested', result_at: '2025-06-11T09:00:00Z', created_at: '2025-06-11T08:00:00Z' })
  if (f.error) throw new Error(f.error.message)
  const c = await svc.from('invoice_candidates').insert({ movement_id: id.found, month: '2025-06', status: 'found', score: 100, message_id: 'TEST-R85-m1', sender: 'invoice+statements@mail.anthropic.com', sender_name: 'Anthropic', subject: `${T} Your receipt from Anthropic #2291`, received_at: '2025-06-12T09:00:00Z', attachment_names: ['Receipt-2291.pdf'], web_link: 'https://outlook.office365.com/owa/?ItemID=TEST-R85', searched_at: new Date().toISOString(), doc_kind: 'document', attachments: [{ name: 'Receipt-2291.pdf', contentType: 'application/pdf', size: 40960, isInline: false, kind: 'document' }], match_reasons: ['domain', 'amount', 'document', 'exact_amount'], found_by: 'auto' })
  if (c.error) throw new Error(c.error.message)
  const at = (h) => new Date(Date.now() - h * 3600000).toISOString()
  const ev = (k, result, h, o = {}) => ({ notification_id: `TEST-R85-${k}`, received_at: at(h), subject: `${T} אף מסמך לא התקבל במערכת`, result, files: o.files ?? [], original_sender: o.sender ?? null, web_link: 'https://outlook.office365.com/owa/?ItemID=TEST-R85-n', original_message_id: o.orig ?? null, original_subject: o.orig ? `${T} ${o.subj}` : null, original_received_at: o.orig ? at(h + 0.1) : null, fix_kind: o.fix ?? null, fix_detail: o.detail ?? null })
  const e = await svc.from('paperless_inbox_events').insert([
    ev('file', 'no_document', 3, { sender: 'supplier@vendor-r85.test', files: [{ name: 'image001.jpg', reason: 'signature' }], orig: 'TEST-R85-o1', subj: 'חשבונית 9', fix: 'forward_file', detail: { kind: 'forward_file', attachment: 'INV-9.pdf', size: 61440 } }),
    ev('link', 'no_document', 4, { sender: 'billing@linkco-r85.test', files: [{ name: 'logo.png', reason: 'signature' }], orig: 'TEST-R85-o2', subj: 'החשבונית שלך', fix: 'open_link', detail: { kind: 'open_link', url: 'https://example.com/test-r85/invoice' } }),
    ev('ask', 'no_document', 5, { sender: 'img@imgco-r85.test', files: [{ name: 'image002.png', reason: 'signature' }], orig: 'TEST-R85-o3', subj: 'חשבונית', fix: 'ask_pdf', detail: { kind: 'ask_pdf', why: 'images_only' } }),
    ev('dup', 'duplicate', 6, { sender: 'oren@banani-hr.com', files: [{ name: 'INV-77.pdf', reason: 'duplicate' }] }),
    ev('ok', 'ingested', 7, { sender: 'billing@ok-r85.test', files: [{ name: 'INV-88.pdf', reason: '' }] }),
  ])
  if (e.error) throw new Error(e.error.message)
  saveState({ ...state(), movs: id })
  console.log('created', JSON.stringify(id))
} else {
  const ids = ((await svc.from('finance_movements').select('id').like('dedupe_key', 'TEST-R85|%')).data ?? []).map((x) => x.id)
  if (ids.length) await svc.from('expense_recon_decisions').delete().in('movement_id', ids)
  await svc.from('expense_recon_decisions').delete().in('paperless_expense_id', ((await svc.from('paperless_expenses').select('id').like('dedupe_key', '%TEST-R85%')).data ?? []).map((x) => x.id))
  await sql(`delete from paperless_inbox_events where notification_id like 'TEST-R85-%'`)
  await sql(`delete from recon_rule_approvals where supplier_key like '[test-r85]%'`)
  await svc.from('supplier_aliases').delete().like('merchant_norm', '[test-r85]%')
  await svc.from('finance_movements').delete().like('dedupe_key', 'TEST-R85|%')
  await svc.from('paperless_expenses').delete().like('dedupe_key', '%TEST-R85%')
  await svc.from('paperless_expense_syncs').delete().eq('error', T)
  await svc.from('expense_recon_months').delete().eq('month', '2025-06')
  await sql(`delete from recon_user_prefs where profile_id in ('${Object.values(state().users ?? {}).map((u) => u.id).join("','") || '00000000-0000-0000-0000-000000000000'}')`)
  const left = await sql(`select (select count(*) from finance_movements where dedupe_key like 'TEST-R85|%' or description like '%TEST-R85%')::int m,
    (select count(*) from paperless_expenses where dedupe_key like '%TEST-R85%')::int e, (select count(*) from paperless_expense_syncs where error = '${T}')::int s,
    (select count(*) from paperless_inbox_events where notification_id like 'TEST-R85-%')::int ev, (select count(*) from recon_rule_approvals where supplier_key like '[test-r85]%')::int a,
    (select count(*) from invoice_forwards where message_id like 'TEST-R85%')::int f, (select count(*) from invoice_candidates where message_id like 'TEST-R85%')::int c,
    (select count(*) from expense_recon_decisions d where d.movement_id is not null and not exists (select 1 from finance_movements m where m.id = d.movement_id))::int d`)
  console.log('left', JSON.stringify(left.body))
}
