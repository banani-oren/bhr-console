// node scripts/r82/live.mjs — the live build stamp + a Repair 82 string in the bundle (headless Chrome passes the Vercel checkpoint)
import { launch } from './cdp.mjs'
const p = await launch('admin', 1440)
await p.nav('https://app.banani-hr.com/cashflow?tab=recon', 5000)
console.log(await p.ev(`document.documentElement.dataset.build`))
console.log('bundle has Repair 82:', await p.ev(`(async()=>{const urls=[...document.scripts].map(s=>s.src).filter(s=>/assets\\/.*\\.js/.test(s));for(const u of urls){const t=await (await fetch(u)).text();if(t.includes('כללים שאישרת'))return true}const l=[...performance.getEntriesByType('resource')].map(e=>e.name).filter(n=>/assets\\/.*\\.js/.test(n));for(const u of l){const t=await (await fetch(u)).text();if(t.includes('כללים שאישרת'))return u.split('/').pop()}return false})()`))
p.close()
