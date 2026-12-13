// Read-only: the contguard deals + their events + the client agreement.
import { svc } from './lib.mjs'
const { data: cl } = await svc.from('clients').select('*').ilike('name', '%contguard%')
for (const c of cl ?? []) {
  console.log('CLIENT', JSON.stringify({ id: c.id, name: c.name, paperless_client_id: c.paperless_client_id, payment_split_json: c.payment_split_json, advance: Object.fromEntries(Object.entries(c).filter(([k]) => /advance|commission|warranty|terms/.test(k))) }))
  const { data: tx } = await svc.from('transactions').select('*').eq('client_id', c.id)
  for (const t of tx ?? []) {
    console.log('\nDEAL', JSON.stringify(t))
    const { data: ev } = await svc.from('billing_events').select('*').eq('transaction_id', t.id).order('event_index')
    for (const e of ev ?? []) console.log('  EV', JSON.stringify(e))
  }
}
