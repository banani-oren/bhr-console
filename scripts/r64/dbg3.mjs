import { launch, sleep } from './cdp.mjs'
const p = await launch('admin', 1440, { height: 1100 })
await p.closePopups(); await p.nav('/cashflow', 8000); await p.closePopups()
await p.wait(`!!document.querySelector('[data-testid=cf-advanced-toggle]')`, 20000)
await p.clickTid('cf-advanced-toggle'); await sleep(1200)
await p.ev(`document.querySelector('[data-testid=cf-advanced]').scrollIntoView()`); await sleep(500)
await p.shot('after-cashflow-advanced-open-1440')
p.close()
