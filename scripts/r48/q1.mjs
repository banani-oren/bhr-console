import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(`select t.id,t.client_name,t.position_name,t.service_type,t.net_invoice_amount,t.placement_status,t.placement_status_date,t.placement_original_net,t.custom_fields->>'net_invoice_amount' mir, t.approved_at is not null appr,
 (select coalesce(sum(amount),0) from billing_events b where b.transaction_id=t.id and b.status<>'cancelled') live,
 (select count(*) from billing_events b where b.transaction_id=t.id) n_all
 from transactions t where t.placement_status='not_completed' order by t.client_name`)
console.log(JSON.stringify(r.body,null,1))
