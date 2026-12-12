// Repair 72 Part D — the ONE real Claude call. Stores Oren's own sentence as HIS note (author = Oren's profile, scope = supplier)
// on the latest שקנאי נט row, runs "בדוק" through the DEPLOYED recon-note-check (signed in as the TEST admin — the function only
// checks the admin role), prints the answer. Nothing is applied: "אשר והחל" is Oren's click. Then (read-only) lists other
// suppliers of 01–11/2026 with ≥ 2 equal payments whose sum equals ONE Paperless document.
import { svc, signIn, URL_, env } from './lib.mjs'
import { M } from './bundle.mjs'
const TEXT = 'שקנאי נט — צריך לראות אם כבר הוזנה חשבונית מס על כל הסכום; עכשיו מה שאנחנו משלמים, אנחנו מקבלים קבלה ולא חשבונית מס נוספת.'
if (process.argv[2] === 'check') {
  const oren = (await svc.from('profiles').select('id').eq('email', 'oren@banani-hr.com').eq('role', 'admin').single()).data
  const row = (await svc.from('finance_movements').select('id, txn_date, merchant_norm, amount').like('merchant_norm', 'שקנאי נט%').eq('amount', '3249.72').order('txn_date', { ascending: false }).limit(1).single()).data
  let n = (await svc.from('recon_notes').select('id').eq('text', TEXT).limit(1)).data[0]
  if (!n) n = (await svc.from('recon_notes').insert({ movement_id: row.id, supplier_key: row.merchant_norm, scope: 'supplier', text: TEXT, author: oren.id }).select('id').single()).data
  const ad = await signIn('admin')
  const r = await fetch(`${URL_}/functions/v1/recon-note-check`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${ad.token}` }, body: JSON.stringify({ action: 'check', note_id: n.id }) })
  const j = await r.json()
  console.log('row', row.txn_date, 'note', n.id, 'http', r.status)
  console.log('intent:', j.intent, '· status:', j.status)
  console.log('answer:', j.result?.answer ?? j.error)
  for (const l of j.result?.lines ?? []) console.log('  ·', l)
  console.log(j.result?.searched ?? '')
  console.log('apply plan:', j.result?.apply ? `${j.result.apply.kind} — ${j.result.apply.movementIds?.length ?? ''} payments → doc ${j.result.apply.docNumber ?? ''}` : 'none')
  const log = (await svc.from('recon_note_checks').select('model, ok, intent, duration_ms, response').eq('note_id', n.id).order('created_at', { ascending: false }).limit(1)).data[0]
  console.log('log:', log.model, log.ok, log.intent, log.duration_ms + 'ms', 'stop', log.response?.stop_reason, 'served by', log.response?.model)
} else {
  // candidates: per merchant, ≥ 2 payments of the SAME amount in 01–11/2026 whose sum (k of them, k ≥ 2) equals one Paperless doc
  const movs = []
  for (let f = 0; ; f += 1000) { const p = (await svc.from('finance_movements').select('id, txn_date, merchant_norm, description, amount, kind').gte('txn_date', '2026-01-01').lte('txn_date', '2026-11-30').eq('kind', 'spend').order('id').range(f, f + 999)).data; movs.push(...p); if (p.length < 1000) break }
  const exps = (await svc.from('paperless_expenses').select('id, doc_date, supplier, doc_number, amount_total, removed_at').is('removed_at', null)).data
  const ag = (v) => Math.round(Number(v) * 100)
  const groups = new Map()
  for (const m of movs) { const k = `${m.merchant_norm}|${ag(m.amount)}`; groups.set(k, [...(groups.get(k) ?? []), m]) }
  const out = []
  for (const [k, list] of groups) {
    if (list.length < 2) continue
    const a = ag(list[0].amount)
    for (const e of exps) {
      const t = ag(e.amount_total), kk = Math.round(t / a)
      if (kk < 2 || kk > list.length || Math.abs(kk * a - t) > 100 * kk) continue
      if (!M.nameSimilar(list[0].description, e.supplier) && !M.nameSimilar(list[0].merchant_norm, e.supplier)) continue
      out.push({ merchant: list[0].description.trim(), payments: list.length, amount: a, k: kk, doc: e.doc_number, docDate: e.doc_date, supplier: e.supplier, total: t })
    }
  }
  console.log(`candidates (01–11/2026): ${out.length}`)
  for (const o of out) console.log(`  ${o.merchant} — ${o.payments} × ₪${(o.amount / 100).toFixed(2)} · ${o.k} of them = doc ${o.doc} (${o.supplier}, ${o.docDate}) ₪${(o.total / 100).toFixed(2)}`)
}
