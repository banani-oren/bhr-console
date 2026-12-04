-- Repair 43 — Paperless Phase 1: link console clients to Paperless client cards.
-- Reads Paperless only. The cache table is written ONLY by the paperless-clients edge function (service role).

alter table public.clients
  add column if not exists paperless_client_id   text,
  add column if not exists paperless_client_name text,
  add column if not exists paperless_linked_at   timestamptz,
  add column if not exists paperless_link_source text;

alter table public.clients drop constraint if exists clients_paperless_link_source_check;
alter table public.clients
  add constraint clients_paperless_link_source_check
  check (paperless_link_source is null or paperless_link_source in ('auto_taxid','auto_latest_doc','manual'));

create table if not exists public.paperless_clients (
  sid        text primary key,
  name       text,
  tax_digits text,
  email      text,
  raw        jsonb,
  synced_at  timestamptz not null
);

alter table public.paperless_clients enable row level security;

drop policy if exists paperless_clients_select on public.paperless_clients;
create policy paperless_clients_select on public.paperless_clients
  for select to authenticated
  using (public.current_user_role() = any (array['admin','administration']));

-- No client-side writes: only the service role (edge function) writes.
revoke all on public.paperless_clients from anon, authenticated;
grant select on public.paperless_clients to authenticated;
