-- Adds the configurable points-per-hour assumption used only by the growth-space estimate.
-- Run once in the Supabase SQL Editor before deploying the matching UI.

begin;

alter table public.user_settings
  add column if not exists estimated_growth_points_per_hour numeric(6, 1) not null default 12;

alter table public.user_settings
  drop constraint if exists user_settings_estimated_growth_points_per_hour_check;
alter table public.user_settings
  add constraint user_settings_estimated_growth_points_per_hour_check
  check (estimated_growth_points_per_hour >= 0.1 and estimated_growth_points_per_hour <= 100);

commit;

notify pgrst, 'reload schema';
