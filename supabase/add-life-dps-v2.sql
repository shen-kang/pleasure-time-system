begin;

-- 1. Allow 'entertainment' kind in categories
alter table public.categories
  drop constraint if exists categories_kind_check;
alter table public.categories
  add constraint categories_kind_check
  check (kind in ('growth', 'neutral', 'entertainment'));

-- 2. Allow optional category on entertainment timers (backward compatible with null)
alter table public.active_timers
  drop constraint if exists active_timers_category_check;
alter table public.active_timers
  add constraint active_timers_category_check
  check (
    (kind in ('activity', 'neutral') and category is not null and length(trim(category)) > 0)
    or (kind = 'entertainment' and (category is null or length(trim(category)) > 0))
  );

-- 3. Add category & joy_points to entertainment_spends and backfill historical records
alter table public.entertainment_spends
  add column if not exists category text,
  add column if not exists joy_points numeric(12, 4);

update public.entertainment_spends
   set joy_points = round((coalesce(actual_minutes, minutes) / 60.0) * coalesce(enjoyment_score, 5) * 2, 4)
 where joy_points is null;

-- 4. Upgrade settle_timer_segment:
--    - entertainment records save category & joy_points = (seconds / 3600) * score * 2
--    - activity records use quality-driven UR crit chance: >=9 -> 18%, >=6 -> 8%, <6 -> 0%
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
  v_dice_floor numeric := 0;
  v_lucky_armed boolean := false;
  v_double_armed boolean := false;
  v_crit_chance numeric := 0;
  v_is_crit boolean := false;
  v_buff_applied text := null;
  v_buffs text[] := '{}';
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

  v_min := coalesce(v_min, 2);
  v_max := coalesce(v_max, 6);
  if v_min > v_max then
    v_rate := v_min;
    v_min := v_max;
    v_max := v_rate;
  end if;
  v_adjustment := coalesce(v_adjustment, 30);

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

    select lucky_dice_armed, double_charge_armed
      into v_lucky_armed, v_double_armed
      from public.game_inventory
     where user_id = p_timer.user_id
     for update;

    v_lucky_armed := coalesce(v_lucky_armed, false);
    v_double_armed := coalesce(v_double_armed, false);

    if found and (v_lucky_armed or v_double_armed) then
      if v_lucky_armed then
        v_dice_floor := 0.70;
        v_buffs := array_append(v_buffs, 'lucky_dice');
      end if;
      if v_double_armed then
        v_buffs := array_append(v_buffs, 'double_charge');
      end if;
      update public.game_inventory
         set lucky_dice_armed = false,
             double_charge_armed = false,
             updated_at = p_ended_at
       where user_id = p_timer.user_id;
      v_buff_applied := array_to_string(v_buffs, '+');
    end if;

    v_effective_min := v_min + (v_max - v_min) * greatest(v_flow_floor, v_dice_floor);
    v_rate := round(v_effective_min + (v_max - v_effective_min) * floor(pg_catalog.random() * 101)::integer / 100.0, 4);

    if p_timer.score >= 9 then
      v_crit_chance := 0.18;
    elsif p_timer.score >= 6 then
      v_crit_chance := 0.08;
    else
      v_crit_chance := 0;
    end if;

    if v_crit_chance > 0 and pg_catalog.random() < v_crit_chance then
      v_is_crit := true;
      v_rate := round(v_rate * 1.5, 4);
    end if;

    v_points := v_seconds / 3600.0 * p_timer.score * 2;
    if v_double_armed then
      v_points := v_points * 1.25;
    end if;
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
    v_is_crit, v_flow_stage, v_buff_applied, p_ended_at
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

commit;
notify pgrst, 'reload schema';
