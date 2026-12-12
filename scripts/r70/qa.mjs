// Repair 70 — live UI QA of the "חשבוניות במייל" panel (התאמת הוצאות, 03/2025) on app.banani-hr.com (or R70_BASE) with the
// [TEST-R70] users + the synthetic rows of seed-data.mjs. Candidates / a forward are written here by the service role ([TEST-R70]
// movements only). The browser is guarded (cdp.mjs): invoice-mail-search is NEVER reached (mocked answers), no other function,
// no write outside expense_recon* / supplier_aliases. Needs: seed.mjs create + seed-data.mjs create.
import { launch, sleep } from './cdp.mjs'
import { check, summary, svc } from './lib.mjs'

const movs = Object.fromEntries(((await svc.from('finance_movements').select('id, dedupe_key').like('dedupe_key', 'TEST-R70|%')).data).map((m) => [m.dedupe_key.split('|')[1], m.id]))
const ids = Object.values(movs)
await svc.from('invoice_forwards').delete().in('movement_id', ids)
await svc.from('invoice_candidates').delete().in('movement_id', ids)
const now = new Date().toISOString()
const cand = (k, o) => ({ movement_id: movs[k], month: '2025-03', searched_at: now, attachment_names: [], ...o })
const found = (k, id, subject, sender, at, att) => cand(k, { status: 'found', score: 90, message_id: id, subject, sender, sender_name: sender.split('@')[0], received_at: at, attachment_names: att, web_link: `https://outlook.office365.com/owa/?ItemID=${id}` })
let r = await svc.from('invoice_candidates').insert([
  found('t1', 'qa-a10', '[TEST-R70] Your receipt from Anthropic #1', 'invoice@mail.anthropic.com', '2025-03-10T10:00:00Z', ['Invoice-1.pdf', 'image001.png']),
  found('t3', 'qa-hot', '[TEST-R70] חשבונית מס HOT', 'billing@hot.net.il', '2025-03-13T07:00:00Z', ['hot.pdf']),
  found('t2', 'qa-a25', '[TEST-R70] Your receipt from Anthropic #2', 'invoice@mail.anthropic.com', '2025-03-25T10:00:00Z', ['Invoice-2.pdf']),
  cand('t4', { status: 'not_found', score: 10 }), cand('t5', { status: 'not_found', score: 0 }),
])
if (r.error) throw new Error(r.error.message)
r = await svc.from('invoice_forwards').insert({ movement_id: movs.t2, message_id: 'qa-a25', to_address: 'bk_lqwrbl0tjn@mail.paperless.tax', subject: '[TEST-R70]', graph_status: 'sent' })
if (r.error) throw new Error(r.error.message)

const URL1 = '/cashflow?tab=recon&rm=2025-03'
const rowOf = (k) => `document.querySelector('[data-testid="recon-row"][data-id="${movs[k]}"]')`
const before = ['recon-close', 'recon-pdf', 'recon-month', 'recon-card', 'recon-numbers', 'recon-rhythm', 'recon-sync-btn']

