// node scripts/r79/shots.mjs <label> — screenshots of /m/hours (list, an expanded card, the add sheet filled like Oren's) at 375/390/430.
import { launch } from './cdp.mjs'
const label = process.argv[2] ?? 'before'
for (const [w, h] of [[375, 812], [390, 844], [430, 932]]) {
  const p = await launch('recruiter', w, { height: h, mobile: true })
  await p.nav((process.env.R79_BASE ?? 'https://app.banani-hr.com') + '/m/hours', 5000)
  await p.shot(`${label}-${w}-list`)
  console.log(w, 'hscroll ok', await p.hscroll())
  await p.ev(`document.querySelector('[aria-label="דווח שעות"]').click()`); await p.sleep(1200)
  await p.setInput('input[type=time] >> nth=0', '15:00')
  await p.ev(`(()=>{const t=[...document.querySelectorAll('[data-slot=sheet-content] input[type=time]')];const set=(el,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}))};set(t[0],'15:00');set(t[1],'17:30');return 1})()`)
  await p.sleep(400)
  await p.shot(`${label}-${w}-sheet`)
  console.log(w, JSON.stringify(await p.ev(`JSON.stringify([...document.querySelectorAll('[data-slot=sheet-content] input')].map(i=>{const r=i.getBoundingClientRect();return [i.type,Math.round(r.left),Math.round(r.right),Math.round(r.width),i.scrollWidth,i.clientWidth]}))`)))
  p.close()
}
