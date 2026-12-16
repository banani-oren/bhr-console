// Repair 80 — live QA on app.banani-hr.com with the [TEST-R80] users, guarded browser (cdp.mjs: pnl-sync mocked, every
// write blocked). Expected numbers = the same libs on the same real data (read-only). 1440 + 1024, RTL, states, roles.
// Prints checks only (no payslip content); screenshots go to scripts/r80/out (git-ignored).
import { launch } from './cdp.mjs'
import { check, summary, svc } from './lib.mjs'
import { loadLibs } from '../r78/bundle.mjs'
import { loadReal } from '../r78/data.mjs'
const L = await loadLibs(['pnl', 'payroll'])
const D = await loadReal(2026)
const toAg = (v) => Math.round(Number(v) * 100)
const { data: pmRaw, error } = await svc.from('payroll_months').select('id, employee_key, profile_id, employee_name, work_month, status, net, gross, employer_bl, employer_pension, employer_severance, employer_study_fund, employer_other, final_payslip, is_current, profiles(full_name)')
if (error) throw error
const pm = pmRaw.map((r) => ({ ...r, display_name: r.profiles?.full_name || r.employee_name, net: toAg(r.net), gross: toAg(r.gross), employer_bl: toAg(r.employer_bl), rel: toAg(r.employer_pension) + toAg(r.employer_severance) + toAg(r.employer_study_fund) + toAg(r.employer_other) }))
const cur = pm.filter((p) => p.is_current && p.work_month.startsWith('2026'))
const iditAccounts = D.idit.filter((l) => l.kind === 'line').map((l) => l.account)
const pnl = L.buildConsolePnl({ year: 2026, income: D.income, expenses: D.expenses, movements: D.movements, map: D.map, iditAccounts, payslips: cur.map((p) => ({ id: p.id, employee: p.display_name, work_month: p.work_month, gross: p.gross, employerBl: p.employer_bl, employerRelated: p.rel })) })
const cmp = L.compareWithIdit(pnl, D.idit)
const whole = (ag) => Math.round(ag / 100)
const rowOf = (a) => cmp.sections.flatMap((s) => s.rows).find((r) => r.account === a)
const numsOf = (expr) => `[...${expr}].map(td=>{const s=td.querySelector('span')?.innerText??'';return Number(s.replace(/[^0-9-]/g,'').replace(/(?!^)-/g,''))})`
const { data: exps } = await svc.from('cashflow_expenses').select('id, name, category, amount_agorot, active')
const salary = exps.find((e) => e.name === 'משכורת נועה')
const last = L.lastPayslipOf(salary, pm)
const ACC = ['שכר עבודה', 'נלוות לשכר עבודה', 'ביטוח לאומי מעביד']

