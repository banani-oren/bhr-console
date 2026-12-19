// Repair 82 live QA — [TEST-R82] users + synthetic 08/2025 rows only (seed.mjs + seed-data.mjs). The cdp guard blocks every
// Paperless / mail / Microsoft call: invoice-mail-search answers come from a scripted queue, so no real mailbox is read and no
// draft is created. Writes: decisions / approvals on the TEST rows and the TEST rule only.
import { launch, sleep } from './cdp.mjs'
import { state, sql, svc } from './lib.mjs'
const S = state()
const ID = S.movs
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, extra) } }
const BASE = 'https://app.banani-hr.com'
const URL_M = `${BASE}/cashflow?tab=recon&rm=2025-08`
const row = (id) => `document.querySelector('[data-testid=recon-row][data-id="${id}"]')`
const status = (p, id) => p.ev(`${row(id)}?.dataset.status ?? null`)
const openAll = (p) => p.ev(`[...document.querySelectorAll('[data-testid^=recon-toggle-]')].filter(b=>b.getAttribute('aria-expanded')==='false').forEach(b=>b.click());1`)
const inRow = (id, tid) => `${row(id)}?.querySelector('[data-testid=${tid}]')`
const settle = () => sleep(1800)
// 08/2025 is not covered by a Paperless sync → an open row reads "pending_source" (same family as missing)
const OPEN = ['missing', 'pending_source']
const decisions = async (id) => (await sql(`select decision, revoked_at is null active from expense_recon_decisions where movement_id='${id}' order by created_at`)).body
const contact = (o) => ({ ok: true, contacts: [o] })

