import { launch } from './cdp.mjs'
const b = await launch('admin', 1440)
await b.nav('https://app.banani-hr.com/billing-reports'); await b.closePopups(); await b.search('ISS אירוע 2')
console.log(await b.ev(`(()=>{const tr=[...document.querySelectorAll('tbody tr')].find(tr=>tr.innerText.includes('[TEST-R45] ISS אירוע 2'));return JSON.stringify({v:tr.querySelector('input.h-7')?.value,txt:tr.innerText.replace(/\s+/g,' ').slice(0,200),cb:tr.querySelector('[data-testid=sent-checkbox]')?.outerHTML.slice(0,300)})})()`))
b.close()
