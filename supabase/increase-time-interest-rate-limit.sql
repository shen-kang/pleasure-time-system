begin;

alter table public.user_settings
  drop constraint if exists user_settings_time_interest_annual_rate_check;
alter table public.user_settings
  add constraint user_settings_time_interest_annual_rate_check
  check (time_interest_annual_rate >= 0 and time_interest_annual_rate <= 10000);

alter table public.time_interest_rate_history
  drop constraint if exists time_interest_rate_history_annual_rate_percent_check;
alter table public.time_interest_rate_history
  add constraint time_interest_rate_history_annual_rate_percent_check
  check (annual_rate_percent >= 0 and annual_rate_percent <= 10000);

commit;

notify pgrst, 'reload schema';
