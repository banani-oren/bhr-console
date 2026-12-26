// Repair 86 UI QA — [TEST-R86] users + rows (seed.mjs + seed-data.mjs). No edge function is ever reached (cdp guard): Paperless
// answers are scripted. Default = the live app; R86_BASE=http://localhost:4173 for a local preview. Widths + roles run in parallel.
import { launch, sleep } from './cdp.mjs'
import { state, sql } from './lib.mjs'
const S = state(), M = S.movs, E = S.exps
const BASE = process.env.R86_BASE ?? 'https://app.banani-hr.com'
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond === true) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, extra ?? '') } }
const tid = (t) => `document.querySelector('[data-testid=${t}]')`
const txt = (t) => `(${tid(t)}?.innerText ?? '')`
const D = (k, date, supplier, amount) => ({ paperless_doc_id: `TEST-R86-${k}`, doc_date: date, supplier, doc_number: `T86-${k}`, amount_total: amount })
const DOCS = [D('sug', '2025-02-11', 'מפעל הדפוס', '550.00'), D('paid', '2025-02-01', 'אופיס דיפו', '236.00'), D('nopay', '2025-01-09', 'זכוכית ומראות', '999.00')]
const answer = (o = {}, delay = 1500) => ({ json: { ok: true, status: 'ok', fetched: 324, inserted: 0, updated: 324, removed: 0, new_documents: [], ...o }, delay })
const pref = async (user) => (await sql(`select recon_view from recon_user_prefs where profile_id='${S.users[user].id}'`)).body[0]?.recon_view ?? null
const syncs = async (p) => (await p.reqs('paperless-expenses')).filter((r) => r.body?.action === 'sync').length
const inView = (sel) => `(()=>{const e=document.querySelector('${sel}');if(!e)return false;const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()`
const rowSt = (k) => `[...document.querySelectorAll('[data-testid=paperless-check-row]')].find(r=>r.innerText.includes('T86-${k}'))`
const OLD = { call: 90000, ok: 90000 }