for (const W of [1440, 1024]) {
  const p = await launch('admin', W, { height: 1000 })
  await p.nav(URL_M, 6000)
  ok(`${W}: recon tab rendered`, await p.wait(`!!document.querySelector('[data-testid=recon-tab]') && document.querySelectorAll('[data-testid=recon-row]').length>0`, 20000))
  await openAll(p); await sleep(500)
  ok(`${W}: RTL`, await p.ev(`getComputedStyle(document.querySelector('[data-testid=recon-tab]')).direction==='rtl'`))
  ok(`${W}: no page horizontal scroll`, await p.hscroll())
  // Part A — proposals, not decisions
  if (W === 1440) {
  ok(`${W}: fashion row (seed rule אופנה→פרטי) is open, not private`, OPEN.includes(await status(p, ID.priv)), await status(p, ID.priv))
  ok(`${W}: … carries "הצעה: … ?" + אשר / לא`, await p.ev(`!!${inRow(ID.priv, 'recon-proposal')} && !!${inRow(ID.priv, 'recon-proposal-yes')} && !!${inRow(ID.priv, 'recon-proposal-no')} && (${inRow(ID.priv, 'recon-proposal')}.innerText.includes('הצעה'))`))
  ok(`${W}: fee row (unapproved rule) is open + proposal "אשר ככלל"`, OPEN.includes(await status(p, ID.fee)) && await p.ev(`!!${inRow(ID.fee, 'recon-proposal-rule')}`), await status(p, ID.fee))
  } else ok(`${W}: fashion row still not private`, (await status(p, ID.priv)) !== 'private')
  ok(`${W}: private total ₪0 for the month (nothing private without Oren)`, await p.ev(`!document.querySelector('[data-testid=recon-private] [data-testid=recon-row]')`))
  ok(`${W}: "כללים שאישרת" section present`, await p.ev(`!!document.querySelector('[data-testid=recon-section-rules]')`))
  ok(`${W}: batch button counts suppliers without a proposal`, /הכן בקשות לכל החסרות \(\d+ ספקים\)/.test(await p.text('[data-testid=recon-batch-request]') ?? ''), await p.text('[data-testid=recon-batch-request]'))
    if (W === 1440) {
    await p.shot('r82-recon-1440')
    // "לא" on the fashion proposal
    await p.ev(`${inRow(ID.priv, 'recon-proposal-no')}.click()`); await settle()
    ok('"לא" → proposal gone, still open', await p.wait(`!${inRow(ID.priv, 'recon-proposal')}`) && OPEN.includes(await status(p, ID.priv)), await status(p, ID.priv))
    ok('… DB: proposal_rejected decision', (await decisions(ID.priv)).some((d) => d.decision === 'proposal_rejected' && d.active), JSON.stringify(await decisions(ID.priv)))
    // "אשר ככלל" on the fee
    await p.ev(`${inRow(ID.fee, 'recon-proposal-rule')}.click()`); await settle()
    ok('"אשר ככלל" → fee not_required "לפי כלל שאישרת"', await p.wait(`${row(ID.fee)}?.dataset.status==='not_required'`))
    const ap = (await sql(`select id, kind, label, revoked_at from recon_rule_approvals where rule_id='${S.ruleId}'`)).body
    ok('… DB: approval row for the TEST rule (by the test admin)', ap.length === 1 && ap[0].kind === 'category_rule' && !ap[0].revoked_at, JSON.stringify(ap))
    await openAll(p); await sleep(400)
    ok('… listed in "כללים שאישרת" with date', await p.ev(`[...document.querySelectorAll('[data-testid=rule-item]')].some(e=>e.innerText.includes('[test-r82] עמלה') && /\\d\\d\\/\\d\\d\\/\\d{4}/.test(e.innerText))`))
    await p.shot('r82-rules-1440')
    await p.ev(`[...document.querySelectorAll('[data-testid=rule-item]')].find(e=>e.innerText.includes('[test-r82] עמלה')).querySelector('[data-testid=rule-revoke]').click()`); await settle()
    ok('"בטל כלל" → fee back to a proposal', await p.wait(`['missing','pending_source'].includes(${row(ID.fee)}?.dataset.status) && !!${inRow(ID.fee, 'recon-proposal')}`))
    ok('… DB: approval revoked', !!(await sql(`select revoked_at from recon_rule_approvals where rule_id='${S.ruleId}'`)).body[0]?.revoked_at)
    // "אשר" = this row only
    await p.ev(`${inRow(ID.fee, 'recon-proposal-yes')}.click()`); await settle()
    ok('"אשר" → this row not_required (decision no_invoice)', await p.wait(`${row(ID.fee)}?.dataset.status==='not_required'`) && (await decisions(ID.fee)).some((d) => d.decision === 'no_invoice' && d.active))
    // Part B — request dialog, e-mail contact (mock)
    await p.q('invoice-mail-search:contacts', { json: contact({ supplier_key: '[test-r82] lights supplier', channel: 'email', address: 'billing@lights.example', source: 'mailbox', source_date: '2025-07-01', confidence: 90 }), delay: 900 })
    await p.ev(`${inRow(ID.s1, 'recon-request')}.click()`)
    ok('request dialog opens RTL', await p.wait(`document.querySelector('[data-testid=recon-request-dialog]')?.closest('[dir]')?.getAttribute('dir')==='rtl' || getComputedStyle(document.querySelector('[data-testid=recon-request-dialog]')).direction==='rtl'`))
    ok('… loading state while the contact is found', await p.wait(`!!document.querySelector('[data-testid=request-loading]')`, 2000))
    ok('… address + source "נמצא במייל מ-01/07/2025"', await p.wait(`document.querySelector('[data-testid=request-to]')?.value==='billing@lights.example' && (document.querySelector('[data-testid=request-source]')?.innerText??'').includes('נמצא במייל מ-01/07/2025')`, 6000), await p.text('[data-testid=request-source]'))
    ok('… both charges of the supplier offered (rows)', (await p.count('[data-testid=request-row]')) === 2, String(await p.count('[data-testid=request-row]')))
    await p.shot('r82-request-1440')
    await p.clearReqs()
    await p.q('invoice-mail-search:draft_request', { json: { ok: true, drafted: 1, results: [{ supplier_key: '[test-r82] lights supplier', ok: true, web_link: 'https://outlook.office.com/mail/drafts/x', to: 'billing@lights.example', subject: 'בקשה לחשבונית מס', lang: 'he' }] } })
    await p.clickTid('request-draft')
    ok('"צור טיוטה באאוטלוק" → "טיוטה מחכה באאוטלוק" + link', await p.wait(`(document.querySelector('[data-testid=request-drafted]')?.innerText??'').includes('טיוטה מחכה באאוטלוק') && !!document.querySelector('[data-testid=request-drafted] a[href*="outlook"]')`))
    const dr = (await p.reqs('invoice-mail-search')).find((r) => r.body.action === 'draft_request')
    ok('… ONE draft_request: one group, both rows, typed address, he', dr && dr.body.groups.length === 1 && dr.body.groups[0].movement_ids.length === 2 && dr.body.groups[0].to === 'billing@lights.example' && dr.body.groups[0].lang === 'he', JSON.stringify(dr?.body))
    await p.key('Escape'); await sleep(500)
    // portal supplier
    await p.q('invoice-mail-search:contacts', { json: contact({ supplier_key: '[test-r82] apple.com/bill', channel: 'portal', url: 'https://reportaproblem.apple.com/', steps: ['היכנס', 'בחר את החיוב', 'הורד'], source: 'portal_list', confidence: 100 }) })
    await p.ev(`${inRow(ID.ap, 'recon-request')}.click()`)
    ok('portal supplier → "הורד מהאזור האישי" + URL + steps, no draft button', await p.wait(`!!document.querySelector('[data-testid=request-portal-link][href*="apple"]') && (document.querySelector('[data-testid=request-portal]')?.innerText??'').includes('הורד מהאזור האישי')`) && !(await p.ev(`!!document.querySelector('[data-testid=request-draft]:not([disabled])')`)), await p.text('[data-testid=request-portal]'))
    await p.key('Escape'); await sleep(500)
    // none + error states
    await p.q('invoice-mail-search:contacts', { json: contact({ supplier_key: '[test-r82] lights supplier', channel: 'none', source: 'manual', confidence: 0 }) })
    await p.ev(`${inRow(ID.s2, 'recon-request')}.click()`)
    ok('no address → "לא מצאתי כתובת — הוסף ידנית" + empty input', await p.wait(`(document.querySelector('[data-testid=request-none]')?.innerText??'').includes('לא מצאתי כתובת') && document.querySelector('[data-testid=request-to]')?.value===''`))
    await p.key('Escape'); await sleep(500)
    await p.q('invoice-mail-search:contacts', { json: { ok: false, error: 'החיבור לאאוטלוק לא זמין כרגע — נסה שוב בעוד רגע' } })
    await p.ev(`${inRow(ID.s2, 'recon-request')}.click()`)
    ok('contact error → Hebrew error, dialog usable (copy text kept)', await p.wait(`!!document.querySelector('[data-testid=request-load-error]')`) && await p.ev(`!!document.querySelector('[data-testid=recon-request-text]')`))
    await p.key('Escape'); await sleep(500)
    // draft chip from a real invoice_requests row
    await svc.from('invoice_requests').insert({ supplier_key: '[test-r82] lights supplier', supplier_name: '[TEST-R82]', movement_ids: [ID.s1], to_address: 'oren@banani-hr.com', subject: '[TEST-R82] chip', lang: 'he', status: 'drafted', web_link: 'https://outlook.office.com/mail/drafts/x' })
    await p.nav(URL_M, 6000); await openAll(p); await sleep(600)
    ok('row with a drafted request → "טיוטה מחכה באאוטלוק"', await p.wait(`!!${inRow(ID.s1, 'recon-draft-waiting')}`, 15000))
    // batch
    await p.q('invoice-mail-search:contacts', { json: { ok: true, contacts: [{ supplier_key: '[test-r82] lights supplier', channel: 'email', address: 'billing@lights.example', source: 'mailbox', confidence: 90 }, { supplier_key: '[test-r82] apple.com/bill', channel: 'portal', url: 'https://reportaproblem.apple.com/', source: 'portal_list', confidence: 100 }] } })
    await p.clickTid('recon-batch-request')
    ok('batch dialog: one row per supplier', await p.wait(`document.querySelectorAll('[data-testid=batch-row]').length>=2`), String(await p.count('[data-testid=batch-row]')))
    await p.shot('r82-batch-1440')
    await p.clearReqs()
    await p.q('invoice-mail-search:draft_request', { json: { ok: true, drafted: 1, results: [{ supplier_key: '[test-r82] lights supplier', ok: true, web_link: 'https://outlook.office.com/x' }] } })
    await p.clickTid('batch-draft')
    ok('batch → summary', await p.wait(`!!document.querySelector('[data-testid=batch-summary]')`), await p.text('[data-testid=batch-summary]'))
    const bd = (await p.reqs('invoice-mail-search')).find((r) => r.body.action === 'draft_request')
    ok('… portal supplier not drafted', bd && bd.body.groups.every((g) => !g.supplier_key.includes('apple')), JSON.stringify(bd?.body))
    await p.key('Escape')
  } else {
    await p.shot('r82-recon-1024')
    ok('1024: table fits its card', await p.ev(`[...document.querySelectorAll('[data-testid^=recon-table-]')].every(t=>t.scrollWidth<=t.parentElement.clientWidth+2)`))
  }
  p.close()
}
// error + loading of the rules data
{
  const q = await launch('admin', 1440)
  await q.injectNext('rest/v1/recon_rule_approvals')
  await q.nav(URL_M, 7000)
  ok('approvals load failure → recon error state (no silent "nothing approved")', await q.wait(`!!document.querySelector('[data-testid=recon-error]')`, 15000))
  q.close()
}
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
