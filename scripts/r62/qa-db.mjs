// Repair 62 QA — DB: tables, constraints, seed, RLS by REST with real JWTs (admin / מנהלה / recruiter / anon), audit rows.
// Writes only [TEST-R62] rows, deleted at the end of this script. Settings are restored to their values before the test.
import { sql, signIn, anon, TAG, check, summary } from './lib.mjs'

const q = async (s) => { const r = await sql(s); if (!Array.isArray(r.body)) throw new Error(JSON.stringify(r.body)); return r.body }

// ── schema ──
const cols = await q(`select table_name, column_name, data_type, is_nullable from information_schema.columns where table_name like 'cashflow_%' order by 1, ordinal_position`)
const colsOf = (t) => cols.filter((c) => c.table_name === t).map((c) => c.column_name)
check('cashflow_expenses columns', JSON.stringify(colsOf('cashflow_expenses')) === JSON.stringify(['id', 'name', 'category', 'amount_agorot', 'includes_vat', 'frequency', 'day_of_month', 'start_month', 'end_month', 'installments_count', 'review_note', 'active', 'created_at', 'updated_at']), colsOf('cashflow_expenses').join(','))
check('cashflow_bank_balances columns', JSON.stringify(colsOf('cashflow_bank_balances')) === JSON.stringify(['id', 'as_of', 'amount_agorot', 'note', 'created_by', 'created_at']))
check('cashflow_settings columns', ['vat_rate_bp', 'advance_tax_rate_bp', 'tax_payment_day', 'salary_payment_day', 'include_overdue_in_current_month', 'include_planned_not_invoiced'].every((c) => colsOf('cashflow_settings').includes(c)))
const fk = await q(`select conname, pg_get_constraintdef(oid) d from pg_constraint where conrelid='public.cashflow_bank_balances'::regclass and contype='f'`)
check('bank balance created_by → profiles FK', fk.some((f) => f.d.includes('REFERENCES profiles(id)')))
const seed = (await q(`select count(*)::int n, count(*) filter (where category='private')::int priv, sum(amount_agorot)::bigint total,
  count(*) filter (where review_note is not null)::int review, count(*) filter (where not active)::int inactive,
  count(distinct name)::int names from cashflow_expenses where name not like '${TAG}%'`))[0]
check('seed: 35 rows, 35 distinct names, all active', seed.n === 35 && seed.names === 35 && seed.inactive === 0, JSON.stringify(seed))
check('seed: 2 private, 8 flagged לבדיקה', seed.priv === 2 && seed.review === 8)
check('seed total = ₪107,857 (Σ of the Part D table, agorot)', Number(seed.total) === 10785700)
const spot = await q(`select name, amount_agorot, frequency, day_of_month, includes_vat, start_month::text, installments_count, review_note from cashflow_expenses where name in ('מס הכנסה','Zoom','AllJobs – חשבונית 8825679 (פתוחה)','דרושים (שקנאי נט) – חבילה שנתית','Claude (Anthropic)') order by name`)
const by = Object.fromEntries(spot.map((r) => [r.name, r]))
check('seed: מס הכנסה ₪14,000 flagged "לבדוק עם עידית"', Number(by['מס הכנסה']?.amount_agorot) === 1400000 && by['מס הכנסה'].review_note?.startsWith('לבדוק עם עידית'))
check('seed: Zoom annual from 2027-06, day 25', by.Zoom?.frequency === 'annual' && by.Zoom.start_month === '2027-06-01' && by.Zoom.day_of_month === 25)
check('seed: AllJobs installments ×3 from 2026-12, incl. VAT', by['AllJobs – חשבונית 8825679 (פתוחה)']?.installments_count === 3 && by['AllJobs – חשבונית 8825679 (פתוחה)'].includes_vat)
check('seed: דרושים installments ×5 from 2027-01', by['דרושים (שקנאי נט) – חבילה שנתית']?.installments_count === 5 && by['דרושים (שקנאי נט) – חבילה שנתית'].start_month === '2027-01-01')
check('seed: Claude on day 30 (kept, clamped per month)', by['Claude (Anthropic)']?.day_of_month === 30)
const settings0 = (await q(`select * from cashflow_settings`))
check('settings: exactly one row with the defaults', settings0.length === 1 && settings0[0].vat_rate_bp === 1800 && settings0[0].advance_tax_rate_bp === 1100 && settings0[0].tax_payment_day === 15 && settings0[0].salary_payment_day === 9)
const bal = (await q(`select count(*)::int n from cashflow_bank_balances where coalesce(note,'') not like '${TAG}%'`))[0]
check('no bank balance seeded', bal.n === 0)
const fffd = (await q(`select count(*)::int n from cashflow_expenses where position(chr(65533) in name) > 0 or position(chr(65533) in coalesce(review_note,'')) > 0`))[0]
check('no U+FFFD in seed text', fffd.n === 0)

