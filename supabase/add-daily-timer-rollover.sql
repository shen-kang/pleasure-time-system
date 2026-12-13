begin;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

alter table public.active_timers
  add column if not exists session_id uuid,
  add column if not exists score numeric(3, 1);

update public.active_timers as timers
   set session_id = coalesce(session_id, id),
       score = coalesce(score, case kind
         when 'activity' then coalesce((
           select least(10, greatest(0, round(records.focus_score * 2) / 2))
             from public.activity_records as records
            where records.user_id = timers.user_id and records.record_kind = 'growth'
            order by records.created_at desc limit 1
         ), 10)
         when 'entertainment' then coalesce((
           select spends.enjoyment_score from public.entertainment_spends as spends
            where spends.user_id = timers.user_id and spends.enjoyment_score is not null
            order by spends.created_at desc limit 1
         ), 5)
         else 0 end)
 where session_id is null or score is null;

alter table public.active_timers
  alter column session_id set default gen_random_uuid(),
  alter column session_id set not null,
  alter column score drop default,
  alter column score set not null;
alter table public.active_timers drop constraint if exists active_timers_score_check;
alter table public.active_timers add constraint active_timers_score_check
  check (score >= 0 and score <= 10 and mod(score * 2, 1) = 0);

-- Older open pages do not send a score yet. Preserve their remembered rating too.
create or replace function private.initialize_timer_score()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.score is null then
    if new.kind = 'activity' then
      select least(10, greatest(0, round(focus_score * 2) / 2)) into new.score
        from public.activity_records where user_id = new.user_id and record_kind = 'growth'
        order by created_at desc limit 1;
      new.score := coalesce(new.score, 10);
    elsif new.kind = 'entertainment' then
      select enjoyment_score into new.score from public.entertainment_spends
        where user_id = new.user_id and enjoyment_score is not null order by created_at desc limit 1;
      new.score := coalesce(new.score, 5);
    else new.score := 0;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists initialize_timer_score on public.active_timers;
create trigger initialize_timer_score before insert on public.active_timers
  for each row execute function private.initialize_timer_score();

-- The first boundary strictly after the start. A restarted timer cannot settle twice.
create or replace function private.next_timer_rollover(p_started_at timestamptz)
returns timestamptz language sql immutable set search_path = '' as $$
  select case when p_started_at < boundary then boundary else boundary + interval '24 hours' end
    from (select ((p_started_at at time zone 'Asia/Shanghai')::date + time '23:58')
      at time zone 'Asia/Shanghai' as boundary) as cutoff;
$$;

create or replace function private.claim_goal_rewards_at(p_user_id uuid, p_at timestamptz)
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
        ('rolling7'::text, 7, 504::numeric, 0.20::numeric),
        ('rolling30'::text, 30, 2070::numeric, 0.15::numeric),
        ('rolling90'::text, 90, 5940::numeric, 0.125::numeric),
        ('rolling365'::text, 365, 22995::numeric, 0.10::numeric)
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

      v_can_claim := not exists (
        select 1 from public.goal_rewards where user_id = v_user_id
          and reward_type = 'daily' and period_key = v_today::text
      );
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
        bonus_points, entertainment_minutes_per_point, earned_minutes, period_key, awarded_at
      ) values (
        v_user_id,
        v_goal.reward_type,
        v_goal.window_days,
        v_goal.target_points,
        v_goal.bonus_rate,
        round(v_goal.target_points * v_goal.bonus_rate, 4),
        v_reward_rate,
        round(v_goal.target_points * v_goal.bonus_rate * v_reward_rate, 4),
        v_period_key, v_now
      )
      returning *;
    end if;
  end loop;
end;
$$;

create or replace function public.claim_goal_rewards()
returns setof public.goal_rewards language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  return query select * from private.claim_goal_rewards_at(auth.uid(), now());
end;
$$;

