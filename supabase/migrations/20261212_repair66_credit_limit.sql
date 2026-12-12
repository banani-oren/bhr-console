-- Repair 66 (Oren 2026-12-12): the credit line (מסגרת) of the business account (Mizrahi, ending …769).
-- Stored in agorot like every cashflow_* amount (the prompt said `credit_limit numeric`; agorot bigint keeps the
-- integer-money rule of the cash-flow tables). NULL = not set → /cashflow Block 1 shows no "מסגרת" line.
-- RLS: unchanged (admin ALL on cashflow_settings); the existing audit trigger logs every change ("הגדרות תזרים").
alter table public.cashflow_settings
  add column if not exists credit_limit_agorot bigint null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cashflow_settings_credit_limit_check') then
    alter table public.cashflow_settings
      add constraint cashflow_settings_credit_limit_check check (credit_limit_agorot is null or credit_limit_agorot >= 0);
  end if;
end $$;
comment on column public.cashflow_settings.credit_limit_agorot is
  'Repair 66: credit line of the business account (Mizrahi …769), agorot. The private account (…390) is never part of the business cash position.';
