-- Repair 73 (Oren 12/12/2026): forward to Paperless — know what happened to each forward, and do not forward what Paperless
-- cannot read. Additive columns only; RLS of both tables unchanged (admin SELECT, writes only by the invoice-mail-search
-- edge function with the service role).

-- ── A: the found message's attachments, classified (references only — never the bytes) ──
alter table public.invoice_candidates
  add column if not exists attachments jsonb not null default '[]'::jsonb,          -- [{ name, contentType, size, isInline, kind }]
  add column if not exists doc_kind text check (doc_kind is null or doc_kind in ('document', 'no_document')),
  add column if not exists supplier_link text,                                      -- "פתח באתר הספק" (an invoice / receipt link in the body)
  add column if not exists prior_forward_at timestamptz,                            -- Oren already sent it to the Paperless inbox himself
  add column if not exists prior_forward_subject text;

-- ── B: Paperless's answer to each forward (notifications@paperless.tax, read-only on the mailbox) ──
alter table public.invoice_forwards
  add column if not exists attachment_names text[] not null default '{}',
  add column if not exists result text check (result is null or result in ('pending', 'ingested', 'no_document', 'duplicate', 'unknown')),
  add column if not exists result_at timestamptz,
  add column if not exists notification_id text,
  add column if not exists notification_subject text,
  add column if not exists result_detail jsonb;                                      -- { count, files: [{ name, reason }] }
update public.invoice_forwards set result = 'pending' where result is null and graph_status = 'sent';
create index if not exists invoice_forwards_result_idx on public.invoice_forwards (result) where result = 'pending';

-- the forwards made before this phase carry no file names: take them from the found message (the notification lists them)
update public.invoice_forwards f set attachment_names = c.attachment_names
  from public.invoice_candidates c
 where c.movement_id = f.movement_id and c.message_id = f.message_id and f.attachment_names = '{}' and coalesce(array_length(c.attachment_names, 1), 0) > 0;
