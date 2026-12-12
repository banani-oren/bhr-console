// Repair 68 — the ONE mapping correction found in QA: "מס הכנסה" is paid on Cal 7002 since 10/2026 (19/10 ₪8,512, 19/11 ₪4,367);
// the first mapping picked MAX 8425 by 92-day sum (one 23/08 payment). Audited under a named actor.
import { sql } from './lib.mjs'
const r = await sql(`select set_config('bhr.audit_actor_name','Repair 68 · אמצעי תשלום — מס הכנסה בכאל 7002 (12/12/2026)', true);
update cashflow_expenses set card_ref = 'cal:7002' where name = 'מס הכנסה' and payment_method = 'card' and card_ref = 'max:8425' returning name, card_ref`)
console.log(JSON.stringify(r.body))