// ── admin 1440 ──
{
  const p = await launch('admin', 1440)
  await p.nav(URL1, 6000); await p.closePopups()
  check('panel loads', await p.wait(`!!document.querySelector('[data-testid="im-panel"]')`, 20000))
  check('NO REGRESSION: every Repair 69 header control is still there', await p.ev(`${JSON.stringify(before)}.every(t=>!!document.querySelector('[data-testid="'+t+'"]'))`))
  const order = await p.ev(`[...document.querySelectorAll('[data-testid^="recon-section-"]')].map(e=>e.dataset.testid.replace('recon-section-',''))`)
  check('NO REGRESSION: sections in the same order', JSON.stringify(order) === JSON.stringify(['missing', 'suggested', 'nopay', 'documented', 'not_required', 'private']), JSON.stringify(order))
  check('panel sits between the header card and the first section', await p.ev(`(()=>{const pn=document.querySelector('[data-testid="im-panel"]'),s=document.querySelector('[data-testid="recon-section-missing"]');return !!(pn.compareDocumentPosition(s)&Node.DOCUMENT_POSITION_FOLLOWING)&&!!(document.querySelector('[data-testid="recon-numbers"]').compareDocumentPosition(pn)&Node.DOCUMENT_POSITION_FOLLOWING)})()`))
  check('RTL', await p.ev(`getComputedStyle(document.querySelector('[data-testid="im-panel"]')).direction==='rtl'`))
  check('no horizontal page scroll at 1440', await p.hscroll())
  const btns = await p.ev(`['im-search','im-draft','im-send-list'].map(t=>document.querySelector('[data-testid="'+t+'"]')?.innerText.trim())`)
  check('buttons: חפש חשבוניות במייל · הכן מייל לעידית · שלח לי רשימת חוסרים', JSON.stringify(btns) === JSON.stringify(['חפש חשבוניות במייל', 'הכן מייל לעידית', 'שלח לי רשימת חוסרים']), JSON.stringify(btns))
  check('counts: נמצאו 2 · הועברו 1 · לא נמצאו 2', /נמצאו 2 · הועברו 1 · לא נמצאו 2/.test(await p.tidText('im-counts')), await p.tidText('im-counts'))
  const fr = await p.ev(`[...document.querySelectorAll('[data-testid="im-found-row"]')].map(r=>r.dataset.id)`)
  check('found list: the 2 found (not the forwarded), largest amount first', JSON.stringify(fr) === JSON.stringify([movs.t1, movs.t3]), JSON.stringify(fr))
  check('found row: subject · sender · date · file names (signature images hidden) · "פתח באאוטלוק"', await p.ev(`(()=>{const t=document.querySelector('[data-testid="im-found-row"]').innerText;return /Your receipt from Anthropic #1/.test(t)&&/10\\/03\\/2025/.test(t)&&/Invoice-1\\.pdf/.test(t)&&!/image001/.test(t)&&/פתח באאוטלוק/.test(t)})()`))
  check('found row link opens Outlook in a new tab', await p.ev(`(()=>{const a=document.querySelector('[data-testid="im-open-mail"]');return a.target==='_blank'&&/ItemID=qa-a10/.test(a.href)})()`))
  check('missing rows: "נמצאה במייל" / "הועבר לפייפרלס — ממתין לקליטה" / "לא נמצאה במייל"', await p.ev(`!!${rowOf('t1')}.querySelector('[data-testid="recon-mail-found"]')&&/הועבר לפייפרלס — ממתין לקליטה/.test(${rowOf('t2')}.querySelector('[data-testid="recon-mail-forwarded"]')?.innerText??'')&&!!${rowOf('t4')}.querySelector('[data-testid="recon-mail-not-found"]')`))
  check('NO REGRESSION: the missing rows keep all four actions', await p.ev(`['recon-private','recon-no-invoice','recon-request'].every(t=>!!${rowOf('t1')}.querySelector('[data-testid="'+t+'"]'))`))
  await p.shot('im-1440')

  // forward: uncheck one → (1) → confirm dialog → body = exactly the chosen id
  check('forward button "העבר לפייפרלס (2)"', /העבר לפייפרלס \(2\)/.test(await p.tidText('im-forward')))
  await p.ev(`document.querySelectorAll('[data-testid="im-check"]')[1].click()`); await sleep(300)
  check('uncheck → "(1)"', /\(1\)/.test(await p.tidText('im-forward')))
  await p.clickTid('im-forward'); await sleep(600)
  const dlg = await p.tidText('im-confirm')
  check('confirm dialog: supplier · date · amount · subject of each + the Paperless address', /ANTHROPIC CLAUDE SUB · 10\/03\/2025 · [^\n]*335\.47/.test(dlg ?? '') && /Your receipt from Anthropic #1/.test(dlg) && /bk_lqwrbl0tjn@mail\.paperless\.tax/.test(dlg) && (await p.count('[data-testid="im-confirm-row"]')) === 1, dlg)
  check('confirm dialog RTL', await p.ev(`getComputedStyle(document.querySelector('[data-testid="im-confirm"]')).direction==='rtl'`))
  await p.shot('im-confirm')
  check('nothing called before the confirm click', !((await p.guard()).im ?? []).some((b) => b.action === 'forward'))
  await p.clickTid('im-confirm-go'); await sleep(1500)
  const fw = ((await p.guard()).im ?? []).filter((b) => b.action === 'forward')
  check('ONE forward call with exactly the chosen id', fw.length === 1 && JSON.stringify(fw[0].movement_ids) === JSON.stringify([movs.t1]), JSON.stringify(fw))
  check('success message "הועברו לפייפרלס 1 חשבוניות — ממתינות לקליטה"', /הועברו לפייפרלס 1 חשבוניות — ממתינות לקליטה/.test(await p.tidText('im-msg') ?? ''))

  // search
  await p.clickTid('im-search'); await sleep(1500)
  const se = ((await p.guard()).im ?? []).filter((b) => b.action === 'search')
  check('search → ONE call {month 2025-03, fresh}', se.length === 1 && se[0].month === '2025-03' && se[0].fresh === true)
  check('search result line', /נבדקו 5 חיובים · נמצאו במייל 2/.test(await p.tidText('im-msg') ?? ''), await p.tidText('im-msg'))

  // send list: now / queued
  await p.clickTid('im-send-list'); await sleep(1200)
  check('send list → "נשלחה אליך רשימת חוסרים (2 שורות)"', /נשלחה אליך רשימת חוסרים \(2 שורות\)/.test(await p.tidText('im-msg') ?? ''))
  await p.ev(`localStorage.setItem('r70_queue','1')`)
  await p.clickTid('im-send-list'); await sleep(1200)
  check('outside working hours → "הרשימה תישלח ב-13/12/2026 09:00"', /תישלח ב-13\/12\/2026 09:00/.test(await p.tidText('im-msg') ?? ''), await p.tidText('im-msg'))
  await p.ev(`localStorage.removeItem('r70_queue')`)
  // error from the function
  await p.ev(`localStorage.setItem('r70_fail','send_missing')`)
  await p.clickTid('im-send-list'); await sleep(1200)
  check('function error → Hebrew error line (red)', await p.ev(`(()=>{const e=document.querySelector('[data-testid="im-msg"]');return /החיבור למיקרוסופט פג/.test(e.innerText)&&e.className.includes('red')})()`))
  await p.ev(`localStorage.removeItem('r70_fail')`)

  // draft to Idit: address not confirmed → dialog (find → pick → confirm) → draft with the PDF
  await p.clickTid('im-draft'); await sleep(1500)
  check('first time: the address dialog opens and finds עידית', await p.wait(`/idit@example\\.test/.test(document.querySelector('[data-testid="im-idit-dialog"]')?.innerText??'')`, 5000))
  check('address dialog RTL, email input LTR', await p.ev(`getComputedStyle(document.querySelector('[data-testid="im-idit-dialog"]')).direction==='rtl'&&document.querySelector('[data-testid="im-idit-email"]').dir==='ltr'`))
  await p.shot('im-idit')
  await p.clickTid('im-idit-save')
  check('draft created → "הטיוטה מחכה בתיבת הטיוטות באאוטלוק" + link', await p.wait(`/הטיוטה מחכה בתיבת הטיוטות באאוטלוק/.test(document.querySelector('[data-testid="im-msg"]')?.innerText??'')&&/qa-draft/.test(document.querySelector('[data-testid="im-draft-link"]')?.href??'')`, 15000))
  const g = await p.guard()
  const setI = (g.im ?? []).find((b) => b.action === 'set_idit'), dr = (g.im ?? []).find((b) => b.action === 'draft_idit')
  check('set_idit with the picked address', setI?.email === 'idit@example.test')
  check('draft_idit carries the month and a real PDF (base64 of "%PDF-")', dr?.month === '2025-03' && typeof dr.pdf_b64 === 'string' && dr.pdf_b64.startsWith('JVBERi0') && dr.pdf_b64.length > 2000, dr ? dr.pdf_b64?.slice(0, 10) + ' ' + dr.pdf_b64?.length : 'none')
  await p.shot('im-after')

  // deep link ?row= → highlighted + scrolled into view
  await p.nav(`${URL1}&row=${movs.t5}`, 6000); await p.closePopups()
  await p.wait(`!!${rowOf('t5')}`, 15000)
  check('?row= deep link: the row is highlighted and in view', await p.ev(`(()=>{const r=${rowOf('t5')};const b=r.getBoundingClientRect();return r.className.includes('ring-amber-300')&&b.top>=0&&b.bottom<=innerHeight})()`))

  // banner: a monthly run that hit an expired Microsoft connection (synthetic row, client-side only)
  await p.ev(`localStorage.setItem('r66_inject', JSON.stringify({ invoice_mail_runs: [{ id: 'qa', kind: 'monthly', month: '2025-02', trigger: 'cron', step: 'done', status: 'ms_expired', started_at: new Date().toISOString(), finished_at: null, summary: {}, error: null }] }))`)
  await p.nav(URL1, 6000); await p.closePopups()
  check('ms_expired → banner "החיבור למיקרוסופט פג — חבר מחדש" + link to /profile', await p.wait(`/החיבור למיקרוסופט פג — חבר מחדש/.test(document.querySelector('[data-testid="im-expired"]')?.innerText??'')&&/\\/profile$/.test(document.querySelector('[data-testid="im-reconnect"]')?.href??'')`, 15000))
  await p.shot('im-expired')
  await p.ev(`localStorage.removeItem('r66_inject')`)

  // error + loading states
  await p.ev(`localStorage.setItem('r66_fail','invoice_candidates')`)
  await p.nav(URL1, 6000); await p.closePopups()
  check('error state: "לא ניתן לטעון את נתוני החיפוש במייל" — the rest of the tab still works', await p.wait(`!!document.querySelector('[data-testid="im-error"]')&&!!document.querySelector('[data-testid="recon-section-missing"]')`, 15000))
  await p.ev(`localStorage.removeItem('r66_fail')`)
  await p.ev(`localStorage.setItem('r70_delay','8000')`)
  await p.nav(URL1, 500)
  check('loading state "טוען חשבוניות במייל…" (the rest of the tab already shown)', await p.wait(`!!document.querySelector('[data-testid="im-loading"]')&&!!document.querySelector('[data-testid="recon-numbers"]')`, 7500))
  await p.ev(`localStorage.removeItem('r70_delay')`)

  const g2 = await p.guard()
  const fnCalls = g2.blocked.map((b) => b.url.split('/v1/')[1].split('?')[0])
  check('guard: no write by the browser; only invoice-mail-search (mocked) was called', g2.writes.length === 0 && fnCalls.every((u) => u.startsWith('invoice-mail-search') || u.startsWith('paperless-expenses')), JSON.stringify({ writes: g2.writes, fn: [...new Set(fnCalls)] }))
  p.close()
}

// ── empty month: nothing searched yet ──
{
  await svc.from('invoice_forwards').delete().in('movement_id', ids)
  await svc.from('invoice_candidates').delete().in('movement_id', ids)
  const p = await launch('admin', 1024)
  await p.nav(URL1, 6000); await p.closePopups()
  check('1024: panel loads', await p.wait(`!!document.querySelector('[data-testid="im-panel"]')`, 20000))
  check('empty: "טרם נבדק · 5 חיובים חסרי חשבונית", no found list, "שלח לי רשימת חוסרים" disabled until a search', /טרם נבדק · 5 חיובים חסרי חשבונית/.test(await p.tidText('im-counts')) && !(await p.ev(`!!document.querySelector('[data-testid="im-found"]')`)) && await p.ev(`document.querySelector('[data-testid="im-send-list"]').disabled`))
  check('1024: no horizontal page scroll, RTL', await p.hscroll() && await p.ev(`getComputedStyle(document.querySelector('[data-testid="im-panel"]')).direction==='rtl'`))
  check('1024: the buttons stay inside the card', await p.ev(`(()=>{const c=document.querySelector('[data-testid="im-panel"]').getBoundingClientRect();return ['im-search','im-draft','im-send-list'].every(t=>{const b=document.querySelector('[data-testid="'+t+'"]').getBoundingClientRect();return b.left>=c.left-1&&b.right<=c.right+1})})()`))
  await p.shot('im-1024-empty')
  p.close()
}

// ── מנהלה + recruiter: nothing ──
for (const role of ['administration', 'recruiter']) {
  const p = await launch(role, 1440)
  await p.nav(URL1, 6000)
  const seen = await p.ev(`({panel:!!document.querySelector('[data-testid="im-panel"]'),path:location.pathname,txt:/חשבוניות במייל/.test(document.body.innerText)})`)
  check(`${role}: no panel, away from /cashflow`, !seen.panel && seen.path !== '/cashflow' && !seen.txt, JSON.stringify(seen))
  p.close()
}
await svc.from('invoice_forwards').delete().in('movement_id', ids)
await svc.from('invoice_candidates').delete().in('movement_id', ids)
summary()
