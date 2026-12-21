// Repair 85 live QA — [TEST-R85] users + synthetic 06/2025 rows only (seed.mjs + seed-data.mjs). The cdp guard blocks every
// Paperless / mail / Microsoft call: invoice-mail-search answers come from a scripted queue, so opening the tab reads no real
// mailbox and no fix leaves. Writes from the browser: the view preference, a decision and an auto-forward rule on TEST rows only.
import { launch, sleep } from './cdp.mjs'
import { state, sql } from './lib.mjs'
const S = state()
const ID = S.movs
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, extra) } }
const URL_M = 'https://app.banani-hr.com/cashflow?tab=recon&rm=2025-06'
const row = (id) => `document.querySelector('[data-testid=recon-row][data-id="${id}"]')`
const has = (id) => `!!${row(id)}`
const inRow = (id, tid) => `${row(id)}?.querySelector('[data-testid=${tid}]')`
const tid = (t) => `document.querySelector('[data-testid=${t}]')`
const openAll = (p) => p.ev(`[...document.querySelectorAll('[data-testid^=recon-toggle-],[data-testid$=-toggle]')].filter(b=>b.getAttribute('aria-expanded')==='false').forEach(b=>b.click());1`)
const pref = async (role) => (await sql(`select recon_view from recon_user_prefs where profile_id='${S.users[role].id}'`)).body[0]?.recon_view ?? null
const SECTIONS = ['missing', 'suggested', 'nopay', 'documented', 'not_required', 'private']
const HEADER = ['recon-month', 'recon-card', 'recon-note-filter', 'recon-close', 'recon-pdf', 'recon-numbers', 'recon-business', 'recon-documented', 'recon-missing', 'recon-vat-risk', 'recon-rhythm', 'recon-sync', 'recon-sync-btn']

