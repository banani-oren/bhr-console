select t.id, t.custom_fields->>'position_number' pos, t.position_name, t.client_name, coalesce(nullif(trim(t.candidate_name),''), t.custom_fields->>'candidate_name') cand,
  t.work_start_date, t.warranty_end_date, c.warranty_days, c.payment_split_json::text split, t.placement_status, t.approved_at is not null appr, t.needs_approval,
  e.id eid, e.event_index, e.description, e.amount, e.billing_date, e.status, e.advance_applied, e.paperless_issue_status
from billing_events e join transactions t on t.id = e.transaction_id
left join clients c on c.id = t.client_id
left join service_types st on st.id = t.service_type_id
where t.kind='service' and (st.name like '%גיוס%' or t.service_type like '%גיוס%')
  and e.status not in ('cancelled','billed','paid') and e.invoice_number is null and e.receipt_number is null
order by t.client_name, t.id, e.event_index
