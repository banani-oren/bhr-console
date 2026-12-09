// node scripts/r57/shots.mjs <before|after> — screenshots of דוחות חיוב at 1920 / 1440 / 1024 on the LIVE app as the
// throwaway [TEST-R57] admin, filtered to the TEST client (+ one unfiltered real-data view, read-only), with the header
// list (DOM text), column widths, row heights and scroll facts written to out/<tag>-metrics.json. Guarded page (cdp.mjs).
import { writeFileSync } from 'node:fs'
import { launch, sleep } from './cdp.mjs'
import { state } from './lib.mjs'
const tag = process.argv[2] ?? 'before'
const widths = (process.argv[3] ?? '1920,1440,1024').split(',').map(Number)
const s = state()
const out = {}
const METRICS = `(()=>{const t=document.querySelector('table');if(!t)return null;const w=t.parentElement;
 const heads=[...t.querySelectorAll('thead th')].map(h=>h.innerText.replace(/[↕↓↑]/g,'').replace(/\\s+/g,' ').trim());
 const colW=[...t.querySelectorAll('thead th')].map(h=>Math.round(h.getBoundingClientRect().width));
 const rows=[...t.querySelectorAll('tbody tr')].map(r=>({h:Math.round(r.getBoundingClientRect().height),t:r.innerText.split('\\n')[0].slice(0,30)}));
 const card=w.closest('[data-slot=card]')||w.parentElement; const cr=card.getBoundingClientRect(); const tr=t.getBoundingClientRect();
 return JSON.stringify({heads,colW,rows,pageNoHScroll:document.documentElement.scrollWidth<=document.documentElement.clientWidth,
  tableFits:t.scrollWidth<=w.clientWidth+1,tableScrollW:t.scrollWidth,wrapW:w.clientWidth,
  leftGap:Math.round(tr.left-cr.left),rightGap:Math.round(cr.right-tr.right)})})()`
for (const width of widths) {
  const p = await launch('admin', width)
  for (const [name, url] of [['test', `/billing-reports?client=${s.fakeClientId}`], ['real', '/billing-reports']]) {
    await p.nav((process.env.R57_BASE ?? 'https://app.banani-hr.com') + url, 5000)
    await p.closePopups(); await p.wait(`document.querySelectorAll('tbody tr').length>0`, 12000); await sleep(1200)
    await p.ev('window.scrollTo(0,0)')
    // full-page screenshot: grow the viewport to the document height
    const h = await p.ev('Math.max(document.querySelector("main")?.scrollHeight||0, document.documentElement.scrollHeight)')
    await p.send('Emulation.setDeviceMetricsOverride', { width, height: Math.min(Math.max(h, 1000), 4000), deviceScaleFactor: 1, mobile: false })
    await sleep(600)
    await p.shot(`r57-${tag}-${name}-${width}`)
    out[`${name}-${width}`] = JSON.parse(await p.ev(METRICS))
    await p.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false })
    console.log(width, name, JSON.stringify({ ...out[`${name}-${width}`], rows: out[`${name}-${width}`].rows.length }))
  }
  console.log('guarded calls', JSON.stringify(await p.reqs()))
  p.close()
}
writeFileSync(`scripts/r57/out/${tag}-metrics.json`, JSON.stringify(out, null, 1))
