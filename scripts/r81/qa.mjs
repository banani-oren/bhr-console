// Repair 81 live QA — [TEST-R81] users + data only (scripts/r81/seed.mjs + seed-data.mjs). Part A: DB/RLS + deployed fn gates,
// "בדיקת הזנות" at 1440 + 1024 (states, actions, filter, P&L dot), Part B: /m/hours at 375/390/430 (admin sees the amount,
// recruiter + מנהלה do not). The cdp guard blocks every Paperless / mail / Microsoft call; only entry-checks may run.
import { createClient } from '@supabase/supabase-js'
import { launch, sleep } from './cdp.mjs'
import { state, env, URL_, sql } from './lib.mjs'
const S = state()
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, extra) } }
const BASE = 'https://app.banani-hr.com'

// ── DB / RLS / edge gates ──
const as = async (role) => { const c = createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } }); const { data, error } = await c.auth.signInWithPassword({ email: S.users[role].email, password: S.users[role].password }); if (error) throw error; return { c, token: data.session.access_token } }
const A = await as('admin'), R = await as('recruiter'), M = await as('administration')
const anon = createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
const ids = S.checks
for (const [n, x] of [['recruiter', R.c], ['מנהלה', M.c], ['anon', anon]]) {
  for (const t of ['entry_checks', 'entry_check_runs', 'entry_check_settings']) {
    const r = await x.from(t).select('*').limit(5)
    ok(`${n} reads nothing from ${t}`, (r.data ?? []).length === 0, JSON.stringify(r.error ?? r.data?.length))
  }
  const u = await x.from('entry_checks').update({ status: 'dismissed', dismissed_reason: 'x' }).eq('id', ids.duplicate).select('id')
  ok(`${n} cannot update entry_checks`, !!u.error || (u.data ?? []).length === 0)
}
ok('admin reads the test findings', ((await A.c.from('entry_checks').select('id').eq('paperless_expense_id', S.expenseId)).data ?? []).length === 3)
ok('admin cannot change message (column grant)', !!(await A.c.from('entry_checks').update({ message: 'x' }).eq('id', ids.duplicate)).error)
ok('admin cannot insert', !!(await A.c.from('entry_checks').insert({ paperless_expense_id: S.expenseId, check_code: 'date', severity: 'warning', message: 'x' })).error)
ok('admin cannot delete (no policy)', ((await A.c.from('entry_checks').delete().eq('id', ids.duplicate).select('id')).data ?? []).length === 0)
let r = await A.c.from('entry_checks').update({ status: 'fixed' }).eq('id', ids.duplicate).select('id')
ok('admin cannot set "fixed"', /bad_status/.test(r.error?.message ?? ''), r.error?.message)
r = await A.c.from('entry_checks').update({ status: 'dismissed', dismissed_reason: '   ' }).eq('id', ids.duplicate).select('id')
ok('dismiss without a reason refused', !!r.error, r.error?.message)
r = await A.c.from('entry_checks').update({ fix_reported_at: '2020-01-01T00:00:00Z' }).eq('id', ids.amount_payment).select('fix_reported_at, fix_reported_by')
ok('fix report stamped by the server (now, admin)', !r.error && r.data[0].fix_reported_by === S.users.admin.id && r.data[0].fix_reported_at > '2026', JSON.stringify(r))
r = await A.c.from('entry_checks').update({ fix_reported_at: null }).eq('id', ids.amount_payment).select('fix_reported_by')
ok('fix report undo clears who', !r.error && r.data[0].fix_reported_by === null)
const call = async (tok, body, extra = {}) => { const x = await fetch(`${URL_}/functions/v1/entry-checks`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...extra }, body: JSON.stringify(body) }); return x.status }
ok('fn: recruiter 403', await call(R.token, { action: 'status' }) === 403)
ok('fn: מנהלה 403', await call(M.token, { action: 'status' }) === 403)
ok('fn: no JWT 401', await call(null, { action: 'status' }) === 401)
ok('fn: admin tick refused 403', await call(A.token, { action: 'tick' }) === 403)
ok('fn: wrong cron secret 403', await call(env.VITE_SUPABASE_ANON_KEY, { action: 'tick' }, { 'x-bhr-cron': 'x'.repeat(40) }) === 403)
ok('fn: admin status 200', await call(A.token, { action: 'status' }) === 200)
const cron = await sql(`select jobname, schedule, active from cron.job where jobname='r81-entry-checks-tick'`)
ok('cron job scheduled Sun–Thu', cron.body[0]?.schedule === '*/10 5-15 * * 0-4' && cron.body[0]?.active)

