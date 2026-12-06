-- Repair 50 — payment reminders to late clients (Part B4).
-- billing_event_emails gains `kind` ('invoice' = the Repair 46 "שלח ללקוח" e-mail, 'reminder' = a payment reminder) and
-- `reminder_level` (1 soft / 2 direct; only for reminders). Existing rows stay 'invoice'.
-- The Repair 46 60-day upsell rule counts ONLY kind='invoice' rows: a reminder can never carry an upsell (CHECK below) and the
-- browser query filters on kind='invoice' as well (src/lib/emailLog.ts).
-- RLS unchanged: admin SELECT, inserts only by the service role.
alter table public.billing_event_emails
  add column if not exists kind text not null default 'invoice',
  add column if not exists reminder_level smallint null;

alter table public.billing_event_emails drop constraint if exists billing_event_emails_kind_check;
alter table public.billing_event_emails add constraint billing_event_emails_kind_check check (kind in ('invoice', 'reminder'));

alter table public.billing_event_emails drop constraint if exists billing_event_emails_reminder_level_check;
alter table public.billing_event_emails add constraint billing_event_emails_reminder_level_check
  check ((kind = 'reminder' and coalesce(reminder_level, 0) in (1, 2)) or (kind = 'invoice' and reminder_level is null));

alter table public.billing_event_emails drop constraint if exists billing_event_emails_reminder_no_upsell_check;
alter table public.billing_event_emails add constraint billing_event_emails_reminder_no_upsell_check
  check (kind = 'invoice' or upsell_key is null);

create index if not exists billing_event_emails_kind_idx on public.billing_event_emails (client_id, kind, sent_at desc);
