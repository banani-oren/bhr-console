// Repair 53 QA — engine parity, payload content, RLS, RPC rule. [TEST-R53] data; real data READ-ONLY (Noa via service role).
// node scripts/r53/qa-db.mjs
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
import { URL_, env, check, done, signIn, state, svc, sql, todayJ } from './lib.mjs'

const s = state()
const T = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const entry = `${T}/r53-entry.ts`
writeFileSync(entry, `export * from '${resolve('src/lib/bonus.ts').split('\\').join('/')}'\nexport * from '${resolve('src/lib/bonusMonth.ts').split('\\').join('/')}'\n`)
const out = `${T}/r53-bonus.mjs`
writeFileSync(`${T}/r53-supabase-stub.ts`, 'export const supabase = undefined as never'+String.fromCharCode(10))
await build({ input: entry, resolve: { alias: { '@/lib/supabase': `${T}/r53-supabase-stub.ts`, './supabase': `${T}/r53-supabase-stub.ts`, '@': resolve('src') } }, platform: 'node', transform: { define: { 'import.meta.env.VITE_SUPABASE_URL': '"http://localhost"', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '"x"' } }, output: { file: out, format: 'esm' }, logLevel: 'silent' })
const B = await import(pathToFileURL(out).href + '?t=' + Date.now())
const todayKey = todayJ().slice(0, 7)

// "/bonuses" = exactly what Bonuses.tsx computes for an employee + month (same fetch, same normalizeLead filter, same engine).
const allEvents = await B.fetchBonusEvents(svc)
const bonusesPage = (fullName, tiers, month) => {
  const mine = allEvents.filter((e) => B.normalizeLead(e.service_lead) === B.normalizeLead(fullName))
  const ledger = B.buildLedgerFromDeals(B.buildBonusDeals(mine, todayKey), tiers, todayKey)
  const m = ledger.get(month)
  return { actualRevenue: m?.actualRevenue ?? 0, actualBonus: m?.actualBonus ?? 0, deals: (m?.deals ?? []).filter((d) => d.kind === 'actual').map((d) => d.transaction_id).sort() }
}
const fn = async (token, body) => {
  const r = await fetch(`${URL_}/functions/v1/my-bonus-overview`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: env.VITE_SUPABASE_ANON_KEY, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, json: await r.json().catch(() => null), text: '' }
}

// ── 1. engine parity: [TEST-R53] recruiter ──
const ui = await signIn('ui')
const TIERS = [{ min: 10000, bonus: 1000 }, { min: 25000, bonus: 2500 }]
const txId = Object.fromEntries(s.tx.map((t) => [t.tag, t.id]))
const expect = { '2026-11': { total: 20000, bonus: 1000, tier: 10000, deals: [txId.A] }, '2026-10': { total: 8000, bonus: 0, tier: null, deals: [txId.C] }, [todayKey]: { total: 5000, bonus: 0, tier: null, deals: [txId.D] } }
for (const [month, ex] of Object.entries(expect)) {
  const r = await fn(ui.token, { month })
  const mb = r.json?.month_bonus
  const page = bonusesPage(s.users.ui.name, TIERS, month)
  const local = B.buildMonthBonus(allEvents.filter((e) => B.normalizeLead(e.service_lead) === B.normalizeLead(s.users.ui.name)), TIERS, true, month, todayKey)
  check(`[${month}] edge 200 + month_bonus`, r.status === 200 && !!mb, r.status)
  check(`[${month}] section = expected (total ${ex.total}, bonus ${ex.bonus}, tier ${ex.tier}, deals ${ex.deals.length})`,
    mb && mb.counted_total === ex.total && mb.bonus === ex.bonus && mb.tier_min === ex.tier && JSON.stringify(mb.deals.map((d) => d.deal_id).sort()) === JSON.stringify(ex.deals.sort()), mb)
  check(`[${month}] section == /bonuses (revenue ${page.actualRevenue}, bonus ${page.actualBonus})`,
    mb && mb.counted_total === page.actualRevenue && mb.bonus === page.actualBonus && JSON.stringify(mb.deals.map((d) => d.deal_id).sort()) === JSON.stringify(page.deals), { mb, page })
  check(`[${month}] edge payload == browser builder (admin side)`, JSON.stringify(mb) === JSON.stringify(local), { mb, local })
  check(`[${month}] is_current ${month === todayKey}`, mb?.is_current === (month === todayKey))
}
check('partly-paid deal B counts in no month', [ '2026-10', '2026-11', todayKey ].every((m) => !bonusesPage(s.users.ui.name, TIERS, m).deals.includes(txId.B)))
{
  const r = await fn(ui.token, { month: '2026-11' })
  const mbTxt = JSON.stringify(r.json.month_bonus)
  check('month_bonus deal keys are identification only', r.json.month_bonus.deals.every((d) => Object.keys(d).sort().join() === 'candidate_name,client_name,deal_id,position_name,position_number'), r.json.month_bonus.deals[0])
  check('month_bonus has no amount / invoice / payment date / supplier / income field', !/amount|invoice|payment|supplier|income|due_date|billing/i.test(mbTxt), mbTxt)
  check('month_bonus values: no per-deal ₪ (6000 / 14000 / 20000 only as the total)', !mbTxt.includes('6000') && !mbTxt.includes('14000') && (mbTxt.match(/20000/g) ?? []).length === 1, mbTxt)
  const r0 = await fn(ui.token, {})
  check('no month → overview unchanged (no month_bonus key)', r0.status === 200 && !('month_bonus' in r0.json) && 'upcoming' in r0.json)
  const rb = await fn(ui.token, { month: '2026-13' })
  check('bad month → ignored (no month_bonus)', rb.status === 200 && !('month_bonus' in rb.json))
  const rf = await fn(ui.token, { month: '2027-03' })
  check('future month → empty section, bonus 0', rf.json.month_bonus?.bonus === 0 && rf.json.month_bonus.deals.length === 0)
  const rl = await fn(ui.token, { month: '2026-11', lead_name: 'נועה פולק' })
  check('a recruiter cannot ask for another lead (lead_name ignored → own data)', JSON.stringify(rl.json.month_bonus) === JSON.stringify(r.json.month_bonus))
}
// no model
{
  const nm = await signIn('nomodel')
  const r = await fn(nm.token, { month: '2026-11' })
  check('no bonus_model → has_model false, nothing listed', r.status === 200 && r.json.month_bonus?.has_model === false && r.json.month_bonus.deals.length === 0 && r.json.month_bonus.bonus === 0, r.json?.month_bonus)
}

