// Repair 50 QA — desktop UI (1440 + 1024, RTL, no horizontal page scroll) on the LIVE app, throwaway [TEST-R50] admin.
// Microsoft / Paperless / e-mail can never be reached: cdp.mjs wraps fetch (send-payment-reminder etc. → scripted queue only).
import { pathToFileURL } from 'node:url'
import { launch } from './cdp.mjs'
import { svc, state, todayJ, shiftDay, TAG, signIn } from './lib.mjs'

const tmp = process.env.TEMP.split(String.fromCharCode(92)).join('/')
const M = await import(pathToFileURL(`${tmp}/r50-edge.bundle.mjs`).href)
let fails = 0
const check = (n, c, x = '') => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + String(x).slice(0, 400)}`) }
const s = state()
const today = todayJ()
const adminId = s.users.admin.id
const dmy = (iso) => iso.split('-').reverse().join('/')

// the throwaway admin starts WITHOUT an Outlook connection (→ the "not connected" state is exercised first)
await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)

async function run(width) {
  console.log(`\n===== desktop ${width}px =====`)
  const p = await launch('admin', width)
  await p.nav('https://app.banani-hr.com/', 7000); await p.closePopups(); await p.sleep(800)

  check(`[${width}] dashboard: תמונת מצב rendered, RTL`, (await p.count('[data-testid=status-picture]')) === 1 && (await p.ev(`document.documentElement.dir || document.querySelector('[data-testid=status-picture]').closest('[dir]')?.dir`)) === 'rtl')
  check(`[${width}] dashboard: no horizontal scroll`, await p.hscroll())
  check(`[${width}] desktop shows the unchanged "פתח בדוחות חיוב" link`, (await p.count('[data-testid=late-open-reports]')) === 1)

  // ── באיחור drill, group by client ──
  await p.clickTid('m-r3'); await p.sleep(900)
  check(`[${width}] באיחור drill opens as a DIALOG (not the sheet)`, (await p.ev(`document.querySelector('[data-testid=drilldown-dialog]')?.dataset.variant`)) === 'dialog')
  const groupInfo = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=drill-group]')].map(g=>({t:g.innerText.replace(/\\s+/g,' '),btn:!!g.querySelector('[data-testid=drill-remind-btn]'),later:g.querySelector('[data-testid=drill-remind-later]')?.innerText??null})))`).then(JSON.parse)
  const gA = groupInfo.find((g) => g.t.includes('לקוח א')), gB = groupInfo.find((g) => g.t.includes('לקוח ב'))
  check(`[${width}] client A group has the "שלח תזכורת" button`, gA?.btn === true, JSON.stringify(gA))
  const fromB = M.reminderEligibleFrom(shiftDay(today, -1))
  check(`[${width}] client B (only an in-window invoice): no button, shows "תזכורת אפשרית מ-${fromB.slice(8, 10)}/${fromB.slice(5, 7)}"`, gB && gB.btn === false && gB.later === `תזכורת אפשרית מ-${fromB.slice(8, 10)}/${fromB.slice(5, 7)}`, JSON.stringify(gB))
  const lastDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(Date.now() - 5 * 86400000))
  const rowsA = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=drill-row]')].map(r=>r.innerText.replace(/\\s+/g,' ')))`).then(JSON.parse)
  const e1row = rowsA.find((r) => r.includes('89001') || r.includes('E1'))
  check(`[${width}] the drill row of the reminded invoice shows "תזכורת אחרונה: ${dmy(lastDate)} (1)"`, !!e1row && e1row.includes(`תזכורת אחרונה: ${dmy(lastDate)} (1)`), e1row)
  check(`[${width}] drill: other rows do not show a last-reminder line`, rowsA.filter((r) => r.includes('תזכורת אחרונה')).length === 1)
  check(`[${width}] drill: no horizontal page scroll`, await p.hscroll())
  await p.shot(`d${width}-drill-r3`)

  // ── open the reminder dialog from client A's group ──
  await p.ev(`[...document.querySelectorAll('[data-testid=drill-group]')].find(g=>g.innerText.includes('לקוח א')).querySelector('[data-testid=drill-remind-btn]').click()`)
  await p.wait(`!!document.querySelector('[data-testid=reminder-dialog]')`)
  await p.wait(`document.querySelectorAll('[data-testid=reminder-invoice]').length>0 || !!document.querySelector('[data-testid=reminder-empty]')`)
  await p.sleep(600)
  check(`[${width}] the drill closed and the reminder dialog is open (RTL)`, (await p.count('[data-testid=drilldown-dialog]')) === 0 && (await p.ev(`document.querySelector('[data-testid=reminder-dialog]').getAttribute('dir')`)) === 'rtl')
  const invs = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=reminder-invoice]')].map(li=>({t:li.innerText.replace(/\\s+/g,' '),checked:li.querySelector('[data-testid=reminder-invoice-check]').getAttribute('aria-checked')??li.querySelector('[data-testid=reminder-invoice-check]').dataset.checked??null})))`).then(JSON.parse)
  check(`[${width}] dialog lists exactly the 3 eligible invoices of client A (oldest due first), not the in-window nor the paid one`, invs.length === 3 && invs[0].t.includes('89003') && invs[1].t.includes('89002') && invs[2].t.includes('89001') && !invs.some((i) => i.t.includes('89004') || i.t.includes('89005')), JSON.stringify(invs.map((i) => i.t.slice(0, 40))))
  check(`[${width}] each row: number, invoice date, amount ₪X + מע"מ, due date, days late`, invs[0].t.includes('₪4,200 + מע"מ') && invs[1].t.includes('₪1,500.50 + מע"מ') && invs[2].t.includes(dmy(shiftDay(today, -20))) && /30 ימי איחור/.test(invs[0].t), invs[0].t)
  check(`[${width}] row shows "תזכורת אחרונה: …(1)" for the reminded one and "לא נשלחה תזכורת" for the others`, invs[2].t.includes(`תזכורת אחרונה: ${dmy(lastDate)} (1)`) && invs[0].t.includes('לא נשלחה תזכורת') && invs[1].t.includes('לא נשלחה תזכורת'), JSON.stringify(invs.map((i) => i.t)))
  check(`[${width}] the invoice without a stored PDF says "לחשבון 89002 אין קובץ שמור — יישלח ללא צירוף"`, invs[1].t.includes('לחשבון 89002 אין קובץ שמור — יישלח ללא צירוף'))
  check(`[${width}] all 3 are checked by default`, (await p.ev(`[...document.querySelectorAll('[data-testid=reminder-invoice-check]')].filter(c=>c.getAttribute('aria-checked')==='true'||c.hasAttribute('data-checked')).length`)) === 3)
  check(`[${width}] recipients prefilled from the client e-mail (de-duplicated case-insensitively)`, (await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=reminder-chip]')].map(c=>c.innerText.trim().toLowerCase()))`).then(JSON.parse)).join() === 'test-r50-client@example.com,second-r50@example.com')
  check(`[${width}] default level = 2 (an included invoice already had a reminder), hint says so`, (await p.ev(`document.querySelector('[data-testid=reminder-level-2]').checked`)) === true && (await p.text('[data-testid=reminder-level-hint]')).includes('נוסח 2'))
  let body = await p.ev(`document.querySelector('[data-testid=reminder-body]').value`)
  check(`[${width}] body = level-2 text: lists the 3 invoices, "החשבונות הבאים היו אמורים להיות משולמים"`, body.includes('החשבונות הבאים היו אמורים להיות משולמים, ועד היום התשלום לא התקבל:') && body.includes('חשבון עסקה 89001 מתאריך') && body.includes('חשבון עסקה 89002') && body.includes('חשבון עסקה 89003'))
  check(`[${width}] mixed attachments: only invoices WITH a PDF are called attached`, body.includes('החשבונות 89003, 89001 מצורפים שוב.') && !body.includes('החשבונות מצורפים שוב.'), body.split('\n').slice(-6).join('|'))
  check(`[${width}] subject + attachment names built from the checked invoices`, (await p.text('[data-testid=reminder-subject]')) === 'BANANI HR | תזכורת: חשבונות עסקה 89003, 89002, 89001' && (await p.text('[data-testid=reminder-attachments]')) === 'חשבון עסקה 89003 - BANANI HR.pdf · חשבון עסקה 89001 - BANANI HR.pdf')
  check(`[${width}] Outlook not connected → connect button + message, send disabled`, (await p.count('[data-testid=reminder-not-connected]')) === 1 && (await p.ev(`document.querySelector('[data-testid=reminder-submit]').disabled`)) === true)
  check(`[${width}] no emoji / never "מקדמה" / no warranty / no upsell in the body`, !/\p{Extended_Pictographic}/u.test(body) && !body.includes('מקדמה') && !/אחריות|הדרכות|משרות נוספות/.test(body))
  check(`[${width}] reminder dialog: no horizontal page scroll`, await p.hscroll())
  await p.shot(`d${width}-reminder-notconnected`)

  // uncheck the reminded one → no invoice has a reminder → level 1 automatically
  await p.clickTid('reminder-invoice-check', 2); await p.sleep(400)
  check(`[${width}] unchecking the reminded invoice → level switches to 1 automatically`, (await p.ev(`document.querySelector('[data-testid=reminder-level-1]').checked`)) === true && (await p.text('[data-testid=reminder-level-hint]')).includes('נוסח 1'))
  body = await p.ev(`document.querySelector('[data-testid=reminder-body]').value`)
  check(`[${width}] level-1 several-invoices text`, body.includes('רציתי לוודא שחשבונות העסקה הבאים הגיעו אליכם, ומועד התשלום שלהם כבר עבר:') && body.includes('החשבון 89003 מצורף שוב לנוחיותכם. אם התשלום כבר יצא, אשמח לעדכון.'), body)
  // uncheck all → at least one required
  await p.clickTid('reminder-invoice-check', 1); await p.clickTid('reminder-invoice-check', 0); await p.sleep(400)
  check(`[${width}] nothing checked → "יש לבחור לפחות חשבון אחד", send disabled`, (await p.count('[data-testid=reminder-none-selected]')) === 1 && (await p.ev(`document.querySelector('[data-testid=reminder-submit]').disabled`)) === true)
  await p.clickTid('reminder-invoice-check', 0); await p.sleep(400)   // only E3 (single, with PDF)
  body = await p.ev(`document.querySelector('[data-testid=reminder-body]').value`)
  check(`[${width}] single invoice, level 1 — exact opening sentence`, body.includes(`רציתי לוודא שחשבון עסקה 89003 מתאריך ${dmy(shiftDay(today, -50))}, על סך ₪4,200 + מע"מ, הגיע אליכם. לפי תנאי התשלום, מועד התשלום היה ${dmy(shiftDay(today, -30))}.`) && body.includes('החשבון מצורף שוב לנוחיותכם.'), body)
  check(`[${width}] subject for one invoice`, (await p.text('[data-testid=reminder-subject]')) === 'BANANI HR | תזכורת: חשבון עסקה 89003')
  // manual level switch + edit + reset
  await p.clickTid('reminder-level-2'); await p.sleep(300)
  check(`[${width}] switching to level 2 by hand → hint "נבחר ידנית", level-2 text`, (await p.text('[data-testid=reminder-level-hint]')).includes('ידנית') && (await p.ev(`document.querySelector('[data-testid=reminder-body]').value`)).includes('היה אמור להיות משולם ב-'))
  const gen = await p.ev(`document.querySelector('[data-testid=reminder-body]').value`)
  await p.setInput('[data-testid=reminder-body]', gen + '\nשורה שנוספה ידנית'); await p.sleep(300)
  check(`[${width}] editing the body shows "אפס לנוסח המקורי"`, (await p.count('[data-testid=reminder-reset-body]')) === 1)
  await p.clickTid('reminder-reset-body'); await p.sleep(300)
  check(`[${width}] reset restores the generated text`, (await p.ev(`document.querySelector('[data-testid=reminder-body]').value`)) === gen && (await p.count('[data-testid=reminder-reset-body]')) === 0)
  await p.clickTid('reminder-level-1'); await p.sleep(300)

  // ── Outlook connected → send (mocked) ──
  await p.clickTid('reminder-close'); await p.sleep(600)
  check(`[${width}] closing the reminder dialog returns to the באיחור drill`, (await p.count('[data-testid=drilldown-dialog]')) === 1)
  await svc.from('ms_mail_connections').upsert({ profile_id: adminId, ms_upn: 'oren@banani-hr.com', refresh_token_enc: 'qa-not-a-real-token' })
  await p.ev(`[...document.querySelectorAll('[data-testid=drill-group]')].find(g=>g.innerText.includes('לקוח א')).querySelector('[data-testid=drill-remind-btn]').click()`)
  await p.wait(`document.querySelectorAll('[data-testid=reminder-invoice]').length>0`); await p.sleep(900)
  check(`[${width}] connected → no "not connected" banner, send enabled`, (await p.count('[data-testid=reminder-not-connected]')) === 0 && (await p.ev(`document.querySelector('[data-testid=reminder-submit]').disabled`)) === false)
  await p.clickTid('reminder-invoice-check', 2); await p.sleep(300)   // E1 off → E3 + E2
  await p.clearReqs()
  await p.q('send-payment-reminder', { json: { ok: false, code: 'too_soon', error: 'תזכורת נשלחה ללקוח זה עתה — המתן רגע לפני שליחה נוספת' }, delay: 600 })
  await p.clickTid('reminder-submit'); await p.sleep(250)
  check(`[${width}] sending state shows "שולח…" and the button is disabled`, (await p.text('[data-testid=reminder-submit]')) === 'שולח…' && (await p.ev(`document.querySelector('[data-testid=reminder-submit]').disabled`)) === true)
  await p.sleep(1200)
  check(`[${width}] server error shown inline in Hebrew, the dialog stays open and can retry`, (await p.text('[data-testid=reminder-error]'))?.includes('המתן רגע') && (await p.ev(`document.querySelector('[data-testid=reminder-submit]').disabled`)) === false)
  await p.q('send-payment-reminder', { json: { ok: true, sent: true, logged: true, count: 2, attached: 1, to: ['x'] }, delay: 300 })
  await p.clickTid('reminder-submit'); await p.sleep(1500)
  const reqs = await p.reqs('send-payment-reminder')
  const last = reqs[reqs.length - 1]?.body
  check(`[${width}] the request: client_id, the 2 event ids (oldest due first), recipients, body, level 1`, last?.client_id === s.clientId && JSON.stringify(last.event_ids) === JSON.stringify([s.ui.E3.eventId, s.ui.E2.eventId]) && last.level === 1 && last.to.length === 2 && last.body.includes('89003'), JSON.stringify(last).slice(0, 300))
  check(`[${width}] the request carries NO subject / attachment / eligibility claims (server builds them)`, !('subject' in last) && !('attachments' in last))
  check(`[${width}] success message "נשלחה תזכורת על 2 חשבונות"`, (await p.text('[data-testid=reminder-done]'))?.includes('נשלחה תזכורת על 2 חשבונות'))
  await p.shot(`d${width}-reminder-done`)
  await p.clickTid('reminder-close'); await p.sleep(600)
  check(`[${width}] only the scripted calls happened — 2 attempts to send-payment-reminder, 0 to send-billing-email / paperless-invoice`, (await p.reqs('send-payment-reminder')).length === 2 && (await p.reqs('send-billing-email')).length === 0 && (await p.reqs('paperless-invoice')).length === 0)
  await p.key('Escape'); await p.sleep(400)

  // ── loading + error states of the dialog ──
  await p.nav('https://app.banani-hr.com/', 6500); await p.closePopups()
  await p.clickTid('m-r3'); await p.sleep(900)
  await p.inject(null, '/rest/v1/billing_events\\?select=id%2C', 2500)
  await p.ev(`[...document.querySelectorAll('[data-testid=drill-group]')].find(g=>g.innerText.includes('לקוח א')).querySelector('[data-testid=drill-remind-btn]').click()`)
  await p.sleep(700)
  check(`[${width}] dialog LOADING state ("טוען…") while the invoices load`, (await p.count('[data-testid=reminder-loading]')) === 1 && (await p.ev(`document.querySelector('[data-testid=reminder-submit]').disabled`)) === true)
  await p.sleep(3200)
  await p.clickTid('reminder-close'); await p.sleep(500); await p.key('Escape'); await p.sleep(300)
  await p.inject('/rest/v1/billing_events\\?select=id%2C')
  await p.clickTid('m-r3'); await p.sleep(900)
  await p.ev(`[...document.querySelectorAll('[data-testid=drill-group]')].find(g=>g.innerText.includes('לקוח א')).querySelector('[data-testid=drill-remind-btn]').click()`)
  await p.sleep(1800)
  check(`[${width}] dialog ERROR state: Hebrew message, send disabled`, (await p.count('[data-testid=reminder-load-error]')) === 1 && (await p.ev(`document.querySelector('[data-testid=reminder-submit]').disabled`)) === true)
  await p.inject(null)
  await p.clickTid('reminder-close'); await p.sleep(500); await p.key('Escape'); await p.sleep(300)

  // ── empty state: client C's only invoice gets paid AFTER the drill rendered ──
  await p.nav('https://app.banani-hr.com/', 6500); await p.closePopups()
  await p.clickTid('m-r3'); await p.sleep(900)
  const cBtn = await p.ev(`!![...document.querySelectorAll('[data-testid=drill-group]')].find(g=>g.innerText.includes('לקוח ג'))?.querySelector('[data-testid=drill-remind-btn]')`)
  check(`[${width}] client C shows the button while its invoice is late`, cBtn === true)
  await svc.from('billing_events').update({ status: 'paid', payment_date: today, receipt_number: 'RQA' }).eq('id', s.ui.C1.eventId)
  await p.ev(`[...document.querySelectorAll('[data-testid=drill-group]')].find(g=>g.innerText.includes('לקוח ג')).querySelector('[data-testid=drill-remind-btn]').click()`)
  await p.wait(`!!document.querySelector('[data-testid=reminder-empty]')`)
  check(`[${width}] dialog EMPTY state: "אין חשבונות הזכאים לתזכורת ללקוח זה", send disabled`, (await p.text('[data-testid=reminder-empty]'))?.includes('אין חשבונות הזכאים') && (await p.ev(`document.querySelector('[data-testid=reminder-submit]').disabled`)) === true)
  await svc.from('billing_events').update({ status: 'billed', payment_date: null, receipt_number: null }).eq('id', s.ui.C1.eventId)
  await p.clickTid('reminder-close'); await p.sleep(500); await p.key('Escape'); await p.sleep(300)

  // ── דוחות חיוב: row action ──
  await p.nav(`https://app.banani-hr.com/billing-reports?client=${s.clientId}`, 7500); await p.closePopups(); await p.sleep(500)
  check(`[${width}] דוחות חיוב: RTL, no horizontal PAGE scroll`, await p.ev(`document.documentElement.dir==='rtl' || !!document.querySelector('[dir=rtl]')`) && await p.hscroll())
  const rows = await p.ev(`JSON.stringify([...document.querySelectorAll('tbody tr')].map(tr=>({t:tr.innerText.replace(/\\s+/g,' ').slice(0,200),remind:!!tr.querySelector('[data-testid=paperless-remind-btn]'),last:tr.querySelector('[data-testid=row-last-reminder]')?.innerText??null})))`).then(JSON.parse)
  const byNum = (n) => rows.find((r) => r.t.includes(TAG) && r.t.includes(String(n))) ?? rows.find((r) => r.t.includes(String(n)))
  check(`[${width}] the row action appears on the 3 eligible rows only (not in-window, not paid)`, rows.filter((r) => r.remind).length === 3, JSON.stringify(rows.map((r) => [r.t.slice(0, 30), r.remind])))
  check(`[${width}] last-reminder line under the reminded row`, rows.filter((r) => r.last).length === 1 && rows.find((r) => r.last).last === `תזכורת אחרונה: ${dmy(lastDate)} (1)`, JSON.stringify(rows.map((r) => r.last)))
  await p.shot(`d${width}-billing-reports`)
  // open E3's row (the third remind button in table order — find by row text)
  const idx = await p.ev(`[...document.querySelectorAll('tbody tr')].findIndex(tr=>tr.querySelector('[data-testid=paperless-remind-btn]') && tr.innerText.includes('${s.ui.E3.number}') || (tr.querySelector('[data-testid=paperless-remind-btn]') && [...tr.querySelectorAll('input')].some(i=>i.value==='${s.ui.E3.number}')))`)
  await p.ev(`document.querySelectorAll('tbody tr')[${idx}].querySelector('[data-testid=paperless-remind-btn]').click()`)
  await p.wait(`document.querySelectorAll('[data-testid=reminder-invoice]').length>0`); await p.sleep(700)
  const pre = await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=reminder-invoice]')].map(li=>({n:li.innerText.match(/\\d{5}/)?.[0],on:li.querySelector('[data-testid=reminder-invoice-check]').getAttribute('aria-checked')==='true'||li.querySelector('[data-testid=reminder-invoice-check]').hasAttribute('data-checked')})))`).then(JSON.parse)
  check(`[${width}] row entry opens the SAME dialog for the client: that invoice pre-checked, the client's other eligible invoices shown UNchecked`, pre.length === 3 && pre.filter((x) => x.on).length === 1 && pre.find((x) => x.on).n === s.ui.E3.number, JSON.stringify(pre))
  check(`[${width}] pre-selected single invoice → single-invoice subject`, (await p.text('[data-testid=reminder-subject]')) === 'BANANI HR | תזכורת: חשבון עסקה 89003')
  check(`[${width}] dialog from the row: no horizontal page scroll`, await p.hscroll())
  await p.clickTid('reminder-close'); await p.sleep(500)

  // ── TransactionDialog: read-only reminder summary line (admin) ──
  await p.nav(`https://app.banani-hr.com/billing-reports?client=${s.clientId}`, 7000); await p.closePopups()
  await p.ev(`(()=>{const tr=[...document.querySelectorAll('tbody tr')].find(tr=>[...tr.querySelectorAll('input')].some(i=>i.value==='${s.ui.E1.number}'));tr.querySelector('[data-testid=open-deal-link]').click();return 1})()`)
  await p.wait(`!!document.querySelector('[data-testid=reminder-summary]')`, 12000)
  check(`[${width}] deal dialog (חשבון עסקה block): "תזכורות תשלום: 1 · אחרונה ${dmy(lastDate)}"`, (await p.text('[data-testid=reminder-summary]')) === `תזכורות תשלום: 1 · אחרונה ${dmy(lastDate)}`, await p.text('[data-testid=reminder-summary]'))
  check(`[${width}] deal dialog: the existing "שלח ללקוח"/"בטל הפקה" actions untouched (still present for the issued row)`, (await p.count('[data-testid=paperless-actions]')) >= 1)
  await p.shot(`d${width}-deal-dialog`)
  p.close()
}

const only = process.argv[2] ? [Number(process.argv[2])] : [1440, 1024]
for (const w of only) await run(w)

// ── non-admin roles: no reminder surface at all ──
console.log('\n===== administration (מנהלה) =====')
{
  const p = await launch('administration', 1440)
  await p.nav(`https://app.banani-hr.com/billing-reports?client=${s.clientId}`, 7500); await p.closePopups()
  check('administration: billing reports render with rows', (await p.count('tbody tr')) > 0)
  check('administration: NO "שלח תזכורת" button, NO paperless actions, no last-reminder line', (await p.count('[data-testid=paperless-remind-btn]')) === 0 && (await p.count('[data-testid=paperless-actions]')) === 0 && (await p.count('[data-testid=row-last-reminder]')) === 0)
  await p.nav('https://app.banani-hr.com/', 6500); await p.closePopups()
  check('administration: no תמונת מצב section (unchanged) and no reminder dialog', (await p.count('[data-testid=status-picture]')) === 0 && (await p.count('[data-testid=reminder-dialog]')) === 0)
  p.close()
}
await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exitCode = fails ? 1 : 0
