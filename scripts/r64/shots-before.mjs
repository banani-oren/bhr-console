// Repair 64 — "before" screenshots on the live app (TEST admin, read-only; the fetch guard blocks every write).
import { launch } from './cdp.mjs'
const p = await launch('admin', 1440, { height: 1100 })
await p.closePopups()
await p.nav('/', 7000); await p.closePopups()
await p.wait(`!!document.querySelector('[data-testid=row-upcoming]')`, 20000)
await p.ev(`document.querySelector('[data-testid=status-picture]').scrollIntoView()`)
await p.shot(`${process.argv[2] ?? 'before'}-dashboard-1440`)
await p.nav('/cashflow', 7000); await p.closePopups()
await p.wait(`!!document.querySelector('[data-testid=cashflow-chart]')`, 20000)
await p.shot(`${process.argv[2] ?? 'before'}-cashflow-1440`)
console.log(JSON.stringify(await p.guard()))
p.close()
