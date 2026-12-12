// Repair 65 Part B.3 — real data, read-only: "ללא מועד" before (HEAD d159f68 engine) and after, + the new "בתהליך גיוס".
import { C, BASE, loadReal, inputOf } from './engine.mjs'
const d = await loadReal()
const inp = inputOf(d)
const H = 12
const b = BASE.buildCashflow({ ...inp, horizon: H }), a = C.buildCashflow({ ...inp, horizon: H })
const sum = (ls) => ls.reduce((s, l) => s + l.amount, 0)
const f = (ag) => '₪' + (ag / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })
console.log('today', d.today)
console.log('ללא מועד BEFORE:', b.unplaced.length, 'lines', f(sum(b.unplaced)))
for (const l of b.unplaced) console.log('   ', l.label, '|', l.desc, '|', f(l.amount), '| net', f(l.net))
console.log('ללא מועד AFTER :', a.unplaced.length, 'lines', f(sum(a.unplaced)))
for (const l of a.unplaced) console.log('   ', l.label, '|', l.desc, '|', f(l.amount))
console.log('בתהליך גיוס   :', a.pipeline.length, 'deals', f(sum(a.pipeline)))
for (const l of a.pipeline) console.log('   ', l.label, '|', l.desc, '|', f(l.amount), '| net', f(l.net), '|', l.flag)
