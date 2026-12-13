import { svc } from './lib.mjs'
const { data } = await svc.from('service_types').select('id,name,fields')
for (const s of data) console.log(s.name, JSON.stringify(s.fields.map((f) => f.key + (f.derived ? '=' + f.derived : ''))))
const { data: tx } = await svc.from('transactions').select('id,custom_fields')
const keys = {}
for (const t of tx) for (const k of Object.keys(t.custom_fields ?? {})) keys[k] = (keys[k] ?? 0) + 1
console.log(keys)
