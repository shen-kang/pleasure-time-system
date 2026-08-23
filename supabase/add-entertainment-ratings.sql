-- Adds entertainment ratings while preserving the existing balance ledger.
-- entertainment_spends.minutes remains the final amount deducted from balance.
-- Run once in the Supabase SQL Editor before deploying the matching UI.

begin;

alter table public.user_settings
  add column if not exists entertainment_adjustment_percent numeric(5, 1) not null default 30;

alter table public.user_settings
  drop constraint if exists user_settings_entertainment_adjustment_percent_check;
alter table public.user_settings
  add constraint user_settings_entertainment_adjustment_percent_check
  check (entertainment_adjustment_percent >= 0 and entertainment_adjustment_percent <= 100);

alter table public.entertainment_spends
  alter column minutes type numeric(12, 4) using minutes::numeric,
  add column if not exists actual_minutes numeric(12, 4),
  add column if not exists enjoyment_score numeric(3, 1),
  add column if not exists adjustment_percent numeric(6, 2);

update public.entertainment_spends
   set actual_minutes = case
     when duration_seconds is not null then round(duration_seconds::numeric / 60, 4)
     else minutes
   end
 where actual_minutes is null;

alter table public.entertainment_spends
  drop constraint if exists entertainment_spends_minutes_check;
alter table public.entertainment_spends
  add constraint entertainment_spends_minutes_check
  check (minutes >= 0 and minutes <= 2880);

alter table public.entertainment_spends
  drop constraint if exists entertainment_spends_actual_minutes_check;
alter table public.entertainment_spends
  add constraint entertainment_spends_actual_minutes_check
  check (actual_minutes is null or (actual_minutes > 0 and actual_minutes <= 1440));

alter table public.entertainment_spends
  drop constraint if exists entertainment_spends_enjoyment_score_check;
alter table public.entertainment_spends
  add constraint entertainment_spends_enjoyment_score_check
  check (
    enjoyment_score is null or (
      enjoyment_score >= 0 and enjoyment_score <= 10 and mod(enjoyment_score * 2, 1) = 0
    )
  );

alter table public.entertainment_spends
  drop constraint if exists entertainment_spends_adjustment_percent_check;
alter table public.entertainment_spends
  add constraint entertainment_spends_adjustment_percent_check
  check (adjustment_percent is null or (adjustment_percent >= -100 and adjustment_percent <= 100));

commit;

notify pgrst, 'reload schema';
