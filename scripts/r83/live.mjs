// node scripts/r83/live.mjs — the live build stamp + Repair 83 strings in the served bundle (headless Chrome passes the Vercel checkpoint)
import { launch } from './cdp.mjs'
const p = await launch('admin', 1440)
await p.nav('/billing-reports', 5000)
console.log('build', await p.ev(`document.documentElement.dataset.build`))
console.log('bundle has Repair 83:', await p.ev(`(async()=>{const l=[...new Set([...document.scripts].map(s=>s.src).concat(performance.getEntriesByType('resource').map(e=>e.name)))].filter(n=>/assets\\/.*\\.js/.test(n));const hit={a:false,b:false};for(const u of l){const t=await (await fetch(u)).text();if(t.includes('בתוך תקופת האחריות'))hit.a=true;if(t.includes('leading-[11px]'))hit.b=true}return JSON.stringify(hit)})()`))
p.close()
