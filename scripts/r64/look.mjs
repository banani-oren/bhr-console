// quick look (local preview or live): dashboard top + /cashflow at a width
import { launch } from './cdp.mjs'
const w = Number(process.argv[2] ?? 1440), tag = process.argv[3] ?? 'look'
const p = await launch('admin', w, { height: 1100 })
await p.closePopups()
await p.nav('/', 7000); await p.closePopups()
await p.wait(`!!document.querySelector('[data-testid=month-target]')`, 25000)
await p.shot(`${tag}-dashboard-${w}`)
await p.nav('/cashflow', 7000); await p.closePopups()
await p.wait(`!!document.querySelector('[data-testid=cf-block-months]')`, 25000)
await p.shot(`${tag}-cashflow-${w}`)
await p.ev(`document.querySelector('[data-testid=cf-block-months]').scrollIntoView()`); await p.sleep(500)
await p.shot(`${tag}-cashflow-months-${w}`)
console.log('hscroll ok', await p.hscroll(), JSON.stringify(await p.guard()))
p.close()
