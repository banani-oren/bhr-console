// Repair 83 — live UI QA on app.banani-hr.com with [TEST-R83] users / clients / deals (scripts/r83/seed.mjs create).
// Guarded browser (cdp.mjs): no edge function is ever reached (the Paperless issue dialog's preview is blocked → its
// error state; nothing can be issued); the only write is the save RPC of a [TEST-R83] deal.
import { launch, sleep } from './cdp.mjs'
import { check, summary, svc, state } from './lib.mjs'
const s = state()
const H = (t) => JSON.stringify(t)
const TAG = '[TEST-R83]'
const norm = (x) => String(x ?? '').replace(/[\u200e\u200f\u00a0\s]+/g, '')
const has = (txt, sub) => norm(txt).includes(norm(sub))
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)
const D = `document.querySelector('[role=dialog]')`
const mouseClick = async (p, expr) => {
  const r = JSON.parse(await p.ev(`(()=>{const e=${expr};if(!e)return 'null';e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();return JSON.stringify({x:b.x+b.width/2,y:b.y+b.height/2})})()`))
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 })
  return true
}
const setVal = (p, expr, v) => p.ev(`(()=>{const el=${expr};if(!el)return false;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${H(v)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`)
const openDeal = async (p, pos) => {
  await p.nav(`/transactions?q=${encodeURIComponent(TAG)}`, 5000); await p.closePopups(); await sleep(500)
  await p.ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${H(pos)}))?.click()`)
  return p.wait(`!!${D} && ${D}.innerText.includes('חיובים ותשלומים') && !!document.querySelector('[data-testid^=send-plan-]')`, 12000)
}
const tipOf = (p, id) => p.ev(`(()=>{const e=document.querySelector('[data-testid="${id}"]');return e?JSON.stringify({t:e.innerText,title:e.title,cls:e.className}):null})()`).then((x) => (x ? JSON.parse(x) : null))
const evDates = async (id) => (await svc.from('billing_events').select('event_index, billing_date, status').eq('transaction_id', id).order('event_index')).data
const rowText = (p, pos) => p.ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${H(pos)}))?.innerText ?? null`)
const salaryCell = (p, pos) => p.ev(`(()=>{const r=[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${H(pos)}));const c=r?.querySelector('[data-testid=salary-cell]');return c?JSON.stringify({t:c.innerText,est:!!c.querySelector('[data-testid=salary-estimated]'),grey:!!c.querySelector('.text-muted-foreground')}):null})()`).then((x) => (x ? JSON.parse(x) : null))
// the browser renders "12,000 ₪" (no agorot) — compare the digits only
const ILS = (n) => n.toLocaleString('en-US') + '₪'
const { D1, D2, D3, D4 } = s.deals

