begin;

alter table public.goal_rewards
  drop constraint if exists goal_rewards_reward_type_check,
  drop constraint if exists goal_rewards_window_days_check;
alter table public.goal_rewards
  add constraint goal_rewards_reward_type_check
    check (reward_type in ('daily', 'rolling7', 'rolling30', 'rolling90', 'rolling365')),
  add constraint goal_rewards_window_days_check
    check (window_days in (1, 7, 30, 90, 365));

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
        ('rolling90'::text, 90, 6210::numeric, 0.125::numeric),
        ('rolling365'::text, 365, 24455::numeric, 0.10::numeric)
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





-- Allows an authenticated owner to restore missing goal reward rows from a
-- validated JSON backup without granting direct insert access to the table.

create or replace function public.restore_goal_rewards(p_rewards jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_reward jsonb;
  v_inserted integer;
  v_total integer := 0;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rewards) <> 'array' then
    raise exception 'Rewards backup must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rewards) > 10000 then
    raise exception 'Rewards backup is too large' using errcode = '22023';
  end if;

  for v_reward in select value from jsonb_array_elements(p_rewards)
  loop
    if (v_reward->>'reward_type') not in ('daily', 'rolling7', 'rolling30', 'rolling90', 'rolling365')
      or coalesce((v_reward->>'window_days')::integer, 0) not in (1, 7, 30, 90, 365)
      or coalesce((v_reward->>'target_points')::numeric, 0) <= 0
      or coalesce((v_reward->>'bonus_rate')::numeric, 0) <= 0
      or coalesce((v_reward->>'bonus_rate')::numeric, 0) > 1
      or coalesce((v_reward->>'bonus_points')::numeric, 0) <= 0
      or coalesce((v_reward->>'entertainment_minutes_per_point')::numeric, 0) <= 0
      or coalesce((v_reward->>'earned_minutes')::numeric, 0) <= 0
      or length(trim(coalesce(v_reward->>'period_key', ''))) = 0
      or coalesce(v_reward->>'awarded_at', '') = ''
    then
      raise exception 'Invalid goal reward backup row' using errcode = '22023';
    end if;

    insert into public.goal_rewards (
      id, user_id, reward_type, window_days, target_points, bonus_rate,
      bonus_points, entertainment_minutes_per_point, earned_minutes,
      period_key, awarded_at
    ) values (
      (v_reward->>'id')::uuid,
      v_user_id,
      v_reward->>'reward_type',
      (v_reward->>'window_days')::integer,
      (v_reward->>'target_points')::numeric,
      (v_reward->>'bonus_rate')::numeric,
      (v_reward->>'bonus_points')::numeric,
      (v_reward->>'entertainment_minutes_per_point')::numeric,
      (v_reward->>'earned_minutes')::numeric,
      v_reward->>'period_key',
      (v_reward->>'awarded_at')::timestamptz
    )
    on conflict do nothing;

    get diagnostics v_inserted = row_count;
    v_total := v_total + v_inserted;
  end loop;

  return v_total;
end;
$$;

revoke all on function public.restore_goal_rewards(jsonb) from public, anon;
grant execute on function public.restore_goal_rewards(jsonb) to authenticated;



commit;
notify pgrst, 'reload schema';

