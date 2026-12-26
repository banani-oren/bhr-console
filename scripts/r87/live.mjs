// Repair 87: the live build stamp, then the REAL dialog flow for תמי 4 as the page runs it (the deployed function through the page's fetch;
// mailbox read-only, no draft). The saved row is what Oren gets on his next opening.
import { launch } from './cdp.mjs'
const p = await launch('admin', 1440, { real: ['invoice-mail-search'] })
console.log('build', await p.ev(`document.documentElement.dataset.build ?? null`))
await p.nav('https://app.banani-hr.com/cashflow?tab=recon&rm=2026-11', 6000)
await p.wait(`document.querySelectorAll('[data-testid=recon-row]').length>0`, 25000); await p.closePopups()
await p.ev(`[...document.querySelectorAll('[data-testid^=recon-toggle-]')].filter(b=>b.getAttribute('aria-expanded')==='false').forEach(b=>b.click());1`); await p.sleep(800)
const row = `[...document.querySelectorAll('[data-testid=recon-row]')].find(r=>r.innerText.includes('תמי 4')&&r.querySelector('[data-testid=recon-request]'))`
console.log('row', await p.ev(`!!${row}`)); await p.ev(`${row}.querySelector('[data-testid=recon-request]').click();1`)
const t = Date.now(); await p.wait(`!!document.querySelector('[data-testid=request-to]')`, 40000)
console.log('seconds', ((Date.now() - t) / 1000).toFixed(1), '\n' + await p.text('[data-testid=recon-request-dialog]'), '\nbox:', await p.ev(`document.querySelector('[data-testid=request-to]')?.value`))
console.log('calls', JSON.stringify((await p.reqs('invoice-mail-search')).filter((r) => r.body).map((r) => r.body)))
await p.shot('live-tami'); p.close(); process.exit()
