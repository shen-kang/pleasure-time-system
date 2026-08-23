-- Non-destructive rollback: keeps all recorded random results and restores
-- each user's previous fixed conversion value for future activity and goals.

update public.user_settings
   set reward_rate_min = greatest(0.1, least(60, round(entertainment_minutes_per_point, 1))),
       reward_rate_max = greatest(0.1, least(60, round(entertainment_minutes_per_point, 1))),
       updated_at = now();