async function width(W, part) {
  const user = W === 1440 ? 'admin' : 'admin2'
  const p = await launch(user, W, { height: 1000 })
  const go = async (path, wait = 3500) => { await p.nav(BASE + path, wait); await p.wait(`!!${tid('paperless-check-last')}`, 20000); await p.closePopups() }
  const click = () => p.clickTid('paperless-check-btn')
  const done = () => p.wait(`!!${tid('paperless-check-result')}`, 12000)
  const fresh = (path) => p.clock(OLD).then(() => go(path)) // out of the wait again
  await p.clock(OLD)
  if (part === 'a') {
  // the button on all four tabs
  for (const [name, path] of [['תחזית', '/cashflow'], ['הוצאות קבועות', '/cashflow?tab=expenses'], ['התאמת הוצאות', '/cashflow?tab=recon&rm=2025-02'], ['רווח והפסד', '/cashflow?tab=pnl']]) {
    await go(path)
    ok(`${W} ${name}: button enabled, right text, "עודכן לאחרונה dd/MM/yyyy HH:mm"`, await p.ev(`${tid('paperless-check-btn')}.innerText.trim()==='בדוק מה חדש בפייפרלס' && !${tid('paperless-check-btn')}.disabled && !!${tid('paperless-check-btn')}.querySelector('svg') && /^עודכן לאחרונה \\d\\d\\/\\d\\d\\/\\d{4} \\d\\d:\\d\\d$/.test(${txt('paperless-check-last')})`), await p.text('[data-testid=paperless-check]'))
    ok(`${W} ${name}: no horizontal page scroll, RTL`, await p.hscroll() && await p.ev(`getComputedStyle(${tid('paperless-check')}).direction==='rtl'`))
  }
  await go('/cashflow?tab=recon&rm=2025-02'); await p.shot(`header-${W}`)
  ok(`${W}: the button and its text are fully inside the page`, await p.ev(`(()=>{const r=${tid('paperless-check')}.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()`))
  // a click on the P&L tab with three new documents: loading → countdown → dialog
  await p.clearReqs(); await p.q('paperless-expenses', answer({ inserted: 3, removed: 2, new_documents: DOCS }, 6000))
  await p.ev(`${tid('paperless-check-btn')}.click();${tid('paperless-check-btn')}.click();1`); await sleep(700)
  ok(`${W}: loading — spinner, disabled, "בודק בפייפרלס…"`, await p.ev(`${tid('paperless-check-btn')}.disabled && ${txt('paperless-check-btn')}.includes('בודק בפייפרלס…') && !!${tid('paperless-check-btn')}.querySelector('.animate-spin')`))
  await p.ev(`${tid('cf-tab-recon')}.click();1`)
  ok(`${W}: shared busy — the recon button is busy too`, await p.wait(`!!${tid('recon-sync-btn')}?.disabled && !!${tid('recon-sync-btn')}.querySelector('.animate-spin')`, 5000) && await p.ev(`!${tid('paperless-check-result')}`))
  ok(`${W}: result dialog opens by itself`, await done())
  ok(`${W}: double click = ONE sync call`, await syncs(p) === 1, await syncs(p))
  ok(`${W}: title "נמצאו 3 מסמכים חדשים בפייפרלס"`, await p.ev(`${txt('paperless-check-result')}.includes('נמצאו 3 מסמכים חדשים בפייפרלס')`))
  ok(`${W}: columns`, await p.ev(`[...${tid('paperless-check-table')}.querySelectorAll('th')].map(e=>e.innerText.trim()).join('|')==='תאריך|ספק|מספר מסמך|סכום (כולל מע״מ)|מצב'`))
  ok(`${W}: statuses from the matcher`, await p.wait(`(${rowSt('paid')}?.innerText??'').includes('הותאם לתשלום מ-31/01/2025') && (${rowSt('sug')}?.innerText??'').includes('התאמה מוצעת, ממתינה לאישור שלך') && (${rowSt('nopay')}?.innerText??'').includes('לא נמצא תשלום')`, 15000), await p.text('[data-testid=paperless-check-table]'))
  ok(`${W}: "2 מסמכים נמחקו בפייפרלס"; dialog RTL, fits`, await p.ev(`${txt('paperless-check-removed')}==='2 מסמכים נמחקו בפייפרלס' && getComputedStyle(${tid('paperless-check-result')}).direction==='rtl' && ${tid('paperless-check-table')}.scrollWidth<=${tid('paperless-check-table')}.parentElement.clientWidth`))
  await p.shot(`result-${W}`)
  // rows → recon, saved view "רק מה שחסר"
  await sql(`delete from recon_user_prefs where profile_id='${S.users[user].id}'`)
  if (W === 1440) await p.clickTid('recon-view-missing') // saved view = missing (behind the dialog)
  await sleep(800); const pref0 = await pref(user)
  await p.ev(`${rowSt('paid')}.click();1`)
  ok(`${W}: matched row → the PAYMENT month (01/2025), hidden row shown + highlighted + in view`, await p.wait(`location.search.includes('rm=2025-01') && location.search.includes('row=${M.paid}') && ${inView(`[data-testid=recon-row][data-id="${M.paid}"]`)}`, 12000), await p.ev('location.search'))
  await sleep(2500)
  ok(`${W}: … still in view after the page settled; dialog closed`, await p.ev(`${inView(`[data-testid=recon-row][data-id="${M.paid}"]`)} && !${tid('paperless-check-result')} && document.querySelector('[data-testid=recon-row][data-id="${M.paid}"]').className.includes('ring-amber')`))
  ok(`${W}: … saved view preference untouched`, await pref(user) === pref0, `${pref0} → ${await pref(user)}`)
  await p.shot(`landing-${W}`)
  await p.clickTid('recon-view-missing'); await sleep(900)
  ok(`${W}: … the switch still works after landing (row hidden again)`, await p.ev(`!document.querySelector('[data-testid=recon-row][data-id="${M.paid}"]') && !location.search.includes('show=')`))
  ok(`${W}: wait text next to BOTH buttons, both disabled`, await p.ev(`/^אפשר לבדוק שוב בעוד [67] דק׳$/.test(${txt('paperless-check-wait')}) && ${txt('recon-sync-wait')}===${txt('paperless-check-wait')} && ${tid('paperless-check-btn')}.disabled && ${tid('recon-sync-btn')}.disabled`), await p.text('[data-testid=paperless-check]'))
  ok(`${W}: recon line + its message are where they were`, await p.ev(`${txt('recon-sync')}.includes('הוצאות מפייפרלס:') && ${txt('recon-sync-msg')}==='עודכן מפייפרלס: 324 מסמכים · 3 חדשים · 2 נמחקו בפייפרלס'`), await p.text('[data-testid=recon-sync]'))
  } else {
  // the recon button uses the same flow; suggested + no-payment navigation, from saved view "הכל" (1440) / "missing" (1024)
  if (W === 1440) { await p.clickTid('recon-view-all'); await sleep(900) }
  for (const [k, sel, where] of [['sug', `[data-testid=recon-row][data-id="${M.sug}"]`, 'rm=2025-02'], ['nopay', `[data-testid=recon-exp-row][data-id="${E.nopay}"]`, 'rm=2025-01']]) {
    await fresh('/cashflow?tab=recon&rm=2025-02'); await p.wait(`!!${tid('recon-sync-btn')}`, 20000)
    await p.q('paperless-expenses', answer({ inserted: 3, new_documents: DOCS }, 300)); await p.clickTid('recon-sync-btn'); await done()
    await p.wait(`!!${rowSt(k)} && ${rowSt(k)}.dataset.status!=='pending'`, 15000); await p.ev(`${rowSt(k)}.click();1`)
    ok(`${W}: ${k} row → ${where}, visible + in view`, await p.wait(`location.search.includes('${where}') && ${inView(sel)}`, 12000), await p.ev('location.search'))
  }
  // one document · nothing new · iCode 5 · empty answer · network
  await fresh('/cashflow'); await p.q('paperless-expenses', answer({ inserted: 1, new_documents: [DOCS[2]] }, 300)); await click(); await done()
  ok(`${W}: one document title`, await p.ev(`${txt('paperless-check-result')}.includes('נמצא מסמך חדש אחד בפייפרלס')`))
  ok(`${W}: works from the forecast tab too (status computed there)`, await p.wait(`(${rowSt('nopay')}?.innerText??'').includes('לא נמצא תשלום')`, 20000))
  await fresh('/cashflow'); await p.q('paperless-expenses', answer({}, 300)); await click(); await done()
  ok(`${W}: nothing new — title + the agreed text with N`, await p.ev(`${txt('paperless-check-result')}.includes('אין מסמכים חדשים בפייפרלס') && ${txt('paperless-check-result')}.includes('נבדקו 324 מסמכים מ-01/01/2026 עד היום.') && !${tid('paperless-check-table')}`), await p.text('[data-testid=paperless-check-result]'))
  await p.shot(`nothing-new-${W}`)
  await p.clickTid('paperless-check-close'); await sleep(400); ok(`${W}: "סגור" closes`, await p.ev(`!${tid('paperless-check-result')}`))
  await fresh('/cashflow?tab=expenses'); await p.q('paperless-expenses', { json: { ok: false, code: 'busy', iCode: 5, error: 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות' }, delay: 300 }); await p.clearReqs(); await click(); await done()
  ok(`${W}: iCode 5 — the agreed text + last successful check, one call, no retry`, await p.ev(`${txt('paperless-check-error')}==='פייפרלס עמוסה כרגע. אפשר לנסות שוב בעוד כ-7 דקות' && /הבדיקה המוצלחת האחרונה: \\d\\d\\/\\d\\d\\/\\d{4} \\d\\d:\\d\\d/.test(${txt('paperless-check-result')})`) && await syncs(p) === 1, await p.text('[data-testid=paperless-check-result]'))
  await p.shot(`error-${W}`)
  await fresh('/cashflow'); await p.q('paperless-expenses', { json: { ok: false, code: 'empty', error: 'פייפרלס החזירה רשימה ריקה — הנתונים לא עודכנו' }, delay: 300 }); await click(); await done()
  ok(`${W}: empty answer — Hebrew error`, await p.ev(`${txt('paperless-check-error')}.includes('רשימה ריקה')`))
  await fresh('/cashflow'); await p.q('paperless-expenses', { json: { message: 'x' }, status: 500, delay: 300 }); await click(); await done()
  ok(`${W}: server failure — Hebrew error`, await p.ev(`${txt('paperless-check-error')}.includes('לא ניתן לסנכרן מפייפרלס כרגע')`), await p.text('[data-testid=paperless-check-result]'))
  }
  p.close()
}
async function timing() {
  const p = await launch('admin', 1440, { height: 900 })
  const go = async (path) => { await p.nav(BASE + path, 2500); await p.wait(`!!${tid('paperless-check-last')}`, 20000) }
  await go('/cashflow?tab=expenses')
  // wait from the P&L income sync alone
  await p.clock({ call: 90000, income: 200, ok: 90000 }); await go('/cashflow?tab=expenses')
  ok('wait counts the P&L income sync too (200 s ago → 4 דק׳)', await p.ev(`${txt('paperless-check-wait')}==='אפשר לבדוק שוב בעוד 4 דק׳' && ${tid('paperless-check-btn')}.disabled`), await p.text('[data-testid=paperless-check]'))
  await p.clock({ call: 340, ok: 90000 }); await go('/cashflow?tab=expenses')
  ok('countdown goes 2 → 1 by itself', await p.ev(`${txt('paperless-check-wait')}.includes('בעוד 2 דק׳')`) && await p.wait(`${txt('paperless-check-wait')}.includes('בעוד 1 דק׳')`, 25000), await p.text('[data-testid=paperless-check]'))
  await p.clock({ call: 402, ok: 90000 }); await go('/cashflow?tab=expenses')
  ok('… and the button re-enables itself', await p.ev(`${tid('paperless-check-btn')}.disabled`) && await p.wait(`!${tid('paperless-check-btn')}.disabled && !${tid('paperless-check-wait')}`, 25000))
  // another tab called Paperless after this page loaded → the click checks again and does not call
  await p.clearReqs(); await p.clock({ call: 5, ok: 5 }); await p.clickTid('paperless-check-btn')
  ok('called meanwhile elsewhere → no Paperless call, the wait appears', await p.wait(`${txt('paperless-check-wait')}.includes('בעוד 7 דק׳')`, 8000) && await syncs(p) === 0)
  await p.clock({ call: null, ok: null }); await go('/cashflow?tab=expenses')
  ok('never synced → "טרם סונכרן"', await p.ev(`${txt('paperless-check-last')}==='טרם סונכרן' && !${tid('paperless-check-btn')}.disabled`))
  p.close()
}
async function noAccess(role) {
  const p = await launch(role, 1440, { height: 900 })
  await p.nav(BASE + '/cashflow', 5000)
  ok(`${role}: cannot reach the button (route is admin only)`, await p.ev(`!${tid('paperless-check-btn')} && !location.pathname.startsWith('/cashflow')`), await p.ev('location.pathname'))
  p.close()
}
async function mobile() {
  const p = await launch('admin', 390, { height: 844, mobile: true })
  await p.nav(BASE + '/cashflow', 5000)
  ok('phone: /cashflow is locked to /m, no button', await p.ev(`location.pathname.startsWith('/m') && !${tid('paperless-check-btn')}`), await p.ev('location.pathname'))
  p.close()
}
const only = process.argv[2]
const jobs = { a1440: () => width(1440, 'a'), a1024: () => width(1024, 'a'), b1440: () => width(1440, 'b'), b1024: () => width(1024, 'b'), timing, rest: async () => { await noAccess('recruiter'); await noAccess('administration'); await mobile() } }
// at most 4 browsers at once; b* change / read the saved view of a* → after them
await Promise.all(only ? [jobs[only]()] : [jobs.a1440().then(jobs.b1440), jobs.a1024().then(jobs.b1024), timing(), jobs.rest()])
console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
process.exit()
