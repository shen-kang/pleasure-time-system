begin;

-- 1. Upgrade user_settings defaults and sync existing settings to 1:1 baseline (3.0~7.0, 50% adjustment)
alter table public.user_settings
  alter column reward_rate_min set default 3.0,
  alter column reward_rate_max set default 7.0,
  alter column entertainment_minutes_per_point set default 5.0,
  alter column entertainment_adjustment_percent set default 50.0;

update public.user_settings
   set reward_rate_min = 3.0,
       reward_rate_max = 7.0,
       entertainment_minutes_per_point = 5.0,
       entertainment_adjustment_percent = 50.0,
       updated_at = now();

-- 2. Upgrade claim_goal_rewards_at: dual-dimension (volume + growth density >=6.0 / >=7.0)
create or replace function private.claim_goal_rewards_at(
  p_user_id uuid,
  p_at timestamptz
)
returns setof public.goal_rewards
language plpgsql
set search_path = ''
as $$
declare
  v_user_id uuid := p_user_id;
  v_now timestamptz := p_at;
  v_today date := (v_now at time zone 'Asia/Shanghai')::date;
  v_reward_rate_min numeric(8, 1);
  v_reward_rate_max numeric(8, 1);
  v_reward_rate numeric(10, 4);
  v_current_points numeric(12, 4);
  v_current_hours numeric(12, 6);
  v_round_density numeric(10, 4);
  v_effective_bonus_rate numeric(10, 4);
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

  select coalesce(settings.reward_rate_min, 3), coalesce(settings.reward_rate_max, 7)
    into v_reward_rate_min, v_reward_rate_max
    from public.user_settings as settings
   where settings.user_id = v_user_id;

  if not found then
    v_reward_rate_min := 3;
    v_reward_rate_max := 7;
  end if;

  for v_goal in
    select * from (values
      ('daily'::text,      1,   75::numeric,    0.10::numeric, 0.08::numeric, 0.15::numeric),
      ('rolling7'::text,   7,   504::numeric,   0.08::numeric, 0.06::numeric, 0.12::numeric),
      ('rolling30'::text,  30,  2070::numeric,  0.06::numeric, 0.05::numeric, 0.10::numeric),
      ('rolling90'::text,  90,  5940::numeric,  0.04::numeric, 0.04::numeric, 0.08::numeric),
      ('rolling365'::text, 365, 22995::numeric, 0.02::numeric, 0.03::numeric, 0.06::numeric)
    ) as goals(reward_type, window_days, target_points, base_rate, density6_bonus, density7_bonus)
  loop
    select max(rewards.awarded_at)
      into v_last_awarded_at
      from public.goal_rewards as rewards
     where rewards.user_id = v_user_id
       and rewards.reward_type = v_goal.reward_type;

    if v_goal.reward_type = 'daily' then
      select coalesce(sum(records.points), 0), coalesce(sum(records.decimal_hours), 0)
        into v_current_points, v_current_hours
        from public.activity_records as records
       where records.user_id = v_user_id
         and coalesce(records.record_kind, 'growth') <> 'neutral'
         and (records.created_at at time zone 'Asia/Shanghai')::date = v_today
         and records.created_at <= v_now;
      v_can_claim := not exists (
        select 1 from public.goal_rewards
         where user_id = v_user_id
           and reward_type = 'daily'
           and period_key = v_today::text
      );
      v_period_key := v_today::text;
    else
      v_window_started_at := (v_today - (v_goal.window_days - 1))::timestamp at time zone 'Asia/Shanghai';
      select coalesce(sum(records.points), 0), coalesce(sum(records.decimal_hours), 0)
        into v_current_points, v_current_hours
        from public.activity_records as records
       where records.user_id = v_user_id
         and coalesce(records.record_kind, 'growth') <> 'neutral'
         and records.created_at >= v_window_started_at
         and records.created_at <= v_now
         and (v_last_awarded_at is null or records.created_at > v_last_awarded_at);
      v_can_claim := true;
      v_period_key := v_goal.reward_type || '-' || pg_catalog.to_char(v_now at time zone 'Asia/Shanghai', 'YYYYMMDDHH24MISSUS');
    end if;

    if v_current_points >= v_goal.target_points and v_can_claim then
      v_round_density := case when v_current_hours > 0 then v_current_points / v_current_hours / 2.0 else 0 end;
      if v_round_density >= 7.0 then
        v_effective_bonus_rate := v_goal.base_rate + v_goal.density7_bonus;
      elsif v_round_density >= 6.0 then
        v_effective_bonus_rate := v_goal.base_rate + v_goal.density6_bonus;
      else
        v_effective_bonus_rate := v_goal.base_rate;
      end if;

      v_reward_rate := round(
        v_reward_rate_min + (v_reward_rate_max - v_reward_rate_min) * floor(pg_catalog.random() * 101)::integer / 100.0,
        4
      );
      return query
        insert into public.goal_rewards (
          user_id, reward_type, window_days, target_points, bonus_rate, bonus_points,
          entertainment_minutes_per_point, earned_minutes, period_key, awarded_at
        ) values (
          v_user_id, v_goal.reward_type, v_goal.window_days, v_goal.target_points,
          v_effective_bonus_rate,
          round(v_goal.target_points * v_effective_bonus_rate, 4),
          v_reward_rate,
          round(v_goal.target_points * v_effective_bonus_rate * v_reward_rate, 4),
          v_period_key, v_now
        ) returning *;
    end if;
  end loop;
