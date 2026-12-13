-- Adds per-user random reward ranges without invalidating the previous app version.
-- Run once in the Supabase SQL Editor immediately before deploying the matching UI.

alter table public.activity_records
  add column if not exists entertainment_minutes_per_point numeric(10, 4);

alter table public.activity_records
  alter column entertainment_minutes_per_point type numeric(10, 4)
  using entertainment_minutes_per_point::numeric;

update public.activity_records
   set entertainment_minutes_per_point = case
     when points > 0 then round(earned_minutes / points, 2)
     else 4
   end
 where entertainment_minutes_per_point is null;

alter table public.activity_records
  alter column entertainment_minutes_per_point set default 4,
  alter column entertainment_minutes_per_point set not null;

alter table public.activity_records
  drop constraint if exists activity_records_reward_rate_check;
alter table public.activity_records
  add constraint activity_records_reward_rate_check
  check (entertainment_minutes_per_point > 0 and entertainment_minutes_per_point <= 60);

alter table public.user_settings
  add column if not exists reward_rate_min numeric(8, 1) not null default 2,
  add column if not exists reward_rate_max numeric(8, 1) not null default 6;

alter table public.user_settings
  drop constraint if exists user_settings_reward_rate_min_check;
alter table public.user_settings
  add constraint user_settings_reward_rate_min_check
  check (reward_rate_min >= 0.1 and reward_rate_min <= 60);

alter table public.user_settings
  drop constraint if exists user_settings_reward_rate_max_check;
alter table public.user_settings
  add constraint user_settings_reward_rate_max_check
  check (reward_rate_max >= 0.1 and reward_rate_max <= 60);

alter table public.user_settings
  drop constraint if exists user_settings_reward_rate_range_check;
alter table public.user_settings
  add constraint user_settings_reward_rate_range_check
  check (reward_rate_min <= reward_rate_max);

create or replace function public.claim_goal_rewards()
returns setof public.goal_rewards
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_today date := (v_now at time zone 'Asia/Shanghai')::date;
  v_reward_rate_min numeric(8, 1);
  v_reward_rate_max numeric(8, 1);
  v_reward_rate numeric(10, 4);
  v_current_points numeric(12, 4);
  v_last_awarded_at timestamptz;
  v_window_started_at timestamptz;
  v_can_claim boolean;
  v_period_key text;
  v_goal record;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text, 0));

  select coalesce(settings.reward_rate_min, 2), coalesce(settings.reward_rate_max, 6)
    into v_reward_rate_min, v_reward_rate_max
    from public.user_settings as settings
   where settings.user_id = v_user_id;

  if not found then
    v_reward_rate_min := 2;
    v_reward_rate_max := 6;
  end if;

  for v_goal in
    select *
      from (values
        ('daily'::text, 1, 75::numeric, 0.25::numeric),
        ('rolling7'::text, 7, 511::numeric, 0.20::numeric),
        ('rolling30'::text, 30, 2130::numeric, 0.15::numeric),
        ('rolling365'::text, 365, 25185::numeric, 0.10::numeric)
      ) as goals(reward_type, window_days, target_points, bonus_rate)
  loop
    select max(rewards.awarded_at)
      into v_last_awarded_at
      from public.goal_rewards as rewards
     where rewards.user_id = v_user_id
       and rewards.reward_type = v_goal.reward_type;

    if v_goal.reward_type = 'daily' then
      select coalesce(sum(records.points), 0)
        into v_current_points
        from public.activity_records as records
       where records.user_id = v_user_id
         and (records.created_at at time zone 'Asia/Shanghai')::date = v_today
         and records.created_at <= v_now;

      v_can_claim := v_last_awarded_at is null
        or (v_last_awarded_at at time zone 'Asia/Shanghai')::date < v_today;
      v_period_key := v_today::text;
    else
      v_window_started_at :=
        (v_today - (v_goal.window_days - 1))::timestamp at time zone 'Asia/Shanghai';

      select coalesce(sum(records.points), 0)
        into v_current_points
        from public.activity_records as records
       where records.user_id = v_user_id
         and records.created_at >= v_window_started_at
         and records.created_at <= v_now
         and (v_last_awarded_at is null or records.created_at > v_last_awarded_at);

      v_can_claim := true;
      v_period_key := v_goal.reward_type || '-'
        || pg_catalog.to_char(v_now at time zone 'Asia/Shanghai', 'YYYYMMDDHH24MISSUS');
    end if;

    if v_current_points >= v_goal.target_points and v_can_claim then
      v_reward_rate := round(
        v_reward_rate_min
          + (v_reward_rate_max - v_reward_rate_min)
          * floor(pg_catalog.random() * 101)::integer / 100.0,
        4
      );

      return query
      insert into public.goal_rewards (
        user_id, reward_type, window_days, target_points, bonus_rate,
        bonus_points, entertainment_minutes_per_point, earned_minutes, period_key
      ) values (
        v_user_id,
        v_goal.reward_type,
        v_goal.window_days,
        v_goal.target_points,
        v_goal.bonus_rate,
        round(v_goal.target_points * v_goal.bonus_rate, 4),
        v_reward_rate,
        round(v_goal.target_points * v_goal.bonus_rate * v_reward_rate, 4),
        v_period_key
      )
      returning *;
    end if;
  end loop;
end;
$$;

revoke all on function public.claim_goal_rewards() from public, anon;
grant execute on function public.claim_goal_rewards() to authenticated;