// ── constraints ──
const bad = async (label, values) => {
  const r = await sql(`insert into cashflow_expenses (name, category, amount_agorot, frequency, day_of_month, start_month, installments_count) values ${values}`)
  check(`constraint rejects ${label}`, !Array.isArray(r.body), typeof r.body === 'object' ? String(r.body.message).slice(0, 80) : '')
}
await bad('unknown category', `('${TAG} x', 'food', 100, 'monthly', 1, '2027-01-01', null)`)
await bad('day 0', `('${TAG} x', 'private', 100, 'monthly', 0, '2027-01-01', null)`)
await bad('start_month not 1st', `('${TAG} x', 'private', 100, 'monthly', 1, '2027-01-05', null)`)
await bad('installments without count', `('${TAG} x', 'private', 100, 'installments', 1, '2027-01-01', null)`)
await bad('count on a monthly row', `('${TAG} x', 'private', 100, 'monthly', 1, '2027-01-01', 3)`)
await bad('negative amount', `('${TAG} x', 'private', -1, 'monthly', 1, '2027-01-01', null)`)
const two = await sql(`insert into cashflow_settings (singleton) values (true)`)
check('constraint rejects a second settings row', !Array.isArray(two.body))

// ── RLS by REST ──
const roles = {}
for (const r of ['admin', 'administration', 'recruiter']) roles[r] = (await signIn(r)).client
roles.anon = anon()
const TABLES = ['cashflow_expenses', 'cashflow_bank_balances', 'cashflow_settings']
for (const [role, c] of Object.entries(roles)) {
  for (const t of TABLES) {
    const r = await c.from(t).select('id').limit(100)
    const n = r.data?.length ?? 0
    if (role === 'admin') check(`RLS ${role} reads ${t}`, !r.error && n > 0 || (t === 'cashflow_bank_balances' && !r.error), `rows=${n}`)
    else check(`RLS ${role} reads nothing from ${t}`, n === 0, r.error ? r.error.message.slice(0, 60) : `rows=${n}`)
  }
  // writes
  const ins = await c.from('cashflow_expenses').insert({ name: `${TAG} rls-${role}`, category: 'private', amount_agorot: 100, frequency: 'one_time', day_of_month: 1, start_month: '2027-05-01' }).select('id')
  const insOk = !ins.error && (ins.data?.length ?? 0) === 1
  check(`RLS ${role} ${role === 'admin' ? 'CAN' : 'cannot'} insert an expense`, role === 'admin' ? insOk : !insOk)
  const insB = await c.from('cashflow_bank_balances').insert({ as_of: '2026-12-01', amount_agorot: 1, note: `${TAG} rls-${role}` }).select('id')
  const insBOk = !insB.error && (insB.data?.length ?? 0) === 1
  check(`RLS ${role} ${role === 'admin' ? 'CAN' : 'cannot'} insert a bank balance`, role === 'admin' ? insBOk : !insBOk)
  if (role !== 'admin') {
    const up = await c.from('cashflow_expenses').update({ amount_agorot: 1 }).eq('name', 'מס הכנסה').select('id')
    check(`RLS ${role} cannot update an expense`, (up.data?.length ?? 0) === 0)
    const del = await c.from('cashflow_expenses').delete().eq('name', 'מס הכנסה').select('id')
    check(`RLS ${role} cannot delete an expense`, (del.data?.length ?? 0) === 0)
    const st = await c.from('cashflow_settings').update({ vat_rate_bp: 1 }).neq('id', '00000000-0000-0000-0000-000000000000').select('id')
    check(`RLS ${role} cannot update settings`, (st.data?.length ?? 0) === 0)
  }
}
const still = (await q(`select amount_agorot from cashflow_expenses where name='מס הכנסה'`))[0]
check('real seed row untouched by the denied writes', Number(still.amount_agorot) === 1400000)
const vat = (await q(`select vat_rate_bp from cashflow_settings`))[0]
check('settings untouched by the denied writes', vat.vat_rate_bp === 1800)

