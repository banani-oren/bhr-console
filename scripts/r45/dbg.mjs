import { launch } from './cdp.mjs'
const b = await launch('administration', 1440)
await b.nav('https://app.banani-hr.com/billing-reports'); await b.closePopups(); await b.search('TEST-R45')
console.log(await b.ev(`JSON.stringify([...document.querySelectorAll('[data-testid^=paperless-]')].map(x=>({t:x.dataset.testid,h:x.outerHTML.slice(0,200),row:x.closest('tr')?.innerText.replace(/\s+/g,' ').slice(0,80)})))`))
b.close()
