// Repair 63 QA — DB: the tag column + seed, cashflow_scenario_items (schema, constraints, guard), RLS by REST with real
// JWTs (admin / מנהלה / recruiter / anon), audit rows, and cashflow_apply_scenario() == applyScenario() (TS mirror).
// Writes only [TEST-R63] expenses (+ their scenario items), deleted at the end. Refuses to run the apply test when a
// real (non-TEST) scenario item exists — the RPC applies the whole scenario.
import { sql, signIn, anon, TAG, check, summary } from './lib.mjs'
import { C } from './engine.mjs'

const q = async (s) => { const r = await sql(s); if (!Array.isArray(r.body)) throw new Error(JSON.stringify(r.body)); return r.body }
const esc = (s) => s.replace(/'/g, "''")

// ── schema ──
const cols = (await q(`select column_name from information_schema.columns where table_name='cashflow_scenario_items' order by ordinal_position`)).map((c) => c.column_name)
check('cashflow_scenario_items columns', JSON.stringify(cols) === JSON.stringify(['id', 'expense_id', 'action', 'from_month', 'new_amount_agorot', 'created_by', 'created_at', 'updated_at']), cols.join(','))
const fk = await q(`select pg_get_constraintdef(oid) d from pg_constraint where conrelid='public.cashflow_scenario_items'::regclass and contype in ('f','u')`)
check('expense_id → cashflow_expenses ON DELETE CASCADE + unique', fk.some((f) => /REFERENCES cashflow_expenses\(id\) ON DELETE CASCADE/.test(f.d)) && fk.some((f) => /UNIQUE \(expense_id\)/.test(f.d)))
const tagCol = await q(`select data_type, is_nullable from information_schema.columns where table_name='cashflow_expenses' and column_name='tag'`)
check('cashflow_expenses.tag text NULL', tagCol[0]?.data_type === 'text' && tagCol[0]?.is_nullable === 'YES')
const tags = await q(`select tag, string_agg(name, ' | ' order by name) names, count(*)::int n from cashflow_expenses where tag is not null and name not like '${TAG}%' group by tag order by tag`)
const tg = Object.fromEntries(tags.map((t) => [t.tag, t.names]))
check('tag seed: ai = Claude, OpenAI, Perplexity', tg.ai === 'Claude (Anthropic) | OpenAI (ChatGPT) | Perplexity', tg.ai)
check('tag seed: video = Zoom, office = Microsoft 365', tg.video === 'Zoom' && tg.office === 'Microsoft 365')
check('tag seed: telecom = HOT, סלקום, פלאפון', tg.telecom === 'HOT | סלקום | פלאפון', tg.telecom)
check('tag seed: job_board = AllJobs, דרושים', tg.job_board === 'AllJobs – חשבונית 8825679 (פתוחה) | דרושים (שקנאי נט) – חבילה שנתית')
check('tag seed: 10 tagged rows, 5 tags', tags.reduce((s, t) => s + t.n, 0) === 10 && tags.length === 5)
const badTag = await sql(`update cashflow_expenses set tag = 'Bad Tag' where false`)
check('tag CHECK exists', (await q(`select count(*)::int n from pg_constraint where conname='cashflow_expenses_tag_check'`))[0].n === 1, String(badTag.status))
const rls = (await q(`select relrowsecurity r from pg_class where relname='cashflow_scenario_items'`))[0]
check('RLS enabled on cashflow_scenario_items', rls.r === true)
const fn = (await q(`select prosecdef, proconfig from pg_proc where proname='cashflow_apply_scenario'`))[0]
check('cashflow_apply_scenario is SECURITY INVOKER (RLS applies)', fn.prosecdef === false)
const anonExec = (await q(`select has_function_privilege('anon', 'public.cashflow_apply_scenario()', 'execute') a`))[0]
check('anon cannot execute cashflow_apply_scenario', anonExec.a === false)

// ── [TEST-R63] expenses ──
const realItems = (await q(`select count(*)::int n from cashflow_scenario_items s join cashflow_expenses e on e.id = s.expense_id where e.name not like '${TAG}%'`))[0].n
check('precondition: no real scenario items (the apply test is safe)', realItems === 0)
if (realItems > 0) { summary(); process.exit(1) }
await sql(`delete from cashflow_expenses where name like '${TAG}%'`)
const ins = await q(`insert into cashflow_expenses (name, category, amount_agorot, includes_vat, frequency, day_of_month, start_month, end_month, installments_count, tag) values
  ('${TAG} חודשי להשהיה', 'subscriptions', 10000, true, 'monthly', 5, '2026-12-01', null, null, 'ai'),
  ('${TAG} חודשי לשינוי', 'subscriptions', 20000, false, 'monthly', 28, '2026-10-01', '2027-09-01', null, null),
  ('${TAG} רבעוני לשינוי', 'business_fixed', 30000, true, 'quarterly', 10, '2026-12-01', null, null, null),
  ('${TAG} עתידי להשהיה', 'private', 40000, false, 'monthly', 1, '2027-04-01', null, null, null),
  ('${TAG} שנתי לשינוי מתחילתו', 'vehicle', 50000, false, 'annual', 15, '2027-03-01', null, null, null),
  ('${TAG} תשלומים', 'job_boards', 90000, true, 'installments', 7, '2026-12-01', null, 3, 'job_board')
  returning id, name`)
const id = Object.fromEntries(ins.map((r) => [r.name.replace(`${TAG} `, ''), r.id]))
check('6 TEST expenses created', ins.length === 6)

// ── constraints + guard ──
const badItem = async (label, values) => {
  const r = await sql(`insert into cashflow_scenario_items (expense_id, action, from_month, new_amount_agorot) values ${values}`)
  check(`scenario constraint rejects ${label}`, !Array.isArray(r.body), typeof r.body === 'object' ? String(r.body.message).slice(0, 90) : '')
}
await badItem('unknown action', `('${id['חודשי להשהיה']}', 'stop', '2027-02-01', null)`)
await badItem('from_month not the 1st', `('${id['חודשי להשהיה']}', 'pause', '2027-02-03', null)`)
await badItem('amount action without an amount', `('${id['חודשי להשהיה']}', 'amount', '2027-02-01', null)`)
await badItem('pause with an amount', `('${id['חודשי להשהיה']}', 'pause', '2027-02-01', 100)`)
await badItem('negative amount', `('${id['חודשי להשהיה']}', 'amount', '2027-02-01', -1)`)
await badItem('amount change on installments (guard, Hebrew message)', `('${id['תשלומים']}', 'amount', '2027-01-01', 100)`)
const guardMsg = await sql(`insert into cashflow_scenario_items (expense_id, action, from_month, new_amount_agorot) values ('${id['תשלומים']}', 'amount', '2027-01-01', 100)`)
check('guard message is Hebrew (no U+FFFD)', /הוצאה חוזרת/.test(guardMsg.body?.message ?? '') && !(guardMsg.body?.message ?? '').includes('�'))

// ── RLS by REST ──
const roles = {}
for (const r of ['admin', 'administration', 'recruiter']) roles[r] = (await signIn(r)).client
roles.anon = anon()
const admin = roles.admin
const a1 = await admin.from('cashflow_scenario_items').upsert({ expense_id: id['חודשי להשהיה'], action: 'pause', from_month: '2027-02-01', new_amount_agorot: null }, { onConflict: 'expense_id' }).select('id')
check('RLS admin inserts a scenario item', !a1.error && a1.data?.length === 1, a1.error?.message)
const a2 = await admin.from('cashflow_scenario_items').upsert({ expense_id: id['חודשי להשהיה'], action: 'pause', from_month: '2027-03-01', new_amount_agorot: null }, { onConflict: 'expense_id' }).select('id, from_month')
check('RLS admin upserts the same expense (one row, updated)', !a2.error && a2.data?.[0]?.from_month === '2027-03-01' && a2.data[0].id === a1.data[0].id)
const a3 = await admin.from('cashflow_scenario_items').select('id')
check('RLS admin reads scenario items', !a3.error && a3.data.length >= 1)
for (const role of ['administration', 'recruiter', 'anon']) {
  const c = roles[role]
  const r1 = await c.from('cashflow_scenario_items').select('id')
  check(`RLS ${role} reads no scenario item`, (r1.data?.length ?? 0) === 0, r1.error?.message?.slice(0, 50) ?? `rows=${r1.data?.length}`)
  const r2 = await c.from('cashflow_scenario_items').insert({ expense_id: id['חודשי לשינוי'], action: 'pause', from_month: '2027-02-01' }).select('id')
  check(`RLS ${role} cannot insert a scenario item`, !!r2.error || (r2.data?.length ?? 0) === 0, r2.error?.message?.slice(0, 50))
  const r3 = await c.from('cashflow_scenario_items').delete().eq('id', a1.data[0].id).select('id')
  check(`RLS ${role} cannot delete a scenario item`, (r3.data?.length ?? 0) === 0)
  const r4 = await c.rpc('cashflow_apply_scenario')
  check(`RLS ${role} cannot run cashflow_apply_scenario`, !!r4.error, r4.error?.message?.slice(0, 60))
  const r5 = await c.from('cashflow_expenses').select('id, tag').limit(5)
  check(`RLS ${role} still reads no expense (tag included)`, (r5.data?.length ?? 0) === 0)
}
const still = (await q(`select count(*)::int n from cashflow_scenario_items where id='${a1.data[0].id}'`))[0].n
check('the item survived the other roles', still === 1)

// ── audit ──
const aud = await q(`select action, row_label, parent_id::text p, actor_name, changes from audit_log where table_name='cashflow_scenario_items' and row_id='${a1.data[0].id}' order by id`)
check('audit: insert + update of the scenario item', aud.map((x) => x.action).join(',') === 'insert,update', aud.map((x) => x.action).join(','))
check('audit: label "תרחיש · <expense name>", parent = the expense, actor = the admin', aud[0]?.row_label === `תרחיש · ${TAG} חודשי להשהיה` && aud[0]?.p === id['חודשי להשהיה'] && aud[0]?.actor_name === `${TAG} admin`, `${aud[0]?.row_label} · ${aud[0]?.actor_name}`)
check('audit: the update records from_month old → new', aud[1]?.changes?.from_month?.old === '2027-02-01' && aud[1]?.changes?.from_month?.new === '2027-03-01')

// ── apply: RPC == TS mirror ──
const items = [
  { expense_id: id['חודשי להשהיה'], action: 'pause', from_month: '2027-03-01', new_amount_agorot: null },
  { expense_id: id['חודשי לשינוי'], action: 'amount', from_month: '2027-02-01', new_amount_agorot: 5000 },
  { expense_id: id['רבעוני לשינוי'], action: 'amount', from_month: '2027-02-01', new_amount_agorot: 12345 },
  { expense_id: id['עתידי להשהיה'], action: 'pause', from_month: '2027-01-01', new_amount_agorot: null },
  { expense_id: id['שנתי לשינוי מתחילתו'], action: 'amount', from_month: '2027-01-01', new_amount_agorot: 60000 },
  { expense_id: id['תשלומים'], action: 'pause', from_month: '2027-02-01', new_amount_agorot: null },
]
for (const it of items) {
  const r = await admin.from('cashflow_scenario_items').upsert(it, { onConflict: 'expense_id' }).select('id')
  if (r.error) check(`seed item ${it.action}`, false, r.error.message)
}
const before = (await q(`select * from cashflow_expenses where name like '${TAG}%' order by name`)).map((e) => ({ ...e, amount_agorot: Number(e.amount_agorot) }))
const scen = (await admin.from('cashflow_scenario_items').select('id, expense_id, action, from_month, new_amount_agorot')).data
check('6 scenario items in place', scen.length === 6)
const mirror = C.applyScenario(before, scen)
const occ = (es) => es.flatMap((e) => C.expandExpense({ ...e, start_month: String(e.start_month).slice(0, 10), end_month: e.end_month ? String(e.end_month).slice(0, 10) : null }, '2026-10', '2028-12')
  .map((o) => `${e.name}|${o.date}|${o.amount}`)).sort()
const rpc = await admin.rpc('cashflow_apply_scenario')
check('admin runs cashflow_apply_scenario', !rpc.error, rpc.error?.message)
check('apply summary: 3 paused, 3 changed, 2 new rows', JSON.stringify(rpc.data) === JSON.stringify({ paused: 3, changed: 3, new_rows: 2 }), JSON.stringify(rpc.data))
const after = (await q(`select * from cashflow_expenses where name like '${TAG}%' order by name, start_month`)).map((e) => ({ ...e, amount_agorot: Number(e.amount_agorot) }))
check('apply: 8 rows after (2 copies from the month)', after.length === 8, String(after.length))
const o1 = occ(after), o2 = occ(mirror)
check('apply: every occurrence 10/2026–12/2028 after the RPC == the TS mirror (what the forecast showed)', JSON.stringify(o1) === JSON.stringify(o2), `${o1.length} vs ${o2.length}`)
const pick = (n) => after.filter((e) => e.name === `${TAG} ${n}`)
check('apply: pause → end_month 02/2027', pick('חודשי להשהיה')[0]?.end_month === '2027-02-01')
check('apply: pause before start → inactive', pick('עתידי להשהיה')[0]?.active === false)
check('apply: amount from 02/2027 → old ends 01/2027, copy from 02/2027 keeps end 09/2027', pick('חודשי לשינוי').map((e) => [e.start_month, e.end_month, e.amount_agorot]).join(';') === '2026-10-01,2027-01-01,20000;2027-02-01,2027-09-01,5000')
check('apply: quarterly keeps its phase (copy from 03/2027)', pick('רבעוני לשינוי').map((e) => [e.start_month, e.amount_agorot]).join(';') === '2026-12-01,30000;2027-03-01,12345')
check('apply: amount from before start → the amount itself changes', pick('שנתי לשינוי מתחילתו').map((e) => [e.start_month, e.amount_agorot]).join(';') === '2027-03-01,60000')
check('apply: the copy keeps tag / VAT / day', pick('רבעוני לשינוי')[1]?.includes_vat === true && pick('רבעוני לשינוי')[1]?.day_of_month === 10)
check('apply: scenario cleared', (await q(`select count(*)::int n from cashflow_scenario_items`))[0].n === 0)
const audE = await q(`select action, count(*)::int n from audit_log where table_name='cashflow_expenses' and row_label like '${TAG}%' and occurred_at > now() - interval '10 minutes' group by action order by action`)
check('audit: the apply is logged (updates + inserts of the TEST expenses, actor admin)', audE.some((x) => x.action === 'update') && audE.some((x) => x.action === 'insert'), JSON.stringify(audE))
const audD = await q(`select count(*)::int n from audit_log where table_name='cashflow_scenario_items' and action='delete' and row_label like 'תרחיש · ${esc(TAG)}%' and occurred_at > now() - interval '10 minutes'`)
check('audit: the cleared items are logged as deletes', audD[0].n >= 6, String(audD[0].n))
const r0 = await admin.rpc('cashflow_apply_scenario')
check('apply on an empty scenario = no-op', !r0.error && JSON.stringify(r0.data) === JSON.stringify({ paused: 0, changed: 0, new_rows: 0 }))

// ── cleanup ──
await sql(`delete from cashflow_expenses where name like '${TAG}%'`)
const left = (await q(`select (select count(*) from cashflow_expenses where name like '${TAG}%')::int e, (select count(*) from cashflow_scenario_items)::int s`))[0]
check('cleanup: no TEST expense, no scenario item', left.e === 0 && left.s === 0)
summary()