for (const W of [1440, 1024]) {
  const p = await launch('admin', W, { height: 1000 })
  await p.nav(URL_M, 6000)
  ok(`${W}: recon tab rendered`, await p.wait(`!!${tid('recon-tab')} && document.querySelectorAll('[data-testid=recon-row]').length>0`, 25000))
  await sleep(1500)
  ok(`${W}: RTL`, await p.ev(`getComputedStyle(${tid('recon-tab')}).direction==='rtl'`))
  ok(`${W}: no page horizontal scroll`, await p.hscroll())
  if (W === 1440) {
    const reqs = await p.reqs('invoice-mail-search')
    ok('opening the tab → ONE automatic search (never ran) + ONE Paperless-answers scan, both blocked by the guard', reqs.filter((r) => r.body.action === 'auto_search').length === 1 && reqs.filter((r) => r.body.action === 'inbox_scan').length === 1, JSON.stringify(reqs.map((r) => r.body.action)))
  }
  // ── A: default "רק מה שחסר" ──
  ok(`${W}: switch present, default = "רק מה שחסר"`, await p.ev(`${tid('recon-view-missing')}?.getAttribute('aria-pressed')==='true' && ${tid('recon-view-all')}?.getAttribute('aria-pressed')==='false'`))
  const line = await p.text('[data-testid=recon-focus-line]')
  const mm = /מוצגים (\d+) מתוך (\d+) · הוסתרו (\d+) שטופלו/.exec(line ?? '')
  ok(`${W}: header "מוצגים N מתוך M · הוסתרו K שטופלו" adds up (N + K = M)`, !!mm && Number(mm[1]) + Number(mm[3]) === Number(mm[2]), line)
  ok(`${W}: the 06/2025 numbers: 3 open of 7 charges, 4 hidden (documented + private + לא דורש + ingested)`, mm && mm[1] === '3' && mm[2] === '7' && mm[3] === '4', line)
  await openAll(p); await sleep(400)
  ok(`${W}: open rows shown (found / Apple / plain missing)`, await p.ev(`${has(ID.found)} && ${has(ID.apple)} && ${has(ID.miss)}`))
  ok(`${W}: done rows hidden (documented, private, לא דורש, forwarded + ingested)`, await p.ev(`!${has(ID.doc)} && !${has(ID.priv)} && !${has(ID.noinv)} && !${has(ID.ing)}`))
  ok(`${W}: "מתועד / לא דורש / פרטי" sections hidden + note with "הצג הכל"`, await p.ev(`!${tid('recon-section-documented')} && !${tid('recon-section-private')} && !${tid('recon-section-not_required')} && !!${tid('recon-show-all')}`))
  ok(`${W}: month picker shows open counts — the same number as the header (3)`, await p.ev(`[...${tid('recon-month')}.options].some(o=>o.value==='2025-06' && o.text.includes('· 3 פתוחים'))`), await p.ev(`[...${tid('recon-month')}.options].find(o=>o.value==='2025-06')?.text`))
  ok(`${W}: entry checks + approved rules still rendered`, await p.ev(`!!${tid('recon-section-rules')}`))
  // ── B: evidence on "נמצא במייל" ──
  const evd = await p.ev(`${inRow(ID.found, 'recon-mail-evidence')}?.innerText ?? null`)
  ok(`${W}: "נמצאה במייל" evidence: sender · date · attachment · "סכום תואם" · "נמצא אוטומטית"`, !!evd && evd.includes('invoice+statements@mail.anthropic.com') && evd.includes('12/06/2025') && evd.includes('Receipt-2291.pdf') && evd.includes('סכום תואם') && evd.includes('נמצא אוטומטית'), evd)
  ok(`${W}: forwarding stays one click away (the mail panel is unchanged)`, await p.ev(`!!document.querySelector('[data-testid^=im-]') || !!document.querySelector('[data-testid*=mail]')`))
  // ── D: portal ──
  if (W === 1440) ok(`${W}: Apple row: "הורד מהאזור האישי" link + steps + "הורדתי והעברתי"`, await p.ev(`(${inRow(ID.apple, 'recon-portal-line')}?.innerText ?? '').includes('הורד מהאזור האישי') && !!${inRow(ID.apple, 'recon-portal-line')}.querySelector('a[href^="https://"]') && !!${inRow(ID.apple, 'recon-portal-done')}`))
  ok(`${W}: non-portal row has no portal line`, await p.ev(`!${inRow(ID.miss, 'recon-portal-line')}`))
  if (W === 1024) ok(`${W}: Apple marked at 1440 → flag on the row, no portal line`, await p.ev(`!!${inRow(ID.apple, 'recon-flag-portal_downloaded')} && !${inRow(ID.apple, 'recon-portal-line')}`))
  if (W === 1440) ok(`${W}: "פורטלים — N חשבוניות להורדה" card with CSV + the TEST Apple charge`, await p.ev(`!!${tid('recon-portals')} && !!${tid('recon-portals-csv')} && [...document.querySelectorAll('[data-testid=recon-portal-charge]')].some(e=>e.innerText.includes('9085') && e.innerText.includes('14/06/2025'))`))
  // ── C: Paperless rejections ──
  ok(`${W}: "פייפרלס — נדחו לאחרונה" card lists the TEST rejections (not the ingested one)`, await p.ev(`(()=>{const r=[...document.querySelectorAll('[data-testid=recon-reject-row]')];const t=r.map(x=>x.innerText).join('|');return t.includes('supplier@vendor-r85.test') && t.includes('billing@linkco-r85.test') && t.includes('img@imgco-r85.test') && t.includes('oren@banani-hr.com') && !t.includes('billing@ok-r85.test')})()`))
  const rr = (s) => `[...document.querySelectorAll('[data-testid=recon-reject-row]')].find(x=>x.innerText.includes('${s}'))`
  ok(`${W}: fix buttons per rejection: file / link / ask PDF / duplicate note`, await p.ev(`!!${rr('supplier@vendor-r85.test')}?.querySelector('[data-testid=recon-fix-file]') && ${rr('supplier@vendor-r85.test')}.innerText.includes('INV-9.pdf') && ${rr('billing@linkco-r85.test')}?.querySelector('[data-testid=recon-fix-link]')?.href==='https://example.com/test-r85/invoice' && !!${rr('img@imgco-r85.test')}?.querySelector('[data-testid=recon-fix-ask]') && ${rr('INV-77.pdf')}.innerText.includes('כבר בפייפרלס')`))
  ok(`${W}: link to "בדיקת הזנות" for "נקלט לא טוב"`, await p.ev(`!!${tid('recon-rejects-ec')}`))
  if (W === 1440) {
    await p.shot('r85-recon-focus-1440')
    // fix "העבר רק את הקובץ" → one guarded call with the event id
    await p.clearReqs()
    await p.q('invoice-mail-search:inbox_fix', { json: { ok: true, sent: true, file: 'INV-9.pdf' } })
    await p.ev(`${rr('supplier@vendor-r85.test')}.querySelector('[data-testid=recon-fix-file]').click()`)
    ok('"העבר רק את הקובץ" → ONE inbox_fix call (forward_file) + success line', await p.wait(`(${tid('recon-rejects-msg')}?.innerText ?? '').includes('INV-9.pdf')`) && (await p.reqs('invoice-mail-search')).filter((r) => r.body.action === 'inbox_fix' && r.body.kind === 'forward_file').length === 1, JSON.stringify(await p.reqs('invoice-mail-search')))
    // auto-forward rule: Oren's click, two steps
    await p.ev(`${inRow(ID.found, 'recon-af-enable')}.click()`); await sleep(300)
    ok('"העבר אוטומטית חשבוניות מ-…" asks first (explains the rule)', await p.ev(`(${inRow(ID.found, 'recon-af-confirm')}?.innerText ?? '').includes('±₪1')`))
    await p.ev(`${inRow(ID.found, 'recon-af-yes')}.click()`)
    ok('… "הפעל" → rule active on the row', await p.wait(`!!${inRow(ID.found, 'recon-af-on')}`, 10000))
    const ap = (await sql(`select kind, supplier_key, revoked_at, approved_by from recon_rule_approvals where supplier_key='[test-r85] anthropic' and revoked_at is null`)).body
    ok('… DB: recon_rule_approvals auto_forward for this supplier only, by the test admin', ap.length === 1 && ap[0].kind === 'auto_forward' && !ap[0].revoked_at && ap[0].approved_by === S.users.admin.id, JSON.stringify(ap))
    await openAll(p); await sleep(400)
    ok('… listed in "כללים שאישרת" as "העברה אוטומטית לפייפרלס"', await p.ev(`[...document.querySelectorAll('[data-testid=rule-item]')].some(e=>e.innerText.includes('העברה אוטומטית לפייפרלס') && e.innerText.includes('[TEST-R85]'))`))
    await p.ev(`[...document.querySelectorAll('[data-testid=rule-item]')].find(e=>e.innerText.includes('העברה אוטומטית לפייפרלס') && e.innerText.includes('[TEST-R85]'))?.querySelector('[data-testid=rule-revoke]')?.click()`)
    ok('… "בטל כלל" revokes it (row offers the rule again)', await p.wait(`!!${inRow(ID.found, 'recon-af-enable')}`, 10000) && (await sql(`select count(*)::int n from recon_rule_approvals where supplier_key='[test-r85] anthropic' and revoked_at is null`)).body[0].n === 0)
    // portal: "הורדתי והעברתי"
    await p.ev(`${inRow(ID.apple, 'recon-portal-done')}.click()`)
    ok('"הורדתי והעברתי" → flag "ממתין לקליטה" on the row, portal line gone', await p.wait(`!!${inRow(ID.apple, 'recon-flag-portal_downloaded')} && !${inRow(ID.apple, 'recon-portal-line')}`, 10000))
    ok('… DB: decision portal_downloaded; the row stays open until Paperless has it', (await sql(`select decision from expense_recon_decisions where movement_id='${ID.apple}' and revoked_at is null`)).body.some((d) => d.decision === 'portal_downloaded') && await p.ev(`${row(ID.apple)}?.dataset.status==='missing' || ${row(ID.apple)}?.dataset.status==='pending_source'`))
    ok('… the TEST charge left the "פורטלים" list', await p.ev(`![...document.querySelectorAll('[data-testid=recon-portal-charge]')].some(e=>e.innerText.includes('14/06/2025') && e.innerText.includes('9085'))`))
    // ── switch to "הכל", remembered ──
    await p.ev(`${tid('recon-view-all')}.click()`); await sleep(1500)
    await openAll(p); await sleep(400)
    ok('"הכל" → every section + every row back', await p.ev(`${SECTIONS.map((s) => `!!${tid('recon-section-' + s)}`).join(' && ')} && ${has(ID.doc)} && ${has(ID.priv)} && ${has(ID.noinv)} && ${has(ID.ing)}`))
    ok('… header line: nothing hidden', /^מוצגים 7 מתוך 7/.test(await p.text('[data-testid=recon-focus-line]') ?? ''), await p.text('[data-testid=recon-focus-line]'))
    ok('… saved per user (recon_user_prefs = all)', (await pref('admin')) === 'all', await pref('admin'))
    await p.nav(URL_M, 7000)
    ok('… reload keeps "הכל"', await p.wait(`${tid('recon-view-all')}?.getAttribute('aria-pressed')==='true'`, 15000))
    // NO REGRESSION: every pre-existing header element and section in "הכל"
    await openAll(p); await sleep(400)
    const missingEls = await p.ev(`JSON.stringify(${JSON.stringify([...HEADER, ...SECTIONS.map((s) => 'recon-section-' + s), 'recon-section-rules', 'recon-batch-request'])}.filter(t=>!document.querySelector('[data-testid='+t+']')))`)
    ok('NO REGRESSION: header controls, numbers, sync line, all 6 sections, rules, batch request present', missingEls === '[]', missingEls)
    ok('… row actions still there (פרטי / לא דורש / בקש / הועלה)', await p.ev(`!!${inRow(ID.miss, 'recon-private')} && !!${inRow(ID.miss, 'recon-no-invoice')} && !!${inRow(ID.miss, 'recon-request')} && !!${inRow(ID.miss, 'recon-uploaded')}`))
    await p.shot('r85-recon-all-1440')
    await p.ev(`${tid('recon-view-missing')}.click()`); await sleep(1500)
    ok('back to "רק מה שחסר" (saved)', (await pref('admin')) === 'missing')
    // ── error state of the rejections card ──
    await p.inject('paperless_inbox_events')
    await p.nav(URL_M, 1) // the injection must survive the navigation
    p.close()
  } else {
    await p.shot('r85-recon-focus-1024')
    ok('1024: the action column still fits (no page scroll after opening every section)', await p.hscroll())
    p.close()
  }
}
// error + empty states (fresh browser, failure injected before the app loads)
{
  const p = await launch('admin', 1440, { height: 1000 })
  await p.injectNext('paperless_inbox_events')
  await p.nav(URL_M, 8000)
  await p.wait(`!!${tid('recon-rejects-toggle')}`, 20000)
  await p.ev(`${tid('recon-rejects-toggle')}.click()`); await sleep(500)
  ok('error state: rejections card shows a Hebrew error when the read fails', await p.wait(`!!${tid('recon-rejects-error')}`, 15000))
  ok('… the rest of the tab still works', await p.ev(`document.querySelectorAll('[data-testid=recon-row]').length>0`))
  p.close()
}
// recruiter: no recon tab at all (route admin only)
{
  const p = await launch('recruiter', 1440, { height: 900 })
  await p.nav(URL_M, 6000)
  ok('recruiter: no recon tab (admin-only route)', await p.ev(`!${tid('recon-tab')}`))
  p.close()
}
console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
