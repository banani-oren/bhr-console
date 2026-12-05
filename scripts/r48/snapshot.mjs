// node snapshot.mjs before|after  — backs up the two fallen deals + their events; checksums EVERYTHING else.
import { writeFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const IDS = ['b340d509-f67c-407b-870b-939aa2fb0f46', '1b8d6931-3972-440b-bb2f-9eb885ff3018']
const list = IDS.map((i) => `'${i}'`).join(',')
const phase = process.argv[2]
const deals = await sql(`select * from transactions where id in (${list})`)
const events = await sql(`select * from billing_events where transaction_id in (${list})`)
const other = await sql(`select
  (select md5(coalesce(string_agg(to_jsonb(t)::text, '|' order by t.id), '')) from transactions t where t.id not in (${list})) deals_md5,
  (select count(*) from transactions where id not in (${list})) deals_n,
  (select md5(coalesce(string_agg(to_jsonb(b)::text, '|' order by b.id), '')) from billing_events b where b.transaction_id not in (${list})) events_md5,
  (select count(*) from billing_events where transaction_id not in (${list})) events_n`)
if (phase === 'before') writeFileSync(`backups/R48-fallen-deals-before.json`, JSON.stringify({ at: new Date().toISOString(), deals: deals.body, events: events.body }, null, 2), 'utf8')
console.log(phase, JSON.stringify(other.body[0]))
console.log(JSON.stringify(deals.body.map((d) => ({ c: d.client_name, net: d.net_invoice_amount, orig: d.placement_original_net, st: d.placement_status, d: d.placement_status_date, mir: d.custom_fields?.net_invoice_amount }))))
console.log('events', events.body.length, JSON.stringify(events.body.map((e) => ({ amt: e.amount, st: e.status, inv: e.invoice_number, rec: e.receipt_number, bd: e.billing_date }))))