for (const width of [1440, 1024]) {
  console.log(`\n═══════ admin · ${width} ═══════`)
  const p = await launch('admin', width)
  check(`${width}: html dir=rtl`, (await p.ev('document.documentElement.dir || document.body.dir')) === 'rtl')

  // ── C: Transactions "שכר" ──
  await p.nav(`/transactions?q=${encodeURIComponent(TAG)}`, 5500); await p.closePopups(); await sleep(800)
  const c1 = await salaryCell(p, D1.pos), c3 = await salaryCell(p, D3.pos)
  check(`${width}: שכר of D1 = the FINAL salary ${ILS(12000)} (expected was 10,000), not greyed`, has(c1?.t, ILS(12000)) && !c1.est, H(c1))
  check(`${width}: שכר of D3 (no final) = ${ILS(9000)} greyed "(משוער)"`, has(c3?.t, ILS(9000)) && has(c3?.t, '(משוער)') && c3.est && c3.grey, H(c3))
  check(`${width}: no horizontal page scroll (Transactions)`, await p.hscroll())
  // sort by שכר (desc then asc) follows the displayed value
  const order = async () => JSON.parse(await p.ev(`JSON.stringify([...document.querySelectorAll('tbody tr')].map(r=>r.querySelector('[data-testid=salary-cell]')?.innerText).filter(Boolean))`))
  await p.ev(`[...document.querySelectorAll('thead th')].find(th=>th.innerText.trim().startsWith('שכר'))?.querySelector('button,span,div')?.click()`); await sleep(600)
  const o1 = await order()
  await p.ev(`[...document.querySelectorAll('thead th')].find(th=>th.innerText.trim().startsWith('שכר'))?.querySelector('button,span,div')?.click()`); await sleep(600)
  const o2 = await order()
  const nums = (o) => o.map((t) => Number(t.replace(/[^\d.]/g, '').replace(/\.00$/, '')) || 0)
  const sortedAsc = (a) => a.every((v, i) => i === 0 || a[i - 1] <= v), sortedDesc = (a) => a.every((v, i) => i === 0 || a[i - 1] >= v)
  check(`${width}: sorting by שכר uses the displayed value (one click asc/desc, the other the reverse)`, (sortedAsc(nums(o1)) && sortedDesc(nums(o2))) || (sortedDesc(nums(o1)) && sortedAsc(nums(o2))), H([o1, o2]))
  if (width === 1440) await p.shot('r83-transactions-1440')

  // ── B: deal dialog ──
  check(`${width}: D1 dialog opens with recommendations`, await openDeal(p, D1.pos))
  const t1 = await tipOf(p, 'send-plan-1'), t2 = await tipOf(p, 'send-plan-2')
  check(`${width}: 30% → "מומלץ לשליחה: 30/12/2026", tooltip by the agreement (15 days)`, has(t1?.t, 'מומלץ לשליחה: 30/12/2026') && t1.title === 'לפי ההסכם: 15 ימים מתחילת העבודה', H(t1))
  check(`${width}: 70% → "מומלץ לשליחה: 03/02/2027", tooltip 10 days before the guarantee (13/02/2027)`, has(t2?.t, 'מומלץ לשליחה: 03/02/2027') && t2.title === '10 ימים לפני תום האחריות (13/02/2027)', H(t2))
  const cd = await p.tidText('warranty-countdown')
  check(`${width}: warranty countdown "נותרו ${days(today, '2027-02-13')} ימים"`, cd === `נותרו ${days(today, '2027-02-13')} ימים`, cd)
  check(`${width}: dialog dir=rtl`, (await p.ev(`${D}.getAttribute('dir') || getComputedStyle(${D}).direction`)) === 'rtl')
  if (width === 1440) await p.shot('r83-dialog-d1-1440')

  // Paperless issue confirm (blocked preview — the summary always shows): 70% → the guarantee line; 30% → none
  const btns = await p.count('[role=dialog] [data-testid=paperless-issue-btn]')
  check(`${width}: two issue buttons (both events eligible, fake Paperless card)`, btns === 2, String(btns))
  await mouseClick(p, `[...document.querySelectorAll('[role=dialog] [data-testid=paperless-issue-btn]')][1]`)
  await p.wait(`!!document.querySelector('[data-testid=paperless-dialog]')`, 6000)
  const wl = await p.tidText('paperless-warranty-line')
  check(`${width}: issue confirm (70%) → "תום אחריות: 13/02/2027 (בעוד ${days(today, '2027-02-13')} ימים)"`, wl === `תום אחריות: 13/02/2027 (בעוד ${days(today, '2027-02-13')} ימים)`, wl)
  if (width === 1440) await p.shot('r83-issue-confirm-1440')
  await p.escape(); await sleep(600)
  if (!(await p.ev(`!!${D} && ${D}.innerText.includes('חיובים ותשלומים')`))) await openDeal(p, D1.pos)
  await mouseClick(p, `[...document.querySelectorAll('[role=dialog] [data-testid=paperless-issue-btn]')][0]`)
  await p.wait(`!!document.querySelector('[data-testid=paperless-dialog]')`, 6000)
  check(`${width}: issue confirm (30%, by agreement) → no guarantee line`, (await p.count('[data-testid=paperless-warranty-line]')) === 0 && (await p.count('[data-testid=paperless-dialog]')) === 1)
  await p.escape(); await sleep(600)

  // D4 (clamped) + D2 (single entry)
  check(`${width}: D4 dialog opens`, await openDeal(p, D4.pos))
  const c4 = await tipOf(p, 'send-plan-2')
  check(`${width}: D4 70% clamped to the first payment 16/12/2026, amber + clamp note`, has(c4?.t, '16/12/2026') && c4.title.includes('הוקדם מדי') && c4.cls.includes('amber'), H(c4))
  // EXISTING behaviour (kept, reported): opening the dialog recomputes the warranty = start + client warranty_days, so a
  // manually typed end (D4: 20/12/2026) shows the recomputed 30/01/2027 in the field + countdown until the next save.
  const cd4 = await p.tidText('warranty-countdown')
  check(`${width}: D4 countdown follows the live field (recomputed start + 60 = 30/01/2027 → "נותרו ${days(today, '2027-01-30')} ימים")`, cd4 === `נותרו ${days(today, '2027-01-30')} ימים`, cd4)
  await p.escape(); await sleep(500)
  check(`${width}: D2 dialog opens`, await openDeal(p, D2.pos))
  const c2 = await tipOf(p, 'send-plan-1')
  check(`${width}: D2 single entry = guarantee-tied → 20/01/2027, tooltip (30/01/2027)`, has(c2?.t, '20/01/2027') && c2.title === '10 ימים לפני תום האחריות (30/01/2027)', H(c2))
  await p.escape(); await sleep(500)

  // ── B: דוחות חיוב ──
  await p.nav(`/billing-reports?client=${s.clients.A.id}`, 6500); await p.closePopups(); await sleep(1000)
  const tips = JSON.parse(await p.ev(`JSON.stringify([...document.querySelectorAll('[data-testid=planned-send-tip]')].map(e=>({title:e.title,t:e.innerText,badge:!!e.querySelector('[data-testid=within-warranty-badge]')})))`))
  check(`${width}: דוחות חיוב — tooltip on un-invoiced גיוס planned dates (≥ 6 TEST events)`, tips.length >= 6, H(tips.length))
  check(`${width}: 70% of D1 → title "10 ימים לפני תום האחריות (13/02/2027)" + badge "בתוך תקופת האחריות"`, tips.some((x) => x.title === '10 ימים לפני תום האחריות (13/02/2027)' && x.badge && has(x.t, 'בתוך תקופת האחריות')), H(tips))
  check(`${width}: 30% of D1 → title by the agreement`, tips.some((x) => x.title === 'לפי ההסכם: 15 ימים מתחילת העבודה'), '')
  check(`${width}: D4 (guarantee ended today) → no "בתוך תקופת האחריות" badge`, tips.filter((x) => x.title.includes('(20/12/2026)')).every((x) => !x.badge) && tips.some((x) => x.title.includes('(20/12/2026)')), H(tips.filter((x) => x.title.includes('20/12/2026'))))
  check(`${width}: no horizontal page scroll (דוחות חיוב)`, await p.hscroll())
  if (width === 1440) await p.shot('r83-billing-reports-1440')
  const g = await p.guard()
  check(`${width}: guard — no edge function reached except blocked; no write`, g.writes.length === 0 && g.blocked.every((b) => b.url.includes('/functions/v1/paperless-invoice')), H(g))
  p.close()
}

