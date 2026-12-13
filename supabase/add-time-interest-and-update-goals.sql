-- Merge all earned time into one balance and start configurable time interest.
-- Interest begins when this migration creates the first immutable rate record.
-- Historical goal rewards are intentionally left unchanged.

alter table public.user_settings
  add column if not exists time_interest_annual_rate numeric(6, 1) not null default 36.5;

alter table public.user_settings
  alter column time_interest_annual_rate set default 36.5;

alter table public.user_settings
  drop constraint if exists user_settings_time_interest_annual_rate_check;
alter table public.user_settings
  add constraint user_settings_time_interest_annual_rate_check
  check (time_interest_annual_rate >= 0 and time_interest_annual_rate <= 10000);

create table if not exists public.time_interest_rate_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  annual_rate_percent numeric(6, 1) not null
    check (annual_rate_percent >= 0 and annual_rate_percent <= 10000),
  effective_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists time_interest_rate_history_user_effective_idx
  on public.time_interest_rate_history (user_id, effective_at asc);

alter table public.time_interest_rate_history enable row level security;

revoke all on table public.time_interest_rate_history from anon;
grant select, insert on table public.time_interest_rate_history to authenticated;

drop policy if exists "Users can read own time interest rates" on public.time_interest_rate_history;
drop policy if exists "Users can insert own time interest rates" on public.time_interest_rate_history;

create policy "Users can read own time interest rates"
  on public.time_interest_rate_history for select using (auth.uid() = user_id);
create policy "Users can insert own time interest rates"
  on public.time_interest_rate_history for insert with check (auth.uid() = user_id);

create or replace function public.record_time_interest_rate_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.time_interest_rate_history (user_id, annual_rate_percent, effective_at)
    values (new.user_id, new.time_interest_annual_rate, pg_catalog.clock_timestamp());
  elsif old.time_interest_annual_rate is distinct from new.time_interest_annual_rate then
    insert into public.time_interest_rate_history (user_id, annual_rate_percent, effective_at)
    values (new.user_id, new.time_interest_annual_rate, pg_catalog.clock_timestamp());
  end if;
  return new;
end;
$$;

drop trigger if exists user_settings_record_time_interest_rate on public.user_settings;
create trigger user_settings_record_time_interest_rate
after insert or update on public.user_settings
for each row execute function public.record_time_interest_rate_change();

insert into public.time_interest_rate_history (user_id, annual_rate_percent, effective_at)
select settings.user_id, settings.time_interest_annual_rate, pg_catalog.clock_timestamp()
  from public.user_settings as settings
 where not exists (
   select 1
     from public.time_interest_rate_history as history
    where history.user_id = settings.user_id
 );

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

notify pgrst, 'reload schema';
