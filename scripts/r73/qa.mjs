// Repair 73 — live UI QA (התאמת הוצאות, 03/2025) on app.banani-hr.com (or R70_BASE) with the [TEST-R70] users + synthetic rows of
// scripts/r70/seed-data.mjs. Candidates / forwards / ONE Paperless document are written here by the service role ([TEST-R73]).
// The browser is guarded (cdp.mjs): invoice-mail-search is NEVER reached (mocked), no other function, writes only to
// expense_recon* / supplier_aliases ("זה זה"). Cleans up everything it wrote. Needs: r70 seed.mjs create + seed-data.mjs create.
import { launch, sleep } from './cdp.mjs'
import { check, summary, svc, sql } from '../r70/lib.mjs'

const T = '[TEST-R73]'
const INBOX = (await svc.from('invoice_mail_settings').select('paperless_inbox').single()).data.paperless_inbox
const movs = Object.fromEntries(((await svc.from('finance_movements').select('id, dedupe_key').like('dedupe_key', 'TEST-R70|%')).data).map((m) => [m.dedupe_key.split('|')[1], m.id]))
const ids = Object.values(movs)
const cleanup = async () => {
  await svc.from('invoice_forwards').delete().in('movement_id', ids)
  await svc.from('invoice_candidates').delete().in('movement_id', ids)
  await svc.from('expense_recon_decisions').delete().in('movement_id', ids)
  await svc.from('supplier_aliases').delete().like('merchant_norm', 'test-r70%')
  await svc.from('paperless_expenses').delete().like('dedupe_key', 'api|TEST-R73-%')
}
await cleanup()
const now = new Date().toISOString()
const cand = (k, o) => ({ movement_id: movs[k], month: '2025-03', searched_at: now, attachment_names: [], attachments: [], doc_kind: null, supplier_link: null, prior_forward_at: null, prior_forward_subject: null, status: 'found', score: 90, message_id: `qa-${k}`, sender: 'billing@example.test', sender_name: 'Supplier QA', received_at: '2025-03-15T08:00:00Z', web_link: `https://outlook.office365.com/owa/?ItemID=qa-${k}`, ...o })
let r = await svc.from('invoice_candidates').insert([
  cand('t1', { subject: `${T} Your receipt from Anthropic #1`, attachment_names: ['Invoice-1.pdf'], doc_kind: 'document', attachments: [{ name: 'Invoice-1.pdf', contentType: 'application/pdf', size: 40000, isInline: false, kind: 'document' }] }),
  cand('t2', { subject: `${T} Anthropic #2`, attachment_names: ['Invoice-2.pdf'], doc_kind: 'document' }),
  cand('t3', { subject: `${T} חשבונית HOT`, attachment_names: ['hot-qa.pdf', '~WRD0000.jpg'], doc_kind: 'document' }),
  cand('t4', { subject: `${T} החשבונית מחכה לך באתר`, attachment_names: ['logo.png'], doc_kind: 'no_document', supplier_link: 'https://my.example.test/invoices/77', attachments: [{ name: 'logo.png', contentType: 'image/png', size: 8000, isInline: false, kind: 'signature' }] }),
  cand('t5', { subject: `${T} העברה`, attachment_names: ['transfer.pdf'], doc_kind: 'document', prior_forward_at: '2025-03-21T09:00:00Z', prior_forward_subject: `FW: ${T} העברה` }),
])
if (r.error) throw new Error(r.error.message)
const fwd = (k, result, o = {}) => ({ movement_id: movs[k], message_id: `qa-${k}`, to_address: INBOX, subject: `${T} ${k}`, graph_status: 'sent', created_at: now, attachment_names: [`${k}.pdf`], result, ...o })
r = await svc.from('invoice_forwards').insert([
  fwd('t2', 'ingested', { result_at: now, notification_subject: 'אישור קבלת 1 מסמכים בדואל', result_detail: { count: 1, files: [{ name: 'Invoice-2.pdf', reason: 'received' }] }, created_at: new Date(Date.now() - 60000).toISOString() }),
  fwd('t3', 'duplicate', { result_at: now, notification_subject: 'אף מסמך לא התקבל במערכת', result_detail: { count: 0, files: [{ name: 'hot-qa.pdf', reason: 'duplicate' }, { name: '~WRD0000.jpg', reason: 'signature' }] }, created_at: new Date(Date.now() - 60000).toISOString() }),
])
if (r.error) throw new Error(r.error.message)
// the document "כבר קיים בפייפרלס" points to: same supplier, ₪2.51 more, 34 days later — beyond the normal matcher (₪1)
r = await svc.from('paperless_expenses').insert({ source: 'api', paperless_doc_id: 'TEST-R73-1', period: '2025-04', supplier_ref: 'test-r73-1', account_name: 'טלפון ${T}', amount_ex_vat: '138.14', doc_date: '2025-04-15', supplier: `הוט זיקסטל בעמ ${T}`, doc_number: '7301', amount_total: '163.00', vat: '24.86', dedupe_key: 'api|TEST-R73-1', synced_at: now })
if (r.error) throw new Error(r.error.message)
const docId = (await svc.from('paperless_expenses').select('id').eq('dedupe_key', 'api|TEST-R73-1').single()).data.id

