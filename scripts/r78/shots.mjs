// screenshots of the P&L tab (R70_BASE=http://localhost:4178 for a local preview) + width checks
import { launch, sleep } from './cdp.mjs'
for (const width of [1440, 1024]) {
  const p = await launch('admin', width)
  await p.nav('/cashflow?tab=pnl', 6000); await p.closePopups()
  await p.wait(`!!document.querySelector('[data-testid=pnl-table]')`, 30000); await sleep(800)
  const m = JSON.parse(await p.ev(`JSON.stringify((()=>{const w=document.querySelector('[data-testid=pnl-table-wrap]');const t=document.querySelector('[data-testid=pnl-table]');return {wrap:w.clientWidth, table:t.scrollWidth, page:document.documentElement.scrollWidth<=document.documentElement.clientWidth}})())`))
  console.log(width, JSON.stringify(m))
  await p.shot(`r78-pnl-${width}-v2`)
  p.close()
}
