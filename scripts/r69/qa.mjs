// Repair 69 — live UI QA of the "התאמת הוצאות" tab on app.banani-hr.com (or R69_BASE) with [TEST-R69] users + the
// synthetic 03/2025 rows of seed-data.mjs. Guarded browser (cdp.mjs): writes only to expense_recon* / supplier_aliases,
// paperless-expenses is mocked (never reached). Needs: seed.mjs create + seed-data.mjs create.
import { writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { launch, sleep, OUT } from './cdp.mjs'
import { check, summary, svc } from './lib.mjs'

const rowSel = (name, testid = 'recon-row') => `[...document.querySelectorAll('[data-testid="${testid}"]')].find(r=>r.innerText.includes(${JSON.stringify(name)}))`
const statusOf = (p, name) => p.ev(`${rowSel(name)}?.dataset.status ?? null`)
const expStatusOf = (p, name) => p.ev(`${rowSel(name, 'recon-exp-row')}?.dataset.status ?? null`)
const clickIn = (p, name, tid, testid = 'recon-row') => p.ev(`(()=>{const r=${rowSel(name, testid)};const b=r?.querySelector('[data-testid="${tid}"]');if(!b)return false;b.click();return true})()`)
const openAll = (p) => p.ev(`(()=>{for(const id of ['documented','not_required','private']){const b=document.querySelector('[data-testid="recon-toggle-'+id+'"]');if(b&&b.getAttribute('aria-expanded')==='false')b.click()}return true})()`)
const settle = (p) => sleep(1600)
const decisionsFor = async (desc) => {
  const m = (await svc.from('finance_movements').select('id').eq('description', `[TEST-R69] ${desc}`).single()).data
  return (await svc.from('expense_recon_decisions').select('decision, revoked_at, reason, paperless_expense_id').eq('movement_id', m.id).order('created_at')).data
}

// ── admin 1440 ──
{
  const p = await launch('admin', 1440)
  await p.nav('/cashflow?tab=recon&rm=2025-03', 6000); await p.closePopups()
  check('tab loads (?tab=recon)', await p.wait(`!!document.querySelector('[data-testid="recon-tab"] [data-testid="recon-numbers"]')`, 20000))
  const tabs = await p.ev(`[...document.querySelectorAll('[data-testid^="cf-tab-"]')].map(b=>b.dataset.testid+':'+b.innerText.trim())`)
  check('tabs: תחזית 12 חודשים · הוצאות קבועות · התאמת הוצאות (new one last, the others unchanged)', JSON.stringify(tabs) === JSON.stringify(['cf-tab-forecast:תחזית 12 חודשים', 'cf-tab-expenses:הוצאות קבועות', 'cf-tab-recon:התאמת הוצאות']), JSON.stringify(tabs))
  check('RTL', await p.ev(`getComputedStyle(document.querySelector('[data-testid="recon-tab"]')).direction==='rtl'`))
  check('no horizontal page scroll at 1440', await p.hscroll())
  const nums = await p.tidText('recon-numbers')
  check('header: חיובים עסקיים ₪1,873 · מתועדים ₪236 (12%) · חסרה חשבונית ₪1,579 · מע״מ בסיכון ₪241', /חיובים עסקיים[\s\S]*1,873/.test(nums) && /מתועדים[\s\S]*236[\s\S]*\(12%\)/.test(nums) && /חסרה חשבונית[\s\S]*1,579/.test(nums) && /מע״מ תשומות בסיכון[\s\S]*241/.test(nums), nums.replace(/\s+/g, ' '))
  check('VAT at risk is the prominent tile (larger text, red border)', await p.ev(`(()=>{const v=document.querySelector('[data-testid="recon-vat-risk"]'),b=document.querySelector('[data-testid="recon-business"]');return parseFloat(getComputedStyle(v).fontSize)>parseFloat(getComputedStyle(b).fontSize)&&getComputedStyle(v.parentElement).borderTopWidth==='2px'})()`))
  check('quiet rhythm line', /סגירה מומלצת עד ה-10 בחודש העוקב \(לפני דיווח המע״מ ב-15\)/.test(await p.tidText('recon-rhythm')))
  const order = await p.ev(`[...document.querySelectorAll('[data-testid^="recon-section-"]')].map(e=>e.dataset.testid.replace('recon-section-',''))`)
  check('order: חסרה → מוצעת → פייפרלס בלי תשלום → מתועד → לא דורש → פרטי', JSON.stringify(order) === JSON.stringify(['missing', 'suggested', 'nopay', 'documented', 'not_required', 'private']), JSON.stringify(order))
  check('מתועד / לא דורש / פרטי collapsed by default', await p.ev(`['documented','not_required','private'].every(i=>document.querySelector('[data-testid="recon-toggle-'+i+'"]').getAttribute('aria-expanded')==='false')`))
  check('statuses: אופיס דיפו מתועד (hidden), קפה גרג מוצע, 3 חסרים, 2 docs without payment', (await statusOf(p, 'קפה גרג')) === 'suggested' && (await p.count('[data-testid="recon-table-missing"] [data-testid="recon-row"]')) === 3 && (await p.count('[data-testid="recon-exp-row"][data-status="no_payment"]')) === 2)
  const head = await p.ev(`[...document.querySelectorAll('[data-testid="recon-table-missing"] thead th')].map(t=>t.innerText.trim())`)
  check('row columns: תאריך · בית עסק · כרטיס / בנק · סכום · קטגוריה · סטטוס · פעולות', JSON.stringify(head) === JSON.stringify(['תאריך', 'בית עסק', 'כרטיס / בנק', 'סכום', 'קטגוריה', 'סטטוס', 'פעולות']), JSON.stringify(head))
  const cardCell = await p.ev(`${rowSel('מחשבים פלוס')}.children[2].innerText`)
  check('card column shows the last 4 only ("מקס 9069"); bank row shows "בנק"', cardCell === 'מקס 9069' && (await p.ev(`${rowSel('העברה לספק')}.children[2].innerText`)) === 'בנק', cardCell)
  const sugDoc = await p.ev(`${rowSel('קפה גרג')}.querySelector('[data-testid="recon-doc"]')?.innerText`)
  check('a suggestion shows the Paperless doc (supplier · date · amount · number)', /ספק אחר · 12\/03\/2025 · [^·]*58\.40[^·]*· מס׳ Te2/.test(sugDoc ?? ''), sugDoc)
  await p.shot('recon-1440')

  // sorting + card filter
  const amts = () => p.ev(`[...document.querySelectorAll('[data-testid="recon-table-missing"] [data-testid="recon-row"]')].map(r=>r.dataset.id)`)
  const a0 = await amts()
  await p.ev(`document.querySelector('[data-testid="recon-table-missing"] [data-testid="recon-sort-amount"]').click()`); await sleep(400)
  const a1 = await amts()
  check('sort by amount toggles the order', a0.length === 3 && JSON.stringify(a1) === JSON.stringify([...a0].reverse()), JSON.stringify([a0, a1]))
  await p.ev(`document.querySelector('[data-testid="recon-table-missing"] [data-testid="recon-sort-date"]').click()`); await sleep(400)
  const dates = await p.ev(`[...document.querySelectorAll('[data-testid="recon-table-missing"] [data-testid="recon-row"]')].map(r=>r.children[0].innerText)`)
  check('sort by date', JSON.stringify(dates) === JSON.stringify(['15/03/2025', '20/03/2025', '22/03/2025']), JSON.stringify(dates))
  const setCard = (v) => p.ev(`(()=>{const s=document.querySelector('[data-testid="recon-card"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,${JSON.stringify(v)});s.dispatchEvent(new Event('change',{bubbles:true}));return [...s.options].map(o=>o.text)})()`)
  const cardOpts = await setCard('bank'); await sleep(400)
  check('card filter options: all + בנק + מקס 9069', JSON.stringify(cardOpts) === JSON.stringify(['כל הכרטיסים והבנק', 'בנק', 'מקס 9069']), JSON.stringify(cardOpts))
  check('filter "בנק" → only the bank row', (await p.count('[data-testid="recon-table-missing"] [data-testid="recon-row"]')) === 1 && !!(await p.ev(`${rowSel('העברה לספק')}?.dataset.id`)))
  await setCard('all'); await sleep(300)

  // suggested → אשר (alias learned) → בטל אישור → לא זה
  await clickIn(p, 'קפה גרג', 'recon-confirm'); await settle(p)
  await openAll(p); await sleep(300)
  check('אשר → the row is מתועד ("אושר ידנית")', (await statusOf(p, 'קפה גרג')) === 'documented' && /אושר ידנית/.test(await p.ev(`${rowSel('קפה גרג')}.innerText`)))
  const alias = (await svc.from('supplier_aliases').select('merchant_norm, supplier_key, supplier_name').eq('merchant_norm', '[test-r69] קפה גרג')).data
  check('אשר learns an alias (merchant ↔ supplier)', alias.length === 1 && alias[0].supplier_name === 'ספק אחר' && alias[0].supplier_key.length > 0, JSON.stringify(alias))
  check('numbers follow: מתועדים ₪294', /מתועדים[\s\S]*294/.test(await p.tidText('recon-numbers')))
  await clickIn(p, 'קפה גרג', 'recon-undo-confirm'); await settle(p)
  // the learned alias stays (Oren confirmed it once) → the same pair now matches automatically ("לפי כינוי ספק")
  check('בטל אישור → the decision is revoked; the kept alias matches the pair automatically', (await statusOf(p, 'קפה גרג')) === 'documented' && /לפי כינוי ספק/.test(await p.ev(`${rowSel('קפה גרג')}.innerText`)), await statusOf(p, 'קפה גרג'))
  await clickIn(p, 'קפה גרג', 'recon-reject'); await settle(p)
  check('"לא זה" → חסרה חשבונית (this pair is never offered again)', (await statusOf(p, 'קפה גרג')) === 'missing', await statusOf(p, 'קפה גרג'))
  let ds = await decisionsFor('קפה גרג')
  check('DB: confirm (revoked) + reject, audit-logged decisions', ds.some((d) => d.decision === 'confirm_match' && d.revoked_at) && ds.some((d) => d.decision === 'reject_match' && !d.revoked_at), JSON.stringify(ds))

  // פרטי → בטל
  await clickIn(p, 'מסעדה', 'recon-private'); await settle(p); await openAll(p); await sleep(300)
  check('פרטי → in the פרטי section, out of the business total', (await statusOf(p, 'מסעדה')) === 'private' && /חיובים עסקיים[\s\S]*1,573/.test(await p.tidText('recon-numbers')), (await p.tidText('recon-numbers')).replace(/\s+/g, ' '))
  await clickIn(p, 'מסעדה', 'recon-undo'); await settle(p)
  check('בטל → back to חסרה חשבונית', (await statusOf(p, 'מסעדה')) === 'missing')

  // לא דורש חשבונית (reason required)
  await clickIn(p, 'מחשבים פלוס', 'recon-no-invoice'); await sleep(600)
  check('reason dialog opens, RTL, save disabled while empty', await p.ev(`(()=>{const d=document.querySelector('[data-testid="recon-reason-dialog"]');return !!d&&getComputedStyle(d).direction==='rtl'&&document.querySelector('[data-testid="recon-reason-save"]').disabled})()`))
  await p.shot('recon-reason-dialog')
  await p.setInput('[data-testid="recon-reason-input"]', 'QA סיבה'); await sleep(200)
  await p.clickTid('recon-reason-save'); await settle(p); await openAll(p); await sleep(300)
  check('לא דורש חשבונית → its section, reason shown', (await statusOf(p, 'מחשבים פלוס')) === 'not_required' && /QA סיבה/.test(await p.ev(`${rowSel('מחשבים פלוס')}.innerText`)))
  ds = await decisionsFor('מחשבים פלוס')
  check('DB: no_invoice + reason', ds.length === 1 && ds[0].decision === 'no_invoice' && ds[0].reason === 'QA סיבה')
  await clickIn(p, 'מחשבים פלוס', 'recon-undo'); await settle(p)
  check('בטל → back to חסרה', (await statusOf(p, 'מחשבים פלוס')) === 'missing')

  // בקש חשבונית מהספק (draft only) + flag + undo
  await clickIn(p, 'העברה לספק', 'recon-request'); await sleep(600)
  const draft = await p.ev(`document.querySelector('[data-testid="recon-request-text"]')?.value`)
  check('request draft: date, amount, bank wording, BANANI HR — nothing is sent', /22\/03\/2025/.test(draft) && /99\.00/.test(draft) && /שולם מחשבון הבנק/.test(draft) && /BANANI HR/.test(draft) && /שום דבר לא נשלח/.test(await p.tidText('recon-request-dialog')), draft)
  await p.shot('recon-request-dialog')
  await p.clickTid('recon-request-mark'); await settle(p)
  check('"סמן כנשלחה בקשה" → flag on the row, still חסרה', (await statusOf(p, 'העברה לספק')) === 'missing' && !!(await p.ev(`!!${rowSel('העברה לספק')}.querySelector('[data-testid="recon-flag-invoice_requested"]')`)))
  await p.ev(`${rowSel('העברה לספק')}.querySelector('[data-testid="recon-flag-invoice_requested"] button').click()`); await settle(p)
  check('flag × → removed (revoked)', !(await p.ev(`!!${rowSel('העברה לספק')}.querySelector('[data-testid="recon-flag-invoice_requested"]')`)))
  await clickIn(p, 'העברה לספק', 'recon-uploaded'); await settle(p)
  check('הועלה לפייפרלס → flag "ייבדק בסנכרון הבא", button hidden', /ייבדק בסנכרון הבא/.test(await p.ev(`${rowSel('העברה לספק')}.innerText`)) && !(await p.ev(`!!${rowSel('העברה לספק')}.querySelector('[data-testid="recon-uploaded"]')`)))

  // reverse list: מזומן → בטל; התאמה ידנית
  await clickIn(p, 'דפוס', 'recon-exp-cash', 'recon-exp-row'); await settle(p)
  check('Paperless doc → מזומן (stays listed, resolved)', (await expStatusOf(p, 'דפוס')) === 'cash')
  await clickIn(p, 'דפוס', 'recon-exp-undo', 'recon-exp-row'); await settle(p)
  check('בטל → back to "לא נמצא תשלום"', (await expStatusOf(p, 'דפוס')) === 'no_payment')
  await clickIn(p, 'רואה חשבון', 'recon-exp-manual', 'recon-exp-row'); await sleep(700)
  const cands = await p.ev(`[...document.querySelectorAll('[data-testid="recon-manual-row"]')].map(r=>r.innerText.replace(/\\s+/g,' '))`)
  check('manual match: open charges ±60 days, nearest amount first', cands.length >= 3 && /מסעדה/.test(cands[0]), JSON.stringify(cands))
  await p.shot('recon-manual-dialog')
  await p.ev(`[...document.querySelectorAll('[data-testid="recon-manual-row"]')].find(r=>r.innerText.includes('מסעדה')).querySelector('[data-testid="recon-manual-pick"]').click()`); await settle(p)
  check('"זה החיוב" → the charge is מתועד, the doc leaves the reverse list', (await statusOf(p, 'מסעדה')) === 'documented' && !(await p.ev(`${rowSel('רואה חשבון', 'recon-exp-row')}?.dataset.status`)))

  // sync (mocked busy) — the error state
  await p.ev(`localStorage.setItem('r69_sync','busy')`)
  await p.clickTid('recon-sync-btn'); await sleep(1200)
  const sm = await p.ev(`(()=>{const e=document.querySelector('[data-testid="recon-sync-msg"]');return e?[e.innerText,e.className]:null})()`)
  check('Paperless API error (mock iCode 5) → Hebrew message in red, nothing else changes', !!sm && /פייפרלס עמוסה כרגע/.test(sm[0]) && /red/.test(sm[1]), JSON.stringify(sm))
  await p.ev(`localStorage.setItem('r69_sync','ok')`)
  await p.clickTid('recon-sync-btn'); await sleep(1200)
  check('sync success (mock) → "עודכן מפייפרלס: 4 מסמכים"', /עודכן מפייפרלס: 4 מסמכים/.test(await p.tidText('recon-sync-msg') ?? ''))
  await p.ev(`localStorage.removeItem('r69_sync')`)
  check('last-sync line shows dd/MM/yyyy HH:mm', /עודכן לאחרונה \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/.test(await p.tidText('recon-sync')))

  // סגור חודש
  await p.clickTid('recon-close'); await sleep(600)
  check('close dialog lists the numbers', /סגירת מרץ 2025/.test(await p.tidText('recon-close-dialog') ?? '') && /מע״מ תשומות בסיכון/.test(await p.tidText('recon-close-dialog')))
  await p.clickTid('recon-close-confirm'); await settle(p)
  check('closed → banner "החודש נסגר ב-… · אפשר עדיין לעדכן"', /החודש נסגר ב-\d{2}\/\d{2}\/\d{4} \d{2}:\d{2} · אפשר עדיין לעדכן/.test(await p.tidText('recon-closed-banner') ?? ''))
  const snap = (await svc.from('expense_recon_months').select('snapshot').eq('month', '2025-03').single()).data?.snapshot
  check('DB snapshot: numbers + open items', !!snap && snap.business > 0 && Array.isArray(snap.open) && snap.open.length >= 1 && typeof snap.vatAtRisk === 'number', JSON.stringify(snap).slice(0, 200))
  await clickIn(p, 'מחשבים פלוס', 'recon-private'); await settle(p)
  check('a closed month still allows edits', (await statusOf(p, 'מחשבים פלוס')) === 'private')
  await clickIn(p, 'מחשבים פלוס', 'recon-undo'); await settle(p)

  // סיכום לעידית PDF
  await p.clickTid('recon-pdf'); await sleep(2500)
  const dl = await p.ev(`(async()=>{const st=window.__r62;if(!st.lastBlob)return null;const b=new Uint8Array(await st.lastBlob.arrayBuffer());let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));return {name:st.lastDownload,b64:btoa(s)}})()`)
  check('PDF downloaded: "התאמת הוצאות 03-2025 - סיכום לעידית.pdf"', dl?.name === 'התאמת הוצאות 03-2025 - סיכום לעידית.pdf', dl?.name)
  if (dl) {
    writeFileSync(`${OUT}/recon-2025-03.pdf`, Buffer.from(dl.b64, 'base64'))
    check('PDF starts with %PDF-', Buffer.from(dl.b64, 'base64').subarray(0, 5).toString() === '%PDF-')
    execFileSync('node', ['scripts/r46/raster.mjs', `${OUT}/recon-2025-03.pdf`, `${OUT}/recon-2025-03-pdf.png`], { stdio: 'inherit' })
  }

  // forecast tab untouched
  await p.clickTid('cf-tab-forecast'); await sleep(2500)
  check('forecast tab still renders Block 1 (no regression)', await p.wait(`!!document.querySelector('[data-testid="cf-block-now"]')`, 15000))
  await p.clickTid('cf-tab-expenses'); await sleep(1500)
  check('הוצאות קבועות tab still renders', await p.ev(`!/התאמת הוצאות/.test(document.querySelector('main')?.innerText.split('\\n').filter(l=>l.startsWith('התאמת')).join('')??'')||!!document.querySelector('[data-testid="cf-tab-expenses"][aria-selected="true"]')`))

  // empty month
  await p.nav('/cashflow?tab=recon&rm=2025-02', 5000)
  await p.wait(`!!document.querySelector('[data-testid="recon-numbers"]')`, 15000)
  check('empty month: ₪0 everywhere + "אין תנועות" in the lists', /^\D*0\D*$/.test(await p.tidText('recon-business')) && /^\D*0\D*$/.test(await p.tidText('recon-vat-risk')) && !!(await p.ev(`!!document.querySelector('[data-testid="recon-empty-missing"]')`)) && !!(await p.ev(`!!document.querySelector('[data-testid="recon-empty-nopay"]')`)))
  await p.shot('recon-empty-month')

  // load error (paperless_expenses GET fails) + retry
  await p.ev(`localStorage.setItem('r66_fail','paperless_expenses')`)
  await p.nav('/cashflow?tab=recon&rm=2025-03', 5000)
  check('error state: Hebrew message + "נסה שוב"', await p.wait(`/לא ניתן לטעון את התאמת ההוצאות/.test(document.querySelector('[data-testid="recon-error"]')?.innerText??'')`, 15000))
  await p.shot('recon-error')
  await p.ev(`localStorage.removeItem('r66_fail'); window.__r62.failTable = null`)
  await p.ev(`[...document.querySelectorAll('[data-testid="recon-error"] button')][0].click()`)
  check('נסה שוב → loads', await p.wait(`!!document.querySelector('[data-testid="recon-numbers"]')`, 15000))
  // loading state
  await p.ev(`localStorage.setItem('r66_delay','4000')`)
  await p.nav('/cashflow?tab=recon&rm=2025-03', 1500)
  check('loading state "טוען התאמת הוצאות…"', await p.wait(`!!document.querySelector('[data-testid="recon-loading"]')`, 4000))
  await p.ev(`localStorage.removeItem('r66_delay')`)

  const g = await p.guard()
  const badWrites = g.writes.filter((w) => !/^(expense_recon|supplier_aliases)/.test(w.table))
  check('guard: writes only to expense_recon* / supplier_aliases; paperless-expenses never reached', badWrites.length === 0 && g.blocked.every((b) => /paperless-expenses/.test(b.url)), JSON.stringify({ writes: g.writes.length, bad: badWrites, blocked: g.blocked.map((b) => b.url.split('/v1/')[1]) }))
  p.close()
}

// ── admin 1024 ──
{
  const p = await launch('admin', 1024)
  await p.nav('/cashflow?tab=recon&rm=2025-03', 6000); await p.closePopups()
  check('1024: loads', await p.wait(`!!document.querySelector('[data-testid="recon-numbers"]')`, 20000))
  await openAll(p); await sleep(400)
  check('1024: no horizontal page scroll', await p.hscroll())
  check('1024: RTL', await p.ev(`getComputedStyle(document.querySelector('[data-testid="recon-tab"]')).direction==='rtl'`))
  const fits = await p.ev(`[...document.querySelectorAll('[data-testid^="recon-table-"]')].every(t=>t.parentElement.scrollWidth<=t.parentElement.clientWidth+1)`)
  check('1024: tables fit (no sideways scroll inside the cards)', fits)
  await p.shot('recon-1024')
  p.close()
}

// ── מנהלה + recruiter: nothing ──
for (const role of ['administration', 'recruiter']) {
  const p = await launch(role, 1440)
  await p.nav('/cashflow?tab=recon&rm=2025-03', 6000)
  const seen = await p.ev(`({tab:!!document.querySelector('[data-testid="recon-tab"]'),path:location.pathname,txt:/התאמת הוצאות/.test(document.body.innerText)})`)
  check(`${role}: no recon tab, redirected away from /cashflow, nothing shown`, !seen.tab && seen.path !== '/cashflow' && !seen.txt, JSON.stringify(seen))
  p.close()
}
summary()
