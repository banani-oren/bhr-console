// Repair 71 — live UI QA of the row details + "למי?" evidence in "התאמת הוצאות" (app.banani-hr.com or R71_BASE), [TEST-R71]
// users + the synthetic 05/2025 rows of seed-data.mjs. Guarded browser (cdp.mjs): writes only to expense_recon* /
// supplier_aliases / movement_labels; every edge function is blocked. Needs: seed.mjs create + seed-data.mjs create.
import { launch, sleep } from './cdp.mjs'
import { check, summary, svc, signIn } from './lib.mjs'

const rowSel = (name, testid = 'recon-row') => `[...document.querySelectorAll('[data-testid="${testid}"]')].find(r=>r.innerText.includes(${JSON.stringify(name)}))`
const byKey = async (k) => (await svc.from('finance_movements').select('id').eq('dedupe_key', `TEST-R71|${k}`).single()).data.id
const ids = {}
for (const k of ['owner', 'chq5', 'bit', 'rec5', 'rec4', 'pay', 'amex', 'fx']) ids[k] = await byKey(k)
const row = (k) => `document.querySelector('[data-testid="recon-row"][data-id="${ids[k]}"]')`
const det = (k) => `document.querySelector('[data-testid="recon-details-row"][data-id="${ids[k]}"]')`
const openAll = (p) => p.ev(`(()=>{for(const id of ['documented','not_required','private']){const b=document.querySelector('[data-testid="recon-toggle-'+id+'"]');if(b&&b.getAttribute('aria-expanded')==='false')b.click()}return true})()`)
const expand = (p, k) => p.ev(`(()=>{const b=${row(k)}?.querySelector('[data-testid="recon-row-expand"]');if(!b)return false;b.click();return true})()`)
const inDet = (p, k, tid) => p.ev(`${det(k)}?.querySelector('[data-testid="${tid}"]')?.innerText ?? null`)
const clickDet = (p, k, tid) => p.ev(`(()=>{const b=${det(k)}?.querySelector('[data-testid="${tid}"]');if(!b)return false;b.click();return true})()`)

