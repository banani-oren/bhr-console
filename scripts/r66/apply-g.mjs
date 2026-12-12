// Repair 66 G — clean "יתרות שטרם נוצר להן חיוב" (real data, Oren 2026-12-12). Idempotent. Never touches Paperless
// and never touches a billing event. node scripts/r66/apply-g.mjs [--dry]   (--dry = everything inside a rolled-back tx)
//  G2 אלדר · עוזרת אישית לרוני (נויה מלכה) → fallen via bhr_apply_placement_status (the set_placement_status body; the
//     Repair 48 trigger syncs the net to Σ live events). Date = the day Oren marked it (the real fall date is unknown).
//  G3 אגד · CANVA מתקדמים / G4 אלדר · מנהל מכירות (גלעד שלמה גרמן) / האוניברסיטה הפתוחה → net = Σ non-cancelled events
//     (+ the custom_fields mirror, + commission_amount when it equalled the old net) and a note.
// Every write runs with bhr.audit_actor_name set, so the audit log names this repair (auth.uid() is null here).
import { mkdirSync, writeFileSync } from 'node:fs'
import { sql, svc } from './lib.mjs'
const DRY = process.argv.includes('--dry')
const ACTOR = 'Repair 66 · ניקוי יתרות (אורן 12/12/2026)'
const NOTE = 'יושר מול החיובים בפועל — אורן 12/12/2026'
const FALL = { id: 'b23be2f8-96af-4d85-a712-538f84f947a4', date: '2026-12-12' }
const ALIGN = ['b27403ef-edef-4294-a56f-b727132ebd90', '0e714285-9dcc-4504-90c7-75891ab80d85', '0d0aae23-5554-42fd-a869-216aa0ece361']
const IDS = [FALL.id, ...ALIGN]
const must = (r) => { if (!Array.isArray(r.body)) throw new Error(JSON.stringify(r.body)); return r.body }
const snap = async () => {
  const tx = (await svc.from('transactions').select('id, client_name, position_name, candidate_name, net_invoice_amount, commission_amount, placement_status, placement_status_date, placement_original_net, notes, custom_fields').in('id', IDS)).data
  const ev = (await svc.from('billing_events').select('id, transaction_id, event_index, amount, status, cancelled_reason, invoice_number, receipt_number, payment_date, updated_at').in('transaction_id', IDS).order('event_index')).data
  return tx.map((t) => ({ ...t, events: ev.filter((e) => e.transaction_id === t.id) }))
}
const before = await snap()
console.log('BEFORE', JSON.stringify(before, null, 1))
const q = (s) => s.replace(/'/g, "''")
const stmts = [`select set_config('bhr.audit_actor_name', '${q(ACTOR)}', true)`]
const fall = before.find((t) => t.id === FALL.id)
if (fall.placement_status !== 'not_completed') stmts.push(`select public.bhr_apply_placement_status('${FALL.id}'::uuid, 'not_completed', '${FALL.date}'::date) as fall_result`)
for (const id of ALIGN) {
  const t = before.find((x) => x.id === id)
  const live = t.events.filter((e) => e.status !== 'cancelled').reduce((s, e) => s + Math.round(Number(e.amount) * 100), 0)
  const net = Math.round(Number(t.net_invoice_amount ?? 0) * 100)
  if (net === live) continue
  const v = (live / 100).toFixed(2)
  const comm = t.commission_amount != null && Math.round(Number(t.commission_amount) * 100) === net
  const cf = t.custom_fields ?? {}
  let cfExpr = 'custom_fields'
  if ('net_invoice_amount' in cf) cfExpr = `jsonb_set(${cfExpr}, '{net_invoice_amount}', to_jsonb(${v}::numeric))`
  if ('commission_amount' in cf && Math.round(Number(cf.commission_amount) * 100) === net) cfExpr = `jsonb_set(${cfExpr}, '{commission_amount}', to_jsonb(${v}::numeric))`
  stmts.push(`update public.transactions set net_invoice_amount = ${v}${comm ? `, commission_amount = ${v}` : ''}, custom_fields = ${cfExpr},
    notes = case when coalesce(notes, '') = '' then '${q(NOTE)}' when position('${q(NOTE)}' in notes) > 0 then notes else notes || ' · ${q(NOTE)}' end
    where id = '${id}'`)
}
const t0 = new Date(Date.now() - 1000).toISOString()
if (stmts.length === 1) console.log('nothing to change (already applied)')
else {
  const r = await sql(`begin;\n${stmts.join(';\n')};\n${DRY ? 'rollback' : 'commit'};`)
  console.log(DRY ? 'DRY RUN (rolled back)' : 'APPLIED', JSON.stringify(r.body).slice(0, 600))
}
const after = await snap()
console.log('AFTER', JSON.stringify(after, null, 1))
const audit = DRY ? [] : must(await sql(`select table_name, action, row_label, actor_name, occurred_at, changes from audit_log where occurred_at >= '${t0}' and (row_id in (${IDS.map((i) => `'${i}'`).join(',')}) or parent_id in (${IDS.map((i) => `'${i}'`).join(',')})) order by occurred_at`))
console.log('AUDIT', JSON.stringify(audit, null, 1))
// billing events must be byte-identical (never touched)
const evKey = (s) => JSON.stringify(s.flatMap((t) => t.events).sort((a, b) => a.id.localeCompare(b.id)))
console.log('EVENTS UNCHANGED:', evKey(before) === evKey(after))
mkdirSync('scripts/r66/out', { recursive: true })
if (!DRY) writeFileSync('scripts/r66/out/data-G.json', JSON.stringify({ before, after, audit }, null, 1))