// ── Part A UI ──
for (const W of [1024, 1440]) {
  const p = await launch('admin', W, { height: 1000 })
  await p.nav(`${BASE}/cashflow?tab=recon&rm=2025-05&ec=1`, 6000)
  ok(`${W}: section rendered`, await p.wait(`!!document.querySelector('[data-testid=entry-checks-table]')`, 15000))
  const order = await p.ev(`[...document.querySelectorAll('[data-testid^=recon-section-],[data-testid=entry-checks]')].map(e=>e.dataset.testid).join(',')`)
  ok(`${W}: order …nopay → בדיקת הזנות → מתועד…`, /recon-section-nopay,entry-checks,recon-section-documented,recon-section-not_required,recon-section-private/.test(order), order)
  ok(`${W}: header "1 שגיאות · 1 אזהרות"`, (await p.text('[data-testid=entry-checks-counts]'))?.includes('1 שגיאות · 1 אזהרות'), await p.text('[data-testid=entry-checks-counts]'))
  ok(`${W}: 2 open rows, error first`, (await p.ev(`[...document.querySelectorAll('[data-testid=entry-check-row]')].map(r=>r.dataset.severity).join(',')`)) === 'error,warning')
  ok(`${W}: fix text "תקן בפייפרלס"`, (await p.text('[data-testid=entry-check-fix]'))?.startsWith('תקן בפייפרלס'))
  ok(`${W}: RTL`, await p.ev(`getComputedStyle(document.querySelector('[data-testid=entry-checks]')).direction==='rtl'`))
  ok(`${W}: no page horizontal scroll`, await p.hscroll())
  ok(`${W}: table fits its card`, await p.ev(`(()=>{const t=document.querySelector('[data-testid=entry-checks-table]');return t.scrollWidth<=t.parentElement.clientWidth+1})()`))
  ok(`${W}: dismissed list (1)`, (await p.text('[data-testid=entry-checks-dismissed-toggle]'))?.includes('(1)'))
  ok(`${W}: scrolled to the section (?ec=1)`, await p.ev(`Math.abs(document.querySelector('[data-testid=entry-checks]').getBoundingClientRect().top) < 400`))
  if (W === 1440) {
    await p.shot('r81-recon-1440')
    // filter
    await p.ev(`(()=>{const s=document.querySelector('[data-testid=entry-checks-filter]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'duplicate');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`); await sleep(400)
    ok('filter: only duplicate', (await p.count('[data-testid=entry-check-row]')) === 1 && (await p.ev(`document.querySelector('[data-testid=entry-check-row]').dataset.code`)) === 'duplicate')
    await p.ev(`(()=>{const s=document.querySelector('[data-testid=entry-checks-filter]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'all');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`); await sleep(400)
    // תוקן בפייפרלס on the warning row
    await p.ev(`document.querySelector('[data-testid=entry-check-row][data-code=amount_payment] [data-testid=entry-check-fixed]').click()`)
    ok('"תוקן בפייפרלס" → "סומן כתוקן … ייבדק בסנכרון הבא"', await p.wait(`(document.querySelector('[data-testid=entry-check-row][data-code=amount_payment] [data-testid=entry-check-fix-reported]')?.innerText??'').includes('ייבדק בסנכרון הבא')`))
    await p.ev(`document.querySelector('[data-testid=entry-check-unfix]').click()`)
    ok('undo → button back', await p.wait(`!!document.querySelector('[data-testid=entry-check-row][data-code=amount_payment] [data-testid=entry-check-fixed]')`))
    // לא בעיה
    await p.ev(`document.querySelector('[data-testid=entry-check-row][data-code=duplicate] [data-testid=entry-check-dismiss]').click()`)
    ok('dismiss dialog opens (RTL)', await p.wait(`document.querySelector('[data-testid=entry-check-dismiss-dialog]')?.getAttribute('dir')==='rtl'`))
    ok('save disabled without a reason', await p.ev(`document.querySelector('[data-testid=entry-check-dismiss-save]').disabled`))
    await p.setInput('[data-testid=entry-check-dismiss-reason]', '[TEST-R81] שתי רכישות שונות'); await sleep(200)
    await p.shot('r81-dismiss-dialog')
    await p.ev(`document.querySelector('[data-testid=entry-check-dismiss-save]').click()`)
    ok('dismissed → header 0 שגיאות', await p.wait(`(document.querySelector('[data-testid=entry-checks-counts]')?.innerText??'').includes('0 שגיאות · 1 אזהרות')`))
    const db = (await sql(`select status, dismissed_reason, dismissed_by from entry_checks where id='${ids.duplicate}'`)).body[0]
    ok('DB: dismissed + reason + who', db.status === 'dismissed' && db.dismissed_reason.includes('שתי רכישות') && db.dismissed_by === S.users.admin.id, JSON.stringify(db))
    await p.ev(`document.querySelector('[data-testid=entry-checks-dismissed-toggle]').click()`); await sleep(300)
    ok('dismissed list shows 2 with reasons', (await p.count('[data-testid=entry-check-dismissed]')) === 2)
    await p.ev(`document.querySelector('[data-testid=entry-check-dismissed][data-id="${ids.duplicate}"] [data-testid=entry-check-undismiss]').click()`)
    ok('"החזר" → back to open', await p.wait(`(document.querySelector('[data-testid=entry-checks-counts]')?.innerText??'').includes('1 שגיאות · 1 אזהרות')`))
    // empty month
    await p.nav(`${BASE}/cashflow?tab=recon&rm=2025-04`, 6000)
    ok('empty month: collapsed with "0 שגיאות · 0 אזהרות"', await p.wait(`(document.querySelector('[data-testid=entry-checks-counts]')?.innerText??'').includes('0 שגיאות · 0 אזהרות')`, 15000))
    await p.ev(`document.querySelector('[data-testid=entry-checks-toggle]').click()`)
    ok('empty month → "לא נמצאו בעיות"', await p.wait(`!!document.querySelector('[data-testid=entry-checks-empty]')`, 15000))
    // real month (read-only look)
    await p.nav(`${BASE}/cashflow?tab=recon&rm=2026-11`, 7000)
    ok('real 11/2026 has findings', await p.wait(`document.querySelectorAll('[data-testid=entry-check-row]').length>0`, 15000), String(await p.count('[data-testid=entry-check-row]')))
    console.log('   11/2026 header:', await p.text('[data-testid=entry-checks-counts]'))
    ok('11/2026 rent finding visible (₪3,217 vs ₪3,211)', await p.ev(`[...document.querySelectorAll('[data-testid=entry-check-message]')].some(e=>e.innerText.includes('3,217.00')&&e.innerText.includes('3,211.00'))`))
    await p.shot('r81-recon-2026-11')
    // error state
    await p.injectNext('rest/v1/entry_checks')
    await p.nav(`${BASE}/cashflow?tab=recon&rm=2025-05`, 6000)
    ok('error state + נסה שוב (section opens itself)', await p.wait(`!!document.querySelector('[data-testid=entry-checks-error]')`, 20000))
    ok('error state: header says "לא נטען", not 0', (await p.text('[data-testid=entry-checks-counts]'))?.includes('לא נטען'))
    p.close()
    // loading state
    const q = await launch('admin', 1440)
    await q.injectNext(null, 'rest/v1/entry_checks', 8000)
    await q.nav(`${BASE}/cashflow?tab=recon&rm=2025-05&ec=1`, 4500)
    ok('loading state', await q.wait(`!!document.querySelector('[data-testid=entry-checks-loading]')`, 6000))
    // P&L dot
    await q.injectNext(null, null, 0)
    await q.nav(`${BASE}/cashflow?tab=pnl&py=2026`, 9000)
    await q.wait(`document.querySelectorAll('[data-testid=pnl-cell]').length>0`, 20000)
    await q.ev(`[...document.querySelectorAll('button[aria-expanded=false]')].forEach(b=>b.click())`); await sleep(800)
    const dots = await q.count('[data-testid=pnl-entry-error]')
    ok('P&L: error dots on cells with open errors', dots > 0, String(dots))
    ok('P&L: dot links to the section', (await q.ev(`document.querySelector('[data-testid=pnl-entry-error]')?.getAttribute('href')`))?.includes('tab=recon') && (await q.ev(`document.querySelector('[data-testid=pnl-entry-error]').getAttribute('href')`)).includes('ec=1'))
    ok('P&L: no page horizontal scroll', await q.hscroll())
    await q.shot('r81-pnl-dot')
    await q.ev(`document.querySelector('[data-testid=pnl-entry-error]').click()`); await sleep(5000)
    ok('P&L dot → recon tab, section in view', await q.wait(`location.search.includes('tab=recon')&&!!document.querySelector('[data-testid=entry-checks]')`, 15000))
    // "בדוק שוב" = a REAL run (writes entry_checks only; the 2025 test findings are outside 2026 → closed as fixed)
    await q.nav(`${BASE}/cashflow?tab=recon&rm=2025-05&ec=1`, 6000)
    await q.wait(`!!document.querySelector('[data-testid=entry-checks-run]')`, 15000)
    await q.ev(`document.querySelector('[data-testid=entry-checks-run]').click()`)
    ok('"בדוק שוב" → result line', await q.wait(`(document.querySelector('[data-testid=entry-checks-run-msg]')?.innerText??'').startsWith('נבדק:')`, 30000), await q.text('[data-testid=entry-checks-run-msg]'))
    console.log('   run:', await q.text('[data-testid=entry-checks-run-msg]'))
    ok('passing findings auto-close (open test rows → fixed)', await q.wait(`!!document.querySelector('[data-testid=entry-checks-empty]')&&(document.querySelector('[data-testid=entry-checks-fixed-count]')?true:true)`, 10000))
    const st = (await sql(`select check_code, status from entry_checks where paperless_expense_id='${S.expenseId}' order by 1`)).body
    ok('DB: open → fixed, dismissed stays dismissed', JSON.stringify(st) === JSON.stringify([{ check_code: 'amount_payment', status: 'fixed' }, { check_code: 'duplicate', status: 'fixed' }, { check_code: 'vat', status: 'dismissed' }]), JSON.stringify(st))
    q.close()
  } else { await p.shot('r81-recon-1024'); p.close() }
}