// ── audit on edit (as the TEST admin, through REST) ──
const admin = roles.admin
const t0 = new Date().toISOString()
const mk = await admin.from('cashflow_expenses').insert({ name: `${TAG} audit`, category: 'vehicle', amount_agorot: 12345, frequency: 'monthly', day_of_month: 3, start_month: '2027-02-01' }).select('id').single()
await admin.from('cashflow_expenses').update({ amount_agorot: 22345, review_note: `${TAG} note` }).eq('id', mk.data.id)
const sRow = (await admin.from('cashflow_settings').select('id, include_planned_not_invoiced').single()).data
await admin.from('cashflow_settings').update({ include_planned_not_invoiced: !sRow.include_planned_not_invoiced }).eq('id', sRow.id)
await admin.from('cashflow_settings').update({ include_planned_not_invoiced: sRow.include_planned_not_invoiced }).eq('id', sRow.id)
const bl = await admin.from('cashflow_bank_balances').select('id').like('note', `${TAG}%`).limit(1)
await admin.from('cashflow_expenses').delete().eq('id', mk.data.id)
const audit = await q(`select table_name, action, actor_name, row_label, changes from audit_log where occurred_at >= '${t0}' and table_name like 'cashflow_%' order by id`)
const ex = audit.filter((a) => a.table_name === 'cashflow_expenses')
check('audit: expense insert / update / delete rows', JSON.stringify(ex.map((a) => a.action)) === JSON.stringify(['insert', 'update', 'delete']), ex.map((a) => a.action).join(','))
check('audit: actor = the TEST admin, label = expense name', ex.every((a) => a.actor_name === `${TAG} admin` && a.row_label === `${TAG} audit`))
const upd = ex.find((a) => a.action === 'update')
check('audit: update diff carries amount old→new', upd?.changes?.amount_agorot?.old === 12345 && upd.changes.amount_agorot.new === 22345)
const st = audit.filter((a) => a.table_name === 'cashflow_settings')
check('audit: settings updates logged with label "הגדרות תזרים"', st.length === 2 && st.every((a) => a.row_label === 'הגדרות תזרים'))
const balAudit = await q(`select row_label from audit_log where table_name='cashflow_bank_balances' and actor_name='${TAG} admin' limit 1`)
check('audit: bank balance insert labelled "יתרת בנק · dd/MM/yyyy"', balAudit[0]?.row_label === 'יתרת בנק · 01/12/2026', balAudit[0]?.row_label)
void bl

// ── cleanup of this script's rows ──
await sql(`delete from cashflow_expenses where name like '${TAG}%'`)
await sql(`delete from cashflow_bank_balances where note like '${TAG}%'`)
const left = (await q(`select (select count(*) from cashflow_expenses where name like '${TAG}%')::int e, (select count(*) from cashflow_bank_balances where note like '${TAG}%')::int b`))[0]
check('TEST rows cleaned', left.e === 0 && left.b === 0)
const s1 = (await q(`select vat_rate_bp, advance_tax_rate_bp, tax_payment_day, salary_payment_day, include_overdue_in_current_month, include_planned_not_invoiced from cashflow_settings`))[0]
check('settings equal to before the test', JSON.stringify(s1) === JSON.stringify({ vat_rate_bp: 1800, advance_tax_rate_bp: 1100, tax_payment_day: 15, salary_payment_day: 9, include_overdue_in_current_month: settings0[0].include_overdue_in_current_month, include_planned_not_invoiced: settings0[0].include_planned_not_invoiced }))
summary()