// ── 2. REST: the recruiter gains no table access ──
for (const t of ['billing_events', 'transactions', 'clients', 'paperless_clients', 'billing_event_emails']) {
  const r = await fetch(`${URL_}/rest/v1/${t}?select=*&limit=5`, { headers: { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${ui.token}` } })
  const j = await r.json().catch(() => null)
  check(`recruiter REST ${t} → no rows`, Array.isArray(j) ? j.length === 0 : r.status >= 400, { status: r.status, n: Array.isArray(j) ? j.length : j })
}
{
  const r = await fetch(`${URL_}/rest/v1/profiles?select=id,bonus_model&id=neq.${ui.id}`, { headers: { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${ui.token}` } })
  const j = await r.json()
  check('recruiter cannot read OTHER profiles\' bonus_model (unchanged)', Array.isArray(j) && j.every((p) => p.bonus_model == null), j.length)
}

// ── 3. real data, READ-ONLY: Noa (service-role QA parity path; no write) ──
{
  const { data: noa } = await svc.from('profiles').select('full_name, bonus_model').eq('full_name', 'נועה פולק').single()
  for (const month of ['2026-11', '2026-10']) {
    const r = await fn(env.SUPABASE_SERVICE_ROLE_KEY, { lead_name: noa.full_name, month })
    const mb = r.json?.month_bonus
    const page = bonusesPage(noa.full_name, noa.bonus_model?.tiers ?? [], month)
    check(`Noa ${month}: section == /bonuses`, mb && mb.counted_total === page.actualRevenue && mb.bonus === page.actualBonus && JSON.stringify(mb.deals.map((d) => d.deal_id).sort()) === JSON.stringify(page.deals), { mb, page })
    console.log(`   Noa ${month}: has_model=${mb?.has_model} counted_total=₪${mb?.counted_total} tier_min=${mb?.tier_min} bonus=₪${mb?.bonus} deals=${mb?.deals.length}`)
    for (const d of mb?.deals ?? []) console.log(`     · ${B.monthBonusDealLine(d)}`)
  }
}

// ── 4. RPC: approval requests only for ended months ──
{
  const ad = await signIn('admin')
  const call = async (pid, month) => {
    const r = await fetch(`${URL_}/rest/v1/rpc/request_attendance_approval`, { method: 'POST', headers: { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${ad.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ p_profile_id: pid, p_month: month }) })
    return { status: r.status, j: await r.json().catch(() => null) }
  }
  const cur = await call(s.users.nomodel.id, `${todayKey}-01`)
  check('RPC refuses the CURRENT month (Hebrew reason)', cur.status >= 400 && cur.j?.message === 'ניתן לשלוח לאישור רק חודש שהסתיים', cur)
  const fut = await call(s.users.nomodel.id, '2027-01-01')
  check('RPC refuses a FUTURE month', fut.status >= 400 && fut.j?.message === 'ניתן לשלוח לאישור רק חודש שהסתיים', fut)
  const past = await call(s.users.nomodel.id, '2026-10-01')
  check('RPC accepts an ENDED month', past.status === 200 && past.j?.status === 'requested', past)
  await svc.from('attendance_month_approvals').delete().eq('profile_id', s.users.nomodel.id)
  const real = await sql(`select count(*) n from attendance_month_approvals a join profiles p on p.id=a.profile_id where p.full_name not like '[TEST-R53]%' and a.month >= date_trunc('month', bhr_today_il())`)
  console.log('   existing real requests for the current/future month:', real.body[0].n)
}
done()