-- Called only while holding the user's advisory lock and active timer row lock.
create or replace function private.settle_timer_segment(
  p_timer public.active_timers, p_ended_at timestamptz
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_seconds integer := greatest(1, floor(extract(epoch from p_ended_at - p_timer.started_at))::integer);
  v_min numeric;
  v_max numeric;
  v_rate numeric;
  v_points numeric;
  v_adjustment numeric;
  v_record public.activity_records;
  v_spend public.entertainment_spends;
  v_goals jsonb := '[]'::jsonb;
begin
  if v_seconds > 86400 or p_ended_at < p_timer.started_at then
    raise exception 'Invalid timer interval' using errcode = '22023';
  end if;
  select reward_rate_min, reward_rate_max, entertainment_adjustment_percent
    into v_min, v_max, v_adjustment from public.user_settings where user_id = p_timer.user_id;
  v_min := coalesce(v_min, 2);
  v_max := coalesce(v_max, 6);
  v_adjustment := coalesce(v_adjustment, 30);

  if p_timer.kind = 'entertainment' then
    v_adjustment := (5 - p_timer.score) / 5 * v_adjustment;
    insert into public.entertainment_spends (
      id, user_id, profile_id, minutes, actual_minutes, enjoyment_score,
      adjustment_percent, duration_seconds, created_at
    ) values (
      p_timer.id, p_timer.user_id, p_timer.user_id::text,
      round(v_seconds / 60.0 * (1 + v_adjustment / 100), 4),
      round(v_seconds / 60.0, 4), p_timer.score, v_adjustment, v_seconds, p_ended_at
    ) on conflict (id) do nothing;
    select * into strict v_spend from public.entertainment_spends
      where id = p_timer.id and user_id = p_timer.user_id;
    return jsonb_build_object('spend', to_jsonb(v_spend));
  end if;

  v_rate := round(v_min + (v_max - v_min) * floor(random() * 101)::integer / 100.0, 4);
  v_points := case when p_timer.kind = 'activity' then v_seconds / 3600.0 * p_timer.score * 2 else 0 end;
  insert into public.activity_records (
    id, user_id, profile_id, category, hours, minutes, decimal_hours, focus_score,
    points, earned_minutes, entertainment_minutes_per_point, duration_seconds, record_kind, created_at
  ) values (
    p_timer.id, p_timer.user_id, p_timer.user_id::text, p_timer.category,
    v_seconds / 3600, (v_seconds % 3600) / 60, round(v_seconds / 3600.0, 6),
    case when p_timer.kind = 'activity' then p_timer.score else 0 end,
    round(v_points, 4), round(v_points * v_rate, 4), v_rate, v_seconds,
    case when p_timer.kind = 'activity' then 'growth' else 'neutral' end, p_ended_at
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

create or replace function private.process_active_timer(
  p_user_id uuid, p_session_id uuid, p_now timestamptz,
  p_finish boolean default false, p_score numeric default null
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_timer public.active_timers;
  v_boundary timestamptz;
  v_result jsonb := '{}'::jsonb;
begin
  if p_score is not null and (p_score < 0 or p_score > 10 or mod(p_score * 2, 1) <> 0) then
    raise exception 'Score must be 0-10 in half-point steps' using errcode = '22023';
  end if;
  if (p_finish or p_score is not null) and p_session_id is null then
    raise exception 'Timer session required' using errcode = '22023';
  end if;
  -- Same lock order as goal claiming. Serialize scheduler, ratings and manual finishes.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  select * into v_timer from public.active_timers where user_id = p_user_id for update;
  if not found then return jsonb_build_object('timer', null); end if;
  if p_session_id is not null and v_timer.session_id <> p_session_id then
    raise exception 'Timer session changed; refresh and try again' using errcode = '40001';
  end if;
  if not v_timer.is_running then
    if p_finish then
      select jsonb_build_object('record', to_jsonb(r)) into v_result
        from public.activity_records r where id = v_timer.id and user_id = p_user_id;
      if v_result is null then
        select jsonb_build_object('spend', to_jsonb(s)) into v_result
          from public.entertainment_spends s where id = v_timer.id and user_id = p_user_id;
      end if;
    end if;
    return coalesce(v_result, '{}'::jsonb) || jsonb_build_object('timer', null);
  end if;

  v_boundary := private.next_timer_rollover(v_timer.started_at);
  while v_boundary <= p_now loop
    v_result := private.settle_timer_segment(v_timer, v_boundary);
    update public.active_timers set id = gen_random_uuid(), started_at = v_boundary
      where id = v_timer.id returning * into v_timer;
    v_boundary := private.next_timer_rollover(v_timer.started_at);
  end loop;

  -- Late rating changes affect the current segment, never an already closed day.
  if p_score is not null and v_timer.score <> p_score then
    update public.active_timers set score = p_score where id = v_timer.id returning * into v_timer;
  end if;
  if p_finish then
    v_result := private.settle_timer_segment(v_timer, p_now);
    update public.active_timers set is_running = false where id = v_timer.id;
    return v_result || jsonb_build_object('timer', null);
  end if;
  return v_result || jsonb_build_object('timer', to_jsonb(v_timer));
end;
$$;

create or replace function public.sync_active_timer(
  p_session_id uuid default null, p_score numeric default null, p_finish boolean default false
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  -- Read the settlement time after waiting, so a concurrent rollover cannot move
  -- started_at past a timestamp captured before the lock was acquired.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  return private.process_active_timer(auth.uid(), p_session_id, clock_timestamp(), p_finish, p_score);
end;
$$;

create or replace function private.rollover_running_timers()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_user record; v_count integer := 0;
begin
  for v_user in select user_id from public.active_timers
    where is_running and private.next_timer_rollover(started_at) <= clock_timestamp()
  loop
    perform pg_advisory_xact_lock(hashtextextended(v_user.user_id::text, 0));
    perform private.process_active_timer(v_user.user_id, null, clock_timestamp());
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.sync_active_timer(uuid, numeric, boolean) from public, anon;
grant execute on function public.sync_active_timer(uuid, numeric, boolean) to authenticated;
revoke all on function public.claim_goal_rewards() from public, anon;
grant execute on function public.claim_goal_rewards() to authenticated;

-- Every minute also catches up after downtime; accounting uses the exact UTC+8 boundary.
create extension if not exists pg_cron;
select cron.schedule('daily-timer-rollover', '* * * * *', 'select private.rollover_running_timers()');

commit;
notify pgrst, 'reload schema';
