// Repair 68 QA — DB: tables, constraints, RLS by role over REST with real JWTs ([TEST-R68] users), the assign RPC gate,
// deployed finance-sync gates. Read-only on real data (the only writes are refused ones).
import { URL_, env, signIn, anon, check, summary, svc, sql } from './lib.mjs'
const tables = ['finance_movements', 'finance_categories', 'finance_category_rules', 'finance_sync_runs', 'finance_sync_files', 'finance_sync_settings']
const roles = { admin: await signIn('admin'), administration: await signIn('administration'), recruiter: await signIn('recruiter') }
const rest = async (token, path, init = {}) => fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${token ?? env.VITE_SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } })
for (const t of tables) {
  const a = await rest(roles.admin.token, `${t}?select=*&limit=1`)
  check(`admin reads ${t}`, a.status === 200 && (await a.json()).length >= (t === 'finance_sync_files' || t === 'finance_sync_runs' ? 0 : 1))
  for (const r of ['administration', 'recruiter']) {
    const x = await rest(roles[r].token, `${t}?select=*&limit=5`)
    const body = await x.json().catch(() => null)
    check(`${r} reads nothing from ${t}`, (x.status === 200 && Array.isArray(body) && body.length === 0) || x.status === 401 || x.status === 403, `${x.status} ${JSON.stringify(body).slice(0, 60)}`)
  }
  const n = await rest(null, `${t}?select=*&limit=5`)
  check(`anon reads nothing from ${t}`, n.status === 401 || n.status === 403 || (n.status === 200 && (await n.json()).length === 0), String(n.status))
}
// writes refused for non-admin
for (const r of ['administration', 'recruiter']) {
  const w = await rest(roles[r].token, 'finance_category_rules', { method: 'POST', body: JSON.stringify({ pattern: '[TEST-R68] x', match_field: 'description', category_id: '00000000-0000-0000-0000-000000000000', priority: 1 }) })
  check(`${r} cannot insert a rule`, w.status >= 400, String(w.status))
  const rpc = await rest(roles[r].token, 'rpc/finance_assign_merchant', { method: 'POST', body: JSON.stringify({ p_merchant: '[test-r68] none', p_category: '00000000-0000-0000-0000-000000000000' }) })
  check(`${r} cannot call finance_assign_merchant`, rpc.status >= 400, String(rpc.status))
}
const ar = await rest(null, 'rpc/finance_assign_merchant', { method: 'POST', body: JSON.stringify({ p_merchant: 'x', p_category: '00000000-0000-0000-0000-000000000000' }) })
check('anon cannot call finance_assign_merchant', ar.status >= 400, String(ar.status))
// admin RPC: bad category → Hebrew error, nothing written
const bad = await rest(roles.admin.token, 'rpc/finance_assign_merchant', { method: 'POST', body: JSON.stringify({ p_merchant: '[test-r68] none', p_category: '00000000-0000-0000-0000-000000000000' }) })
check('admin + unknown category → refused (Hebrew)', bad.status >= 400 && /קטגוריה לא קיימת/.test(await bad.text()))
// constraints
const c1 = await sql(`select count(*)::int n from finance_movements where account_ref !~ '^(mizrahi-business|[0-9]{4})$'`)
check('every account_ref = the bank label or last 4 digits', c1.body?.[0]?.n === 0)
const c2 = await sql(`select count(*)::int n from finance_movements where description ~ '(^|[^0-9])[0-9]{3}-[0-9]{6}([^0-9]|$)'`)
check('no account number inside any stored description', c2.body?.[0]?.n === 0, JSON.stringify(c2.body))
const c3 = await sql(`select count(*)::int n from finance_movements m, finance_sync_settings s where m.source <> 'bank' and m.account_ref = any(s.private_cards)`)
check('no row of a private card stored (settings list)', c3.body?.[0]?.n === 0, JSON.stringify(c3.body))
const c3b = await sql(`select string_agg(distinct source || ':' || account_ref, ',' order by source || ':' || account_ref) c from finance_movements where source <> 'bank'`)
check('card set = the business cards only (Cal private cards never stored)', c3b.body?.[0]?.c === 'amex:3956,cal:1580,cal:3880,cal:7002,max:8425', JSON.stringify(c3b.body))
const c4 = await sql(`select count(*)::int n, count(distinct dedupe_key)::int d from finance_movements`)
check('dedupe keys unique', c4.body?.[0]?.n === c4.body?.[0]?.d, JSON.stringify(c4.body))
const c5 = await sql(`select (select count(*) from finance_categories)::int cats, (select count(*) from finance_categories where savable)::int sav, (select count(*) from finance_category_rules)::int rules`)
check('16 categories (9 savable), ≥ 87 rules', c5.body?.[0]?.cats === 16 && c5.body?.[0]?.sav === 9 && c5.body?.[0]?.rules >= 87, JSON.stringify(c5.body))
const c6 = await sql(`select count(*)::int n from cashflow_expenses where payment_method = 'card'`)
check('card-paid expenses present (mapping applied)', c6.body?.[0]?.n >= 10, JSON.stringify(c6.body))
const c7 = await sql(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'cashflow_expenses_payment_method_check'`)
check('payment_method CHECK exists', /card_ref/.test(c7.body?.[0]?.d ?? ''))
// deployed finance-sync gates
const fn = (token) => fetch(`${URL_}/functions/v1/finance-sync`, { method: 'POST', headers: { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' })
const fa = await fetch(`${URL_}/functions/v1/finance-sync`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
check('finance-sync without a JWT → 401', fa.status === 401, String(fa.status))
for (const r of ['administration', 'recruiter']) { const x = await fn(roles[r].token); check(`finance-sync as ${r} → 403`, x.status === 403, String(x.status)) }
const fx = await fn(roles.admin.token); const fj = await fx.json()
check('finance-sync as an admin without a Microsoft connection → needs_consent + the reconnect message', fj.ok === false && fj.code === 'needs_consent' && fj.error === 'כדי לסנכרן דפי בנק ואשראי — חבר מחדש את חשבון מיקרוסופט (הרשאת קריאת קבצים)', JSON.stringify(fj))
// get_my_mail_connection returns the new fields
const gm = await rest(roles.admin.token, 'rpc/get_my_mail_connection', { method: 'POST', body: '{}' }); const gj = await gm.json()
check('get_my_mail_connection returns files_ok + granted_scopes', 'files_ok' in gj && 'granted_scopes' in gj, JSON.stringify(gj))
// the ms-oauth-start URL asks for the new scopes
const os = await fetch(`${URL_}/functions/v1/ms-oauth-start`, { method: 'POST', headers: { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${roles.admin.token}`, 'Content-Type': 'application/json' }, body: '{}' })
const oj = await os.json().catch(() => ({}))
check('deployed ms-oauth-start asks for Files.Read.All + Mail.ReadWrite (+ the mail scopes)', !!oj.url && new URL(oj.url).searchParams.get('scope') === 'offline_access Mail.Send Mail.ReadWrite Files.Read.All User.Read', JSON.stringify(oj).slice(0, 120))
const orenConn = await sql(`select last_error, granted_scopes, (refresh_token_enc is not null) has_token from ms_mail_connections`)
check('Oren\'s mail connection untouched (no error set)', (orenConn.body ?? []).every((r) => r.last_error === null), JSON.stringify(orenConn.body))
summary()
