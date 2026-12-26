-- Repair 87 (Oren 26/12/2026): the supplier's address is really searched. Additive; RLS unchanged (admin only).
alter table public.supplier_contacts add column if not exists automatic boolean not null default false;          -- a system / mailing sender (last resort, labelled)
alter table public.supplier_contacts add column if not exists candidates jsonb null check (candidates is null or jsonb_typeof(candidates) = 'array'); -- up to 3, best first
alter table public.supplier_contacts add column if not exists checked jsonb null check (checked is null or jsonb_typeof(checked) = 'object');          -- what was really searched; null = found by the old rules → searched again
alter table public.supplier_contacts add column if not exists personal_area_url text null check (personal_area_url is null or (length(personal_area_url) <= 500 and personal_area_url ~* '^https://'));
alter table public.supplier_contacts add column if not exists contact_page_url text null check (contact_page_url is null or (length(contact_page_url) <= 500 and contact_page_url ~* '^https://'));
notify pgrst, 'reload schema';