end;
$$;

-- 3. Upgrade settle_timer_segment:
--    - UR crit chance: >=8.0 -> 18%, >=6.5 -> 8%, <6.5 -> 0%
--    - Keep flow combo floor (25m/50m/90m -> +10%/+20%/+35%)
--    - Remove black-market buff consumption
create or replace function private.settle_timer_segment(
  p_timer public.active_timers, p_ended_at timestamptz
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_seconds integer := greatest(1, floor(extract(epoch from p_ended_at - p_timer.started_at))::integer);
  v_min numeric;
  v_max numeric;
  v_rate numeric;
  v_effective_min numeric;
  v_points numeric;
  v_joy_points numeric;
  v_adjustment numeric;
  v_flow_stage smallint := 0;
  v_flow_floor numeric := 0;
  v_crit_chance numeric := 0;
  v_is_crit boolean := false;
  v_record public.activity_records;
  v_spend public.entertainment_spends;
  v_goals jsonb := '[]'::jsonb;
begin
  if v_seconds > 86400 or p_ended_at < p_timer.started_at then
    raise exception 'Invalid timer interval' using errcode = '22023';
  end if;

  select reward_rate_min, reward_rate_max, entertainment_adjustment_percent
    into v_min, v_max, v_adjustment
    from public.user_settings
   where user_id = p_timer.user_id;

  v_min := coalesce(v_min, 3);
  v_max := coalesce(v_max, 7);
  if v_min > v_max then
    v_rate := v_min;
    v_min := v_max;
    v_max := v_rate;
  end if;
  v_adjustment := coalesce(v_adjustment, 50);

  if p_timer.kind = 'entertainment' then
    v_adjustment := (5 - p_timer.score) / 5 * v_adjustment;
    v_joy_points := round((v_seconds / 3600.0) * p_timer.score * 2, 4);
    insert into public.entertainment_spends (
      id, user_id, profile_id, category, minutes, actual_minutes, enjoyment_score,
      joy_points, adjustment_percent, duration_seconds, created_at
    ) values (
      p_timer.id, p_timer.user_id, p_timer.user_id::text, p_timer.category,
      round(v_seconds / 60.0 * (1 + v_adjustment / 100), 4),
      round(v_seconds / 60.0, 4), p_timer.score, v_joy_points, v_adjustment, v_seconds, p_ended_at
    ) on conflict (id) do nothing;
    select * into strict v_spend from public.entertainment_spends
      where id = p_timer.id and user_id = p_timer.user_id;
    return jsonb_build_object('spend', to_jsonb(v_spend));
  end if;

  if p_timer.kind = 'activity' then
    if v_seconds >= 5400 then
      v_flow_stage := 3;
      v_flow_floor := 0.35;
    elsif v_seconds >= 3000 then
      v_flow_stage := 2;
      v_flow_floor := 0.20;
    elsif v_seconds >= 1500 then
      v_flow_stage := 1;
      v_flow_floor := 0.10;
    end if;

    v_effective_min := v_min + (v_max - v_min) * v_flow_floor;
    v_rate := round(v_effective_min + (v_max - v_effective_min) * floor(pg_catalog.random() * 101)::integer / 100.0, 4);

    if p_timer.score >= 8 then
      v_crit_chance := 0.18;
    elsif p_timer.score >= 6.5 then
      v_crit_chance := 0.08;
    else
      v_crit_chance := 0;
    end if;

    if v_crit_chance > 0 and pg_catalog.random() < v_crit_chance then
      v_is_crit := true;
      v_rate := round(v_rate * 1.5, 4);
    end if;

    v_points := v_seconds / 3600.0 * p_timer.score * 2;
  else
    v_rate := round(v_min + (v_max - v_min) * floor(pg_catalog.random() * 101)::integer / 100.0, 4);
    v_points := 0;
  end if;

  insert into public.activity_records (
    id, user_id, profile_id, category, hours, minutes, decimal_hours, focus_score,
    points, earned_minutes, entertainment_minutes_per_point, duration_seconds, record_kind,
    is_crit, flow_stage, buff_applied, created_at
  ) values (
    p_timer.id, p_timer.user_id, p_timer.user_id::text, p_timer.category,
    v_seconds / 3600, (v_seconds % 3600) / 60, round(v_seconds / 3600.0, 6),
    case when p_timer.kind = 'activity' then p_timer.score else 0 end,
    round(v_points, 4), round(v_points * v_rate, 4), v_rate, v_seconds,
    case when p_timer.kind = 'activity' then 'growth' else 'neutral' end,
    v_is_crit, v_flow_stage, null, p_ended_at
  ) on conflict (id) do nothing;

  select * into strict v_record from public.activity_records
    where id = p_timer.id and user_id = p_timer.user_id;

  if p_timer.kind = 'activity' then
    select coalesce(jsonb_agg(to_jsonb(reward)), '[]'::jsonb) into v_goals
      from private.claim_goal_rewards_at(p_timer.user_id, p_ended_at) as reward;
  end if;

  return jsonb_build_object('record', to_jsonb(v_record), 'goal_rewards', v_goals);
end;
$$;

revoke all on all functions in schema private from public, anon, authenticated;

commit;
notify pgrst, 'reload schema';