// ── Part B: /m/hours ──
for (const W of [375, 390, 430]) {
  const p = await launch('admin', W, { height: 844, mobile: true })
  await p.nav(`${BASE}/m/hours`, 6000)
  ok(`admin ${W}: money line`, await p.wait(`!!document.querySelector('[data-testid=m-hours-money]')`, 15000))
  const t = await p.text('[data-testid=m-hours-money]')
  ok(`admin ${W}: "סכום: ₪2,450.63 (לפני מע"מ)"`, /סכום:/.test(t) && t.includes('2,450.63') && t.includes('(לפני מע"מ)'), t)
  ok(`admin ${W}: per-client line (2 priced clients)`, (await p.text('[data-testid=m-hours-money-clients]'))?.includes('1,925.00'))
  ok(`admin ${W}: unpriced hours note`, t.includes('4 שעות של לקוח ללא תעריף'))
  ok(`admin ${W}: summary still has סה"כ שעות + דיווחים`, (await p.text('[data-testid=m-hours-summary]'))?.includes('סה"כ שעות') && (await p.text('[data-testid=m-hours-summary]')).includes('דיווחים'))
  ok(`admin ${W}: no horizontal scroll`, await p.hscroll())
  ok(`admin ${W}: money box inside the card, no overflow`, await p.ev(`(()=>{const m=document.querySelector('[data-testid=m-hours-money]'),c=document.querySelector('[data-testid=m-hours-summary]');const a=m.getBoundingClientRect(),b=c.getBoundingClientRect();return a.left>=b.left-0.5&&a.right<=b.right+0.5&&a.bottom<=b.bottom+0.5&&m.scrollWidth<=m.clientWidth+1})()`))
  await p.shot(`r81-m-hours-admin-${W}`)
  if (W === 375) {
    await p.ev(`document.querySelector('[aria-label="חודש קודם"]').click()`); await sleep(2500)
    ok('admin 11/2026 (only an unpriced client) → no money line', (await p.count('[data-testid=m-hours-money]')) === 0)
  }
  p.close()
  for (const role of ['recruiter', 'administration']) {
    const q = await launch(role, W, { height: 844, mobile: true })
    await q.nav(`${BASE}/m/hours`, 6000)
    await q.wait(`(document.querySelector('[data-testid=m-hours-summary]')?.innerText??'').includes('3')`, 15000)
    ok(`${role} ${W}: summary shows her hours`, (await q.text('[data-testid=m-hours-summary]'))?.includes('3'))
    ok(`${role} ${W}: NO money line`, (await q.count('[data-testid=m-hours-money]')) === 0 && !(await q.ev(`document.body.innerText.includes('לפני מע"מ')`)))
    ok(`${role} ${W}: no horizontal scroll`, await q.hscroll())
    if (W === 375) await q.shot(`r81-m-hours-${role}-375`)
    q.close()
  }
}
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