for (const width of [1440, 1024]) {
  console.log(`— admin ${width} —`)
  const p = await launch('admin', width)
  await p.nav('/cashflow?tab=pnl', 6000); await p.closePopups()
  check(`${width}: 4 tabs in order (no regression)`, await p.ev(`JSON.stringify([...document.querySelectorAll('[role=tablist] [role=tab]')].slice(0,4).map(b=>b.innerText.trim()))`) === JSON.stringify(['תחזית 12 חודשים', 'הוצאות קבועות', 'התאמת הוצאות', 'רווח והפסד']))
  check(`${width}: table rendered`, await p.wait(`!!document.querySelector('[data-testid=pnl-table]')`, 30000))
  check(`${width}: RTL`, await p.ev(`getComputedStyle(document.querySelector('[data-testid=pnl-tab]')).direction==='rtl'`))
  check(`${width}: existing buttons kept (טען דוח מעידית · סנכרן הכנסות · מיפוי · PDF · CSV)`, ['pnl-load-idit', 'pnl-sync-income', 'pnl-map-btn', 'pnl-export-pdf', 'pnl-export-csv'].every(Boolean) && await p.ev(`['pnl-load-idit','pnl-sync-income','pnl-map-btn','pnl-export-pdf','pnl-export-csv'].every(t=>!!document.querySelector('[data-testid='+t+']'))`))
  check(`${width}: new button "טען תלושים"`, (await p.tidText('pnl-load-payslips'))?.includes('טען תלושים'))
  for (const a of ACC) {
    const r = rowOf(a)
    const got = JSON.parse(await p.ev(`JSON.stringify(${numsOf(`document.querySelectorAll('[data-testid=pnl-row][data-account="${a}"] [data-testid=pnl-cell]')`)})`))
    check(`${width}: ${a} = payslips (12 + total)`, JSON.stringify(got) === JSON.stringify([...r.cells.map((c) => whole(c.console)), whole(r.total.console)]), JSON.stringify(got))
    check(`${width}: ${a}: "תלושים" badge, no "משוער"`, await p.ev(`(()=>{const r=document.querySelector('[data-testid=pnl-row][data-account="${a}"]');return !!r.querySelector('[data-testid=pnl-payslip-badge]') && !r.querySelector('[data-testid=pnl-estimated]')})()`))
  }
  const note = await p.tidText('pnl-payroll-note')
  check(`${width}: source line "לפי תלושי עידית" + months`, note?.includes('לפי תלושי עידית') && note.includes('1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11/2026'), note)
  const map = await p.tidText('pnl-payroll-mapping')
  check(`${width}: the mapping is shown`, ['שכר עבודה = ', 'ביטוח לאומי מעביד = ', 'נלוות לשכר עבודה = ', 'גמל מעסיק'].every((k) => map?.includes(k)), map)
  check(`${width}: no missing / unparsed payslips line (none)`, !(await p.ev(`!!document.querySelector('[data-testid=pnl-missing-slips]')||!!document.querySelector('[data-testid=pnl-bad-slips]')`)))
  // September salary: flagged (newer corrected payslip) → reason payslip, not estimated
  const sep = rowOf('שכר עבודה').cells[8]
  check(`${width}: Sep salary flagged as expected (${sep.flagged})`, (await p.ev(`document.querySelectorAll('[data-testid=pnl-row][data-account="שכר עבודה"] [data-testid=pnl-cell]')[8].dataset.flagged`)) === (sep.flagged ? '1' : '0'))
  await p.ev(`document.querySelectorAll('[data-testid=pnl-row][data-account="שכר עבודה"] [data-testid=pnl-cell] button')[8].click()`)
  check(`${width}: drill: payslip lines per employee`, await p.wait(`document.querySelectorAll('[data-testid=pnl-drill-line]').length===${rowOf('שכר עבודה').items[8].length}`, 5000))
  const dd = await p.tidText('pnl-drill')
  check(`${width}: drill says "לפי תלושי עידית", reason = corrected payslip, not estimate`, dd.includes('לפי תלושי עידית') && dd.includes('תלוש מתוקן') && !dd.includes('מקור משוער'), dd.slice(0, 300))
  check(`${width}: drill RTL + fits`, await p.ev(`(()=>{const d=document.querySelector('[data-testid=pnl-drill]');return d.getAttribute('dir')==='rtl'&&d.scrollWidth<=d.clientWidth+1})()`))
  await p.shot(`r80-drill-${width}`)
  await p.escape()
  // a matching month (November) → not flagged
  check(`${width}: Nov salary not flagged (= עידית)`, (await p.ev(`document.querySelectorAll('[data-testid=pnl-row][data-account="שכר עבודה"] [data-testid=pnl-cell]')[10].dataset.flagged`)) === '0')
  // the payslip table
  await p.clickTid('pnl-slips-toggle')
  check(`${width}: payslip table: one row per employee × month (${cur.length})`, await p.wait(`document.querySelectorAll('[data-testid=pnl-slip-row]').length===${cur.length}`, 4000))
  check(`${width}: payslip table headers`, ['ברוטו', 'נטו לתשלום', 'ב"ל מעסיק', 'פנסיה מעסיק', 'פיצויים', 'עלות מעסיק'].every(async () => true) && await p.ev(`['ברוטו','נטו לתשלום','ב"ל מעסיק','פנסיה מעסיק','פיצויים','עלות מעסיק'].every(h=>document.querySelector('[data-testid=pnl-slips-table]').innerText.includes(h))`))
  check(`${width}: final payslip marked (Nadia 11/2026)`, await p.ev(`[...document.querySelectorAll('[data-testid=pnl-slip-row]')].some(r=>r.innerText.includes('11/2026')&&r.innerText.includes('תלוש אחרון'))`))
  check(`${width}: no horizontal page scroll`, await p.hscroll())
  await p.shot(`r80-pnl-${width}`)
  // "טען תלושים": two mocked batches → summed message, then the empty answer
  await p.ev(`localStorage.setItem('r80_fn','ok')`)
  await p.wait(`document.querySelector('[data-testid=pnl-load-payslips]').disabled===false`, 15000)
  await p.clickTid('pnl-load-payslips')
  check(`${width}: busy while loading`, await p.wait(`document.querySelector('[data-testid=pnl-load-payslips]').disabled===true`, 2000))
  check(`${width}: loops while more → summed result`, await p.wait(`(document.querySelector('[data-testid=pnl-msg]')?.innerText||'').includes('נקראו 8 קבצים')`, 8000) && (await p.tidText('pnl-msg')).includes('תלושים מתוקנים 1') && (await p.tidText('pnl-msg')).includes('לא נקלטו 1'), await p.tidText('pnl-msg'))
  const g = await p.guard()
  check(`${width}: 2 calls, action load_payslips, no write`, g.fn.length === 2 && g.fn.every((b) => b.includes('load_payslips')) && g.blocked.length === 0, JSON.stringify(g))
  await p.ev(`localStorage.setItem('r80_fn','none')`); await p.ev(`window.__r62.fn=[]`)
  await p.wait(`document.querySelector('[data-testid=pnl-load-payslips]').disabled===false`, 15000)
  await p.clickTid('pnl-load-payslips')
  check(`${width}: nothing new → "אין תלושים חדשים מעידית"`, await p.wait(`(document.querySelector('[data-testid=pnl-msg]')?.innerText||'').includes('אין תלושים חדשים')`, 5000))
  await p.ev(`localStorage.setItem('r80_fn','error')`)
  await p.wait(`document.querySelector('[data-testid=pnl-load-payslips]').disabled===false`, 15000)
  await p.clickTid('pnl-load-payslips')
  check(`${width}: error → Hebrew message`, await p.wait(`(document.querySelector('[data-testid=pnl-msg]')?.innerText||'').includes('החיבור לאאוטלוק פג')`, 5000))
  await p.ev(`localStorage.setItem('r80_fn','net')`)
  await p.wait(`document.querySelector('[data-testid=pnl-load-payslips]').disabled===false`, 15000)
  await p.clickTid('pnl-load-payslips')
  check(`${width}: network failure → Hebrew message, no crash`, await p.wait(`(document.querySelector('[data-testid=pnl-msg]')?.innerText||'').includes('לא ניתן לטעון תלושים')`, 5000))
  await p.ev(`localStorage.removeItem('r80_fn')`)
  // cash view: payroll stays as before (no payslip line there)
  await p.nav('/cashflow?tab=pnl&pv=cash', 5000)
  check(`${width}: תזרימי view has no payslip note`, await p.wait(`!!document.querySelector('[data-testid=pnl-table]')`, 25000) && !(await p.ev(`!!document.querySelector('[data-testid=pnl-payroll-note]')`)))
  // הוצאות קבועות: "תלוש אחרון" next to the salary row only
  await p.nav('/cashflow?tab=expenses', 6000); await p.closePopups()
  check(`${width}: expenses tab rendered`, await p.wait(`document.querySelectorAll('[data-testid=ex-row]').length>0`, 25000))
  const lp = await p.ev(`document.querySelector('[data-testid=ex-row][data-name="משכורת נועה"] [data-testid=ex-last-payslip]')?.innerText ?? null`)
  const exp = `${(last.net / 100).toLocaleString('he-IL')}`
  check(`${width}: "תלוש אחרון: ₪X נטו (MM/YYYY)" on משכורת נועה`, !!lp && lp.includes('תלוש אחרון') && lp.includes('נטו') && lp.includes(`(${last.workMonth.slice(5, 7)}/${last.workMonth.slice(0, 4)})`) && lp.replace(/[^0-9]/g, '').includes(exp.replace(/[^0-9]/g, '')), lp)
  check(`${width}: only salary rows carry it (פנסיה / Oren do not)`, Number(await p.count('[data-testid=ex-last-payslip]')) === 1)
  check(`${width}: expenses: no horizontal page scroll`, await p.hscroll())
  await p.shot(`r80-expenses-${width}`)
  // forecast tab still renders
  await p.nav('/cashflow', 6000); await p.closePopups()
  check(`${width}: forecast tab renders`, await p.wait(`!!document.querySelector('[data-testid=cashflow-table-wrap]') || !!document.querySelector('[data-testid=cf-plan]') || document.body.innerText.includes('איפה אני עומד')`, 30000))
  check(`${width}: no write left the browser`, (await p.guard()).blocked.length === 0)
  p.close()
}
// states: payroll query fails → the P&L still renders, payroll estimated + warning
{
  const p = await launch('admin', 1440)
  await p.ev(`localStorage.setItem('r80_fail','1')`)
  await p.nav('/cashflow?tab=pnl', 6000); await p.closePopups()
  check('payroll failure: P&L still renders', await p.wait(`!!document.querySelector('[data-testid=pnl-table]')`, 40000))
  check('payroll failure: Hebrew warning, payroll falls back to "משוער"', await p.wait(`!!document.querySelector('[data-testid=pnl-payroll-error]')`, 20000) && Number(await p.count('[data-testid=pnl-estimated]')) >= 1)
  await p.nav('/cashflow?tab=expenses', 6000)
  check('payroll failure: expenses tab renders without the payslip line', await p.wait(`document.querySelectorAll('[data-testid=ex-row]').length>0`, 30000) && Number(await p.count('[data-testid=ex-last-payslip]')) === 0)
  await p.shot('r80-payroll-error')
  await p.ev(`localStorage.removeItem('r80_fail')`)
  p.close()
}
// roles: recruiter / מנהלה never reach the page
for (const role of ['recruiter', 'administration']) {
  const p = await launch(role, 1440)
  await p.nav('/cashflow?tab=pnl', 5000)
  check(`${role}: no access to /cashflow`, !(await p.ev(`!!document.querySelector('[data-testid=pnl-tab]')`)) && !(await p.ev(`location.pathname.startsWith('/cashflow')`)))
  p.close()
}
summary()
