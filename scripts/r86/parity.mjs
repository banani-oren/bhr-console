// node scripts/r86/parity.mjs before|after|diff — read-only picture of /cashflow (all four tabs) on the live app as the TEST admin: every
// data-testid, tab, button, column header, plus the recon and P&L figures. diff: nothing that existed before may be gone; the numbers must be equal.
import { readFileSync, writeFileSync } from 'node:fs'
import { launch } from './cdp.mjs'
const mode = process.argv[2], F = (m) => `scripts/r86/out/parity-${m}.json`
if (mode !== 'diff') {
  const INV = `JSON.stringify({ tids: [...new Set([...document.querySelectorAll('[data-testid]')].map(e=>e.dataset.testid))].sort(), ths: [...new Set([...document.querySelectorAll('main th, table th')].map(e=>e.innerText.trim()))].sort(), buttons: [...new Set([...document.querySelectorAll('button')].map(b=>b.innerText.trim().replace(/[\\d,.₪%\\-]+/g,'#')))].sort(), tabs: [...document.querySelectorAll('[role=tab]')].map(e=>e.innerText.trim()), options: [...document.querySelectorAll('[data-testid=recon-note-filter] option')].map(o=>o.text) })`
  const TABS = { forecast: '/cashflow', expenses: '/cashflow?tab=expenses', recon11: '/cashflow?tab=recon&rm=2026-11', recon12: '/cashflow?tab=recon&rm=2026-12', pnl: '/cashflow?tab=pnl' }
  const out = Object.fromEntries(await Promise.all([['forecast', 'expenses'], ['recon11', 'recon12'], ['pnl']].map(async (group) => {
    const p = await launch('admin', 1440, { height: 1000 }), res = []
    for (const t of group) {
      await p.nav('https://app.banani-hr.com' + TABS[t], 5000)
      await p.closePopups()
      await p.wait(t.startsWith('recon') ? `!!document.querySelector('[data-testid=recon-numbers]')` : t === 'pnl' ? `document.querySelectorAll('table td').length>10` : `!document.querySelector('[data-testid=cf-loading]')`, 25000)
      if (t === 'forecast') await p.clickTid('cf-advanced-toggle')
      if (t.startsWith('recon')) { await p.clickTid('recon-view-all'); await p.sleep(1200); await p.ev(`[...document.querySelectorAll('[data-testid^=recon-toggle-]')].filter(b=>b.getAttribute('aria-expanded')==='false').forEach(b=>b.click());1`) }
      await p.sleep(1500)
      const inv = JSON.parse(await p.ev(INV))
      const nums = t.startsWith('recon') ? await p.ev(`[...document.querySelectorAll('[data-testid=recon-numbers],[data-testid^=recon-toggle-],[data-testid=recon-focus-line]')].map(e=>e.innerText.replace(/· חיפוש.*/,'').trim()).join('\\n')`)
        : t === 'pnl' ? await p.ev(`[...document.querySelectorAll('table')].map(e=>e.innerText).join('\\n')`) : null
      res.push([t, { ...inv, nums }])
    }
    p.close(); return res
  })).then((r) => r.flat()))
  writeFileSync(F(mode), JSON.stringify(out, null, 1))
  for (const [t, v] of Object.entries(out)) console.log(t, 'testids', v.tids.length, 'columns', v.ths.length, 'buttons', v.buttons.length, 'numbers', v.nums?.length ?? '-')
} else {
  const b = JSON.parse(readFileSync(F('before'), 'utf8')), a = JSON.parse(readFileSync(F('after'), 'utf8'))
  let bad = 0
  for (const t of Object.keys(b)) {
    for (const k of ['tids', 'ths', 'buttons', 'tabs', 'options']) {
      const gone = b[t][k].filter((x) => !a[t][k].includes(x)), added = a[t][k].filter((x) => !b[t][k].includes(x))
      if (gone.length) bad++
      console.log(gone.length ? 'FAIL' : 'PASS', t, k, `before ${b[t][k].length}`, gone.length ? 'GONE ' + JSON.stringify(gone) : '', added.length ? 'added ' + JSON.stringify(added) : '')
    }
    if (b[t].nums != null) { const same = b[t].nums === a[t].nums; if (!same) bad++; console.log(same ? 'PASS' : 'FAIL', t, 'figures identical', same ? `(${b[t].nums.length} chars)` : `\n--before\n${b[t].nums}\n--after\n${a[t].nums}`) }
  }
  console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); if (bad) process.exitCode = 1
}