// ── the changed save flow: admin edits D1's warranty in the dialog → the 70% follows (warranty − 10); loading + error ──
console.log('\n═══════ save flow · 1440 ═══════')
const p = await launch('admin', 1440)
check('D1 dialog opens', await openDeal(p, D1.pos))
// error state first: the save answers 500 → error shown, nothing changed
await p.ev(`localStorage.setItem('r83_fail_save','1')`)
await setVal(p, `document.querySelector('[role=dialog] [data-testid=warranty-end-input]')`, '2027-02-23'); await sleep(500)
check('typing the warranty end updates the countdown live', (await p.tidText('warranty-countdown')) === `נותרו ${days(today, '2027-02-23')} ימים`, await p.tidText('warranty-countdown'))
await p.clickText('שמור', D); await sleep(2500)
const errTxt = await p.ev(`${D}?.innerText.match(/שגיאה[^\\n]*/)?.[0] ?? ([...document.querySelectorAll('[role=alert],.text-destructive')].map(e=>e.innerText).join(' | ') || null)`)
check('error state: forced 500 → the dialog stays open with an error, DB unchanged', !!(await p.ev(`!!${D}`)) && !!errTxt && JSON.stringify((await evDates(D1.id)).map((e) => e.billing_date)) === '["2026-12-30","2027-02-03"]', errTxt)
await p.ev(`localStorage.removeItem('r83_fail_save');localStorage.setItem('r83_delay_save','2500')`)
await p.clickText('שמור', D); await sleep(700)
const loading = await p.ev(`[...${D}.querySelectorAll('button')].some(b=>b.disabled && /שומר|שמירה/.test(b.innerText))`)
check('loading state: the save button shows a busy, disabled state while saving', loading === true, String(loading))
const closed = await p.wait(`!document.querySelector('[role=dialog]')`, 15000)
await p.ev(`localStorage.removeItem('r83_delay_save')`)
const after = await evDates(D1.id)
check('save → 70% planned at 2027-02-23 − 10 = 2027-02-13; 30% unchanged 2026-12-30', closed && JSON.stringify(after.map((e) => e.billing_date)) === '["2026-12-30","2027-02-13"]', JSON.stringify(after))
check('… warranty stored as typed (manual override kept)', (await svc.from('transactions').select('warranty_end_date').eq('id', D1.id).single()).data.warranty_end_date === '2027-02-23')
check('reopen → "מומלץ לשליחה: 13/02/2027"', (await openDeal(p, D1.pos)) && has((await tipOf(p, 'send-plan-2'))?.t, '13/02/2027'))
await p.escape()
// empty state: the new-deal dialog has no countdown and no recommendation
await p.nav('/transactions', 5000); await p.closePopups()
await p.ev(`[...document.querySelectorAll('button')].find(b=>/עסקה חדשה|הוסף עסקה/.test(b.innerText))?.click()`); await sleep(1500)
check('empty state: new deal → no countdown, no recommendation', (await p.count('[data-testid=warranty-countdown]')) === 0 && (await p.count('[data-testid^=send-plan-]')) === 0)
const g = await p.guard()
check('guard: writes = only the TEST save RPC; no edge function reached', g.writes.every((w) => w.table === 'save_transaction_with_events') && !g.blocked.some((b) => b.url.includes('/functions/v1/')), H(g))
p.close()
summary()
