// Repair 69.0 — screenshot of the admin dashboard at 1440 (before/after the four-card row). usage: node scripts/r69/shot-dash.mjs <label>
import { launch } from './cdp.mjs'
const label = process.argv[2] ?? 'now'
const p = await launch('admin', 1440, { height: 1400 })
await p.nav('/dashboard', 7000); await p.closePopups()
const has = await p.ev(`[...document.querySelectorAll('[data-slot=card-title], h3, p')].map(e=>e.innerText.trim()).filter(t=>['טרם חויב','ממתין לתשלום','תקבולים החודש','תקבולים YTD'].includes(t))`)
console.log('four-card titles found:', JSON.stringify(has))
console.log('bundle:', await p.ev(`[...document.scripts].map(s=>s.src).find(s=>s.includes('/assets/index-'))`))
await p.shot(`dash-1440-${label}`)
p.close()