const URL1 = '/cashflow?tab=recon&rm=2025-03'
const rowOf = (k) => `document.querySelector('[data-testid="recon-row"][data-id="${movs[k]}"]')`
const before = ['recon-close', 'recon-pdf', 'recon-month', 'recon-card', 'recon-numbers', 'recon-rhythm', 'recon-sync-btn', 'im-search', 'im-draft', 'im-send-list']

for (const width of [1440, 1024]) {
  const p = await launch('admin', width)
  await p.nav(URL1, 6000); await p.closePopups()
  check(`${width}: panel loads`, await p.wait(`!!document.querySelector('[data-testid="im-panel"]')`, 20000))
  check(`${width}: NO REGRESSION — every Repair 69/70 control is still there`, await p.ev(`${JSON.stringify(before)}.every(t=>!!document.querySelector('[data-testid="'+t+'"]'))`))
  const order = await p.ev(`[...document.querySelectorAll('[data-testid^="recon-section-"]')].map(e=>e.dataset.testid.replace('recon-section-',''))`)
  check(`${width}: NO REGRESSION — sections in the same order`, JSON.stringify(order) === JSON.stringify(['missing', 'suggested', 'nopay', 'documented', 'not_required', 'private']), JSON.stringify(order))
  check(`${width}: RTL`, await p.ev(`getComputedStyle(document.querySelector('[data-testid="im-panel"]')).direction==='rtl'`))
  check(`${width}: no horizontal page scroll`, await p.hscroll())
  if (width === 1024) { await p.shot('r73-1024'); p.close(); break }

  check('counts line: found 1 · forwarded 2 · not found 1 (= the one without a file) · already 1', /נמצאו 1 · הועברו 2 · לא נמצאו 1 \(מתוכם 1 בלי קובץ מצורף\) · כבר בפייפרלס 1/.test(await p.tidText('im-counts')), await p.tidText('im-counts'))
  check('today line: "הועברו היום 2 · נקלטו 1 · כפילות 1 · ללא מסמך 0"', /הועברו היום 2 · נקלטו 1 · כפילות 1 · ללא מסמך 0/.test(await p.tidText('im-today') ?? ''), await p.tidText('im-today'))
  const fr = await p.ev(`[...document.querySelectorAll('[data-testid="im-found-row"]')].map(r=>r.dataset.id)`)
  check('forward list = only the readable, never-sent one (no-document + already-sent excluded)', JSON.stringify(fr) === JSON.stringify([movs.t1]), JSON.stringify(fr))
  check('NO REGRESSION: "העבר לפייפרלס (1)"', /העבר לפייפרלס \(1\)/.test(await p.tidText('im-forward')))
  const nd = await p.tidText('im-nodoc')
  check('"נמצא מייל, אבל החשבונית לא מצורפת" + sender · subject · date', /נמצא מייל, אבל החשבונית לא מצורפת · 1/.test(nd ?? '') && /Supplier QA/.test(nd) && /החשבונית מחכה לך באתר/.test(nd) && /15\/03\/2025/.test(nd), nd)
  check('"פתח באתר הספק" opens the supplier link in a new tab', await p.ev(`(()=>{const a=document.querySelector('[data-testid="im-supplier-link"]');return !!a&&a.target==='_blank'&&a.href==='https://my.example.test/invoices/77'})()`))
  check('"כבר הועבר לפייפרלס ב-21/03/2025"', /כבר הועבר לפייפרלס ב-21\/03\/2025/.test(await p.tidText('im-already') ?? ''), await p.tidText('im-already'))
  // row chips
  check('row: ingested chip "נקלט בפייפרלס"', await p.ev(`(${rowOf('t2')}.querySelector('[data-testid="im-result-chip"]')?.dataset.result)==='ingested'&&/נקלט בפייפרלס/.test(${rowOf('t2')}.innerText)`))
  check('row: duplicate chip "כבר קיים בפייפרלס"', await p.ev(`/כבר קיים בפייפרלס/.test(${rowOf('t3')}.querySelector('[data-testid="im-result-chip"]')?.innerText??'')`))
  const sug = await p.ev(`${rowOf('t3')}.querySelector('[data-testid="recon-dup-suggest"]')?.innerText ?? null`)
  check('row: duplicate → "התאמה מוצעת" = the same supplier\'s document 7301 (₪163.00, 15/04/2025) + "זה זה"', /התאמה מוצעת: הוט זיקסטל בעמ/.test(sug ?? '') && /7301/.test(sug) && /15\/04\/2025/.test(sug) && /זה זה/.test(sug), sug)
  check('row: no-document line + "פתח באתר הספק"', /נמצא מייל, אבל החשבונית לא מצורפת/.test(await p.ev(`${rowOf('t4')}.querySelector('[data-testid="recon-mail-nodoc"]')?.innerText ?? ''`)))
  check('row: "כבר הועבר לפייפרלס ב-21/03/2025"', /כבר הועבר לפייפרלס ב-21\/03\/2025/.test(await p.ev(`${rowOf('t5')}.querySelector('[data-testid="recon-mail-already"]')?.innerText ?? ''`)))
  check('NO REGRESSION: the missing rows keep their actions', await p.ev(`['recon-private','recon-no-invoice','recon-request'].every(t=>!!${rowOf('t1')}.querySelector('[data-testid="'+t+'"]'))`))
  // forwards log
  await p.clickTid('im-log-toggle'); await sleep(400)
  const log = await p.ev(`[...document.querySelectorAll('[data-testid="im-log-row"]')].map(r=>r.dataset.result)`)
  check('forwards log: both forwards with their result', JSON.stringify(log.sort()) === JSON.stringify(['duplicate', 'ingested']), JSON.stringify(log))
  check('forwards log: duplicate row names the duplicated file (not the signature)', await p.ev(`(()=>{const r=[...document.querySelectorAll('[data-testid="im-log-row"]')].find(x=>x.dataset.result==='duplicate');return /hot-qa\\.pdf/.test(r.innerText)&&!/~WRD/.test(r.innerText)})()`))
  await p.shot('r73-1440')
  // no polling when nothing is pending
  await sleep(23000)
  check('no pending forward → no feedback call', !((await p.guard()).im ?? []).some((b) => b.action === 'feedback'))
  // "זה זה" on the duplicate suggestion → confirm_match + alias (writes only expense_recon_decisions / supplier_aliases)
  await p.ev(`${rowOf('t3')}.querySelector('[data-testid="recon-dup-this"]').click()`)
  check('"זה זה" → the row leaves "חסרה חשבונית" (documented; that section is collapsed)', await p.wait(`!document.querySelector('[data-testid="recon-section-missing"] [data-testid="recon-row"][data-id="${movs.t3}"]')`, 10000))
  const dec = (await svc.from('expense_recon_decisions').select('decision, paperless_expense_id, revoked_at').eq('movement_id', movs.t3)).data
  check('decision stored: confirm_match on document 7301', dec.length === 1 && dec[0].decision === 'confirm_match' && dec[0].paperless_expense_id === docId, JSON.stringify(dec))
  const g = await p.guard()
  check('guard: no blocked call, writes only to expense_recon_decisions / supplier_aliases', g.blocked.length === 0 && g.writes.every((w) => ['expense_recon_decisions', 'supplier_aliases'].includes(w.table)), JSON.stringify(g))
  p.close()
}