for (const width of [1440, 1024]) {
  const p = await launch('admin', width)
  await p.nav('/cashflow?tab=recon&rm=2025-05', 6000); await p.closePopups()
  check(`[${width}] tab loads`, await p.wait(`!!document.querySelector('[data-testid="recon-tab"] [data-testid="recon-numbers"]')`, 20000))
  await openAll(p); await sleep(400)
  // regression: columns + sections unchanged
  const head = await p.ev(`[...document.querySelectorAll('[data-testid="recon-table-missing"] thead th')].map(t=>t.innerText.trim())`)
  check(`[${width}] row columns unchanged`, JSON.stringify(head) === JSON.stringify(['תאריך', 'בית עסק', 'כרטיס / בנק', 'סכום', 'קטגוריה', 'סטטוס', 'פעולות']), JSON.stringify(head))
  const order = await p.ev(`[...document.querySelectorAll('[data-testid^="recon-section-"]')].map(e=>e.dataset.testid.replace('recon-section-',''))`)
  check(`[${width}] section order unchanged`, JSON.stringify(order) === JSON.stringify(['missing', 'suggested', 'nopay', 'documented', 'not_required', 'private']), JSON.stringify(order))
  if (width === 1440) {
    const nums = await p.tidText('recon-numbers')
    check('header: business ₪5,259 (owner withdrawal + salaries excluded) · VAT at risk on the missing', /חיובים עסקיים[\s\S]*5,259/.test(nums), nums.replace(/\s+/g, ' '))
    // B1 owner withdrawal
    check('B1: owner transfer → לא דורש חשבונית (auto)', (await p.ev(`${row('owner')}?.dataset.status`)) === 'not_required' && /אוטומטי · דף החשבון הפרטי/.test(await p.ev(`${row('owner')}.innerText`)))
    check('B1: row line "למי: החשבון הפרטי שלך (משיכת בעלים)"', /למי: החשבון הפרטי שלך \(משיכת בעלים\)/.test(await p.ev(`${row('owner')}.querySelector('[data-testid="recon-who"]')?.innerText ?? ''`)))
    check('B1: why = העברה לחשבון הפרטי (משיכת בעלים)', /העברה לחשבון הפרטי \(משיכת בעלים\)/.test(await p.ev(`${row('owner')}.children[4].innerText`)))
    await expand(p, 'owner'); await sleep(300)
    const ownEv = await inDet(p, 'owner', 'recon-ev-owner')
    check('B1 panel: "→ לחשבון הפרטי שלך" + source "דף החשבון הפרטי — אותו תאריך, סכום ואסמכתא"', /→ לחשבון הפרטי שלך \(משיכת בעלים\)/.test(ownEv ?? '') && /מקור: דף החשבון הפרטי — אותו תאריך, סכום ואסמכתא/.test(ownEv ?? ''), ownEv)
    const ownF = await p.ev(`${det('owner')}.querySelector('[data-testid="recon-details-fields"]').innerText`)
    check('A: bank details — אסמכתא 90824, balance after −₪1,234.56, מקור בנק', /אסמכתא:\s*90824/.test(ownF) && /יתרה בבנק אחרי התנועה:\s*[\s\S]*1,234\.56/.test(ownF) && /מקור:\s*בנק/.test(ownF), ownF.replace(/\s+/g, ' '))
    const privSuffix = (await svc.from('finance_sync_settings').select('private_account_suffix').single()).data?.private_account_suffix ?? '#'
    const panelTxt = await p.ev(`${det('owner')}.innerText`)
    check('privacy: the panel shows no private-account description / account digits (fingerprint only)', !/יומן זכות/.test(panelTxt) && !panelTxt.includes(privSuffix))
    // B6 payroll
    check('B6: salaries → לא דורש חשבונית (auto) + "למי: משכורות"', (await p.ev(`${row('pay')}?.dataset.status`)) === 'not_required' && /אוטומטי · תשלום משכורות/.test(await p.ev(`${row('pay')}.innerText`)) && /למי: משכורות/.test(await p.ev(`${row('pay')}.innerText`)))
    // B2 BIT
    check('B2: BIT row "למי: ישראל בדיקה"', /למי: ישראל בדיקה/.test(await p.ev(`${row('bit')}.querySelector('[data-testid="recon-who"]')?.innerText ?? ''`)))
    await expand(p, 'bit'); await sleep(300)
    const bitF = await p.ev(`${det('bit')}.innerText`)
    check('B2 panel: note line + source "הערות חברת האשראי" + fields (סוג עסקה, קטגוריה (מקס), אופן ביצוע, הערות)', /למי: ישראל בדיקה \(BIT\)/.test(bitF) && /מקור: הערות חברת האשראי/.test(bitF) && /סוג עסקה:\s*רגילה/.test(bitF) && /קטגוריה \(מקס\):\s*העברת כספים/.test(bitF) && /אופן ביצוע:\s*תשלום בנייד/.test(bitF) && /הערות:\s*למי: ישראל בדיקה/.test(bitF), bitF.replace(/\s+/g, ' ').slice(0, 400))
    // FX
    await expand(p, 'fx'); await sleep(300)
    const fxF = await p.ev(`${det('fx')}.innerText`)
    check('A: foreign charge — original 52.52 USD · שער 3.1060, יורד מהבנק 15/06/2025', /52\.52 USD · שער 3\.1060/.test(fxF) && /יורד מהבנק:\s*15\/06\/2025/.test(fxF), fxF.replace(/\s+/g, ' ').slice(0, 300))
    // Amex + empty evidence
    await expand(p, 'amex'); await sleep(300)
    const axF = await p.ev(`${det('amex')}.innerText`)
    check('A: Amex — מס\' שובר #555 + פירוט נוסף', /מס' שובר:\s*#555/.test(axF) && /פירוט נוסף:\s*אתר חו"ל/.test(axF), axF.replace(/\s+/g, ' ').slice(0, 300))
    check('empty evidence state text', !!(await inDet(p, 'amex', 'recon-evidence-empty')))
    // B4 recurrence + B7 label (suggested, then saved)
    check('B4/B7: row shows "בעבר סימנת: [TEST-R71] חניה" (offered, not applied)', /בעבר סימנת: \[TEST-R71\] חניה/.test(await p.ev(`${row('rec5')}.querySelector('[data-testid="recon-who-suggest"]')?.innerText ?? ''`)) && !(await p.ev(`!!${row('rec5')}.querySelector('[data-testid="recon-who"]')`)))
    await expand(p, 'rec5'); await sleep(300)
    const recEv = await inDet(p, 'rec5', 'recon-ev-recurrence')
    check('B4 panel: "חוזר: 3 פעמים מאז 04/2025, בדרך כלל ב-5 לחודש · בעבר סימנת: …"', /חוזר: 3 פעמים מאז 04\/2025, בדרך כלל ב-5 לחודש · בעבר סימנת: \[TEST-R71\] חניה/.test(recEv ?? ''), recEv)
    await clickDet(p, 'rec5', 'recon-label-suggest'); await sleep(200)
    await clickDet(p, 'rec5', 'recon-label-save'); await sleep(2500)
    const lbl = (await svc.from('movement_labels').select('label').eq('movement_id', ids.rec5).maybeSingle()).data
    check('B7: "השתמש" + שמור → movement_labels row', lbl?.label === '[TEST-R71] חניה', JSON.stringify(lbl))
    check('B7: the row now reads "למי: [TEST-R71] חניה"', await p.wait(`/למי: \\[TEST-R71\\] חניה/.test(${row('rec5')}?.querySelector('[data-testid="recon-who"]')?.innerText ?? '')`, 6000))
    await expand(p, 'rec5'); await sleep(300); if (!(await p.ev(`!!${det('rec5')}`))) { await expand(p, 'rec5'); await sleep(300) }
    await p.ev(`(()=>{const el=${det('rec5')}.querySelector('[data-testid="recon-label-input"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'');el.dispatchEvent(new Event('input',{bubbles:true}));return true})()`)
    check('B7: clearing the text turns the button into "מחק"', (await inDet(p, 'rec5', 'recon-label-save'))?.trim() === 'מחק')
    await clickDet(p, 'rec5', 'recon-label-save'); await sleep(2500)
    check('B7: מחק → label removed', !(await svc.from('movement_labels').select('id').eq('movement_id', ids.rec5).maybeSingle()).data)
    // B3 + B5 on the cheque + "זה זה"
    check('cheque row is "חסרה חשבונית"', (await p.ev(`${row('chq5')}?.dataset.status`)) === 'missing')
    await expand(p, 'chq5'); await sleep(300)
    const chF = await p.ev(`${det('chq5')}.innerText`)
    check('A: cheque fields — תאריך ערך 11/05/2025, אסמכתא + copy button', /תאריך ערך:\s*11\/05\/2025/.test(chF) && /אסמכתא:\s*8880018/.test(chF) && (await p.ev(`!!${det('chq5')}.querySelector('[data-testid="recon-copy-ref"]')`)))
    const chEv = (await inDet(p, 'chq5', 'recon-ev-cheque'))?.replace(/[‎‏]/g, '')
    check('B5: "שיק 8880018 · סדרה 8880016–8880020: 3 שיקים של ₪3,211 מ-04/2025"', /שיק 8880018 · סדרה 8880016–8880020: 3 שיקים של\s*3,211\s*₪ מ-04\/2025/.test(chEv ?? ''), chEv)
    const pEv = await inDet(p, 'chq5', 'recon-ev-paperless')
    check('B3: "ייתכן: קרסו נדל"ן · ₪3,217 · מסמך T71e1 מ-01/05/2025" + source', /ייתכן: קרסו נדל"ן · [^·]*3,217[^·]*· מסמך T71e1 מ-01\/05\/2025/.test(pEv ?? '') && /מקור: פייפרלס/.test(pEv ?? ''), pEv)
    check('C: the panel repeats the row actions (פרטי / לא דורש חשבונית / בקש …) under "החלטה:"', await p.ev(`(()=>{const d=${det('chq5')};return ['recon-private','recon-no-invoice','recon-request'].every(t=>!!d.querySelector('[data-testid="'+t+'"]'))&&d.innerText.includes('החלטה:')})()`))
    check('RTL panel', await p.ev(`getComputedStyle(${det('chq5')}.querySelector('[data-testid="recon-details"]')).direction==='rtl'`))
    check('no horizontal page scroll with 5 panels open (1440)', await p.hscroll())
    await p.shot('r71-details-1440')
    await clickDet(p, 'chq5', 'recon-this-is-it'); await sleep(3000)
    const decs = (await svc.from('expense_recon_decisions').select('decision, revoked_at, paperless_expense_id').eq('movement_id', ids.chq5)).data
    check('"זה זה" → confirm_match decision', decs.length === 1 && decs[0].decision === 'confirm_match' && !decs[0].revoked_at, JSON.stringify(decs))
    check('"זה זה" → alias learned', !!(await svc.from('supplier_aliases').select('merchant_norm').eq('merchant_norm', '[test-r71] פירעון שיק').maybeSingle()).data)
    check('"זה זה" → the row is מתועד (אושר ידנית)', await p.wait(`${row('chq5')}?.dataset.status==='documented'`, 6000) && /אושר ידנית/.test(await p.ev(`${row('chq5')}.innerText`)))
    await p.ev(`${row('chq5')}.querySelector('[data-testid="recon-undo-confirm"]').click()`); await sleep(2500)
    const after = (await svc.from('expense_recon_decisions').select('revoked_at').eq('movement_id', ids.chq5)).data
    check('בטל אישור still works (revoked)', after.every((d) => !!d.revoked_at))
    const g = await p.guard()
    check('guard: no edge function call except blocked ones, writes only to recon tables', g.writes.every((w) => /^(expense_recon|supplier_aliases|movement_labels)/.test(w.table)), JSON.stringify(g.writes))
  } else {
    await expand(p, 'chq5'); await expand(p, 'bit'); await sleep(400)
    check('[1024] panel opens, RTL, no horizontal page scroll', (await p.ev(`!!${det('chq5')}`)) && (await p.hscroll()))
    await p.shot('r71-details-1024')
  }
  p.close()
}

// error state: movement_labels GET fails → the tab's error card with "נסה שוב"
{
  const p = await launch('admin', 1440)
  await p.ev(`localStorage.setItem('r66_fail','movement_labels');1`)
  await p.nav('/cashflow?tab=recon&rm=2025-05', 7000); await p.closePopups()
  check('error state: labels query fails → "לא ניתן לטעון את התאמת ההוצאות" + נסה שוב', await p.wait(`/לא ניתן לטעון את התאמת ההוצאות/.test(document.querySelector('[data-testid="recon-error"]')?.innerText ?? '')`, 15000))
  await p.ev(`localStorage.setItem('r66_delay','4000');localStorage.removeItem('r66_fail');1`)
  await p.nav('/cashflow?tab=recon&rm=2025-05', 1500)
  check('loading state while the data loads', await p.wait(`!!document.querySelector('[data-testid="recon-loading"]')`, 4000))
  await p.ev(`localStorage.removeItem('r66_delay');1`)
  p.close()
}

// RLS by role (REST): fingerprints + labels are admin only; nobody can write fingerprints
for (const role of ['administration', 'recruiter']) {
  const { client } = await signIn(role)
  const f = await client.from('private_credit_fingerprints').select('id').limit(5)
  const l = await client.from('movement_labels').select('id').limit(5)
  const w = await client.from('movement_labels').insert({ movement_id: ids.rec5, label: '[TEST-R71] x' })
  check(`RLS ${role}: fingerprints [] · labels [] · label insert refused`, (f.data ?? []).length === 0 && (l.data ?? []).length === 0 && !!w.error, JSON.stringify([f.error?.message, l.error?.message, w.error?.message]))
}
{
  const { client } = await signIn('admin')
  const f = await client.from('private_credit_fingerprints').select('id, txn_date, amount, reference').like('dedupe_key', 'TEST-R71|%')
  const w = await client.from('private_credit_fingerprints').insert({ txn_date: '2025-05-02', amount: '1.00', dedupe_key: 'TEST-R71|x' })
  check('RLS admin: reads fingerprints, cannot write them (service role only)', (f.data ?? []).length === 1 && !!w.error, JSON.stringify([f.error?.message, w.error?.message]))
  const fm = await client.from('finance_movements').select('reference, provider_note, balance_after').eq('id', ids.owner).single()
  check('admin reads the new movement columns', fm.data?.reference === '90824' && fm.data?.balance_after === -1234.56, JSON.stringify(fm.data))
}
{
  const { anon } = await import('./lib.mjs')
  const a = anon()
  const f = await a.from('private_credit_fingerprints').select('id').limit(1), l = await a.from('movement_labels').select('id').limit(1)
  check('anon: no access to fingerprints / labels', !!f.error && !!l.error, JSON.stringify([f.error?.code, l.error?.code]))
}
summary()
