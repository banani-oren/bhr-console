-- Repair 69.0 (Oren 12/12/2026, "רק שכירות יורדת מהחשבון ישירות"): the computed מע"מ + מקדמות מס הכנסה are paid by card.
-- tax_card_ref = the card they are paid with ('max|cal|amex:NNNN', last 4 digits only — same shape as cashflow_expenses.card_ref).
alter table public.cashflow_settings add column if not exists tax_card_ref text;
alter table public.cashflow_settings drop constraint if exists cashflow_settings_tax_card_ref_chk;
alter table public.cashflow_settings add constraint cashflow_settings_tax_card_ref_chk
  check (tax_card_ref is null or tax_card_ref ~ '^(max|cal|amex):[0-9]{4}$');