// polling: a forward pending since a moment ago → the panel asks Paperless's answer (mocked), then refreshes
await svc.from('invoice_forwards').insert(fwd('t1', 'pending', { created_at: new Date().toISOString() }))
{
  const p = await launch('admin', 1440)
  await p.ev(`localStorage.setItem('r73_feedback','1')`)
  await p.nav(URL1, 6000); await p.closePopups()
  check('pending forward: "בודק את תשובת פייפרלס"', /בודק את תשובת פייפרלס/.test(await p.tidText('im-today') ?? ''), await p.tidText('im-today'))
  check('pending row keeps the Repair 70 text "הועבר לפייפרלס — ממתין לקליטה"', /הועבר לפייפרלס — ממתין לקליטה/.test(await p.ev(`${rowOf('t1')}.querySelector('[data-testid="recon-mail-forwarded"]')?.innerText ?? ''`)))
  const ok = await p.wait(`(window.__r62.im||[]).some(b=>b.action==='feedback')`, 30000)
  check('the panel asks for Paperless\'s answer (action feedback) ~20 s after load', ok)
  await sleep(1500)
  const g = await p.guard()
  check('an "ingested" answer → ONE Paperless sync is asked (mocked, blocked by the guard)', g.blocked.filter((b) => b.url.includes('paperless-expenses')).length <= 1 && (g.im ?? []).filter((b) => b.action === 'feedback').length >= 1, JSON.stringify(g.blocked))
  check('the feedback body carries no data but the action', (g.im ?? []).filter((b) => b.action === 'feedback').every((b) => Object.keys(b).join() === 'action'))
  await p.ev(`localStorage.removeItem('r73_feedback')`)
  p.close()
}
// loading + error states of the panel (unchanged Repair 70 behaviour)
{
  const p = await launch('admin', 1440)
  await p.ev(`localStorage.setItem('r66_fail','invoice_forwards')`)
  await p.nav(URL1, 6000); await p.closePopups()
  check('error state: "לא ניתן לטעון את נתוני החיפוש במייל"', await p.wait(`!!document.querySelector('[data-testid="im-error"]')`, 15000))
  await p.ev(`localStorage.removeItem('r66_fail'); localStorage.setItem('r70_delay','6000')`)
  await p.nav(URL1, 2500)
  check('loading state: "טוען חשבוניות במייל…"', await p.wait(`!!document.querySelector('[data-testid="im-loading"]')`, 8000))
  await p.ev(`localStorage.removeItem('r70_delay')`)
  p.close()
}

await cleanup()
const left = (await sql(`select (select count(*) from invoice_candidates c join finance_movements m on m.id=c.movement_id where m.dedupe_key like 'TEST-R70|%')::int c,
  (select count(*) from invoice_forwards f join finance_movements m on m.id=f.movement_id where m.dedupe_key like 'TEST-R70|%')::int f,
  (select count(*) from paperless_expenses where dedupe_key like '%TEST-R73%')::int e, (select count(*) from supplier_aliases where merchant_norm like 'test-r70%')::int a`)).body[0]
check('cleanup: nothing of the QA left', left.c === 0 && left.f === 0 && left.e === 0 && left.a === 0, JSON.stringify(left))
summary()
