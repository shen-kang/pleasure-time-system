-- Daily Net Balance 1x Leveraged Settlement (Bonus on net gain, extra deduction on net loss)
-- Effective from 2026-12-21 (Asia/Shanghai) forward; never retroactively modifies older days.
-- Base formula per completed Shanghai business day:
--   daily_net = sum(growth activity_records.earned_minutes)
--             + sum(checklist_reward & zero_idle_reward positive delta_minutes)
--             - sum(entertainment_spends.minutes)
-- Deliberately excludes goal_rewards (periodic blind boxes) and daily_net_bonus / daily_net_penalty itself
-- to prevent inflation spikes and recursive compounding.

begin;

-- 1. Allow 'daily_net_bonus' and 'daily_net_penalty' in game_ledger_events
alter table public.game_ledger_events
  drop constraint if exists game_ledger_events_event_type_check;

alter table public.game_ledger_events
  add constraint game_ledger_events_event_type_check
  check (event_type in (
    'quest_reward',
    'boss_reward',
    'zero_idle_reward',
    'synergy_reward',
    'checklist_reward',
    'daily_net_bonus',
    'daily_net_penalty',
    'shop_purchase',
    'wish_redeem'
  ));

-- 2. Authoritative, idempotent server-side RPC to settle completed days since 2026-12-21
create or replace function public.settle_daily_net_balance(
  p_business_date text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_start_date constant date := date '2026-12-21';
  v_today_shanghai date := (timezone('Asia/Shanghai', clock_timestamp()))::date;
  v_yesterday_shanghai date := v_today_shanghai - 1;
  v_target_date date;
  v_scan_from date;
  v_scan_to date;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_event_key text;
  v_activity_earned numeric(12, 4);
  v_daily_bonus_earned numeric(12, 4);
  v_spent numeric(12, 4);
  v_net numeric(12, 4);
  v_event_type text;
  v_title text;
  v_event public.game_ledger_events;
  v_settled jsonb := '[]'::jsonb;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Serialize concurrent settlement calls for the same user across devices/tabs
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text, 2));

  if p_business_date is not null and length(trim(p_business_date)) > 0 then
    v_target_date := trim(p_business_date)::date;
    if v_target_date < v_start_date or v_target_date >= v_today_shanghai then
      return jsonb_build_object(
        'settled', '[]'::jsonb,
        'checked_until', to_char(v_yesterday_shanghai, 'YYYY-MM-DD')
      );
    end if;
    v_scan_from := v_target_date;
    v_scan_to := v_target_date;
  else
    if v_yesterday_shanghai < v_start_date then
      return jsonb_build_object(
        'settled', '[]'::jsonb,
        'checked_until', to_char(v_yesterday_shanghai, 'YYYY-MM-DD')
      );
    end if;
    v_scan_from := v_start_date;
    v_scan_to := v_yesterday_shanghai;
  end if;

  for v_target_date in
    select gs::date
      from pg_catalog.generate_series(v_scan_from, v_scan_to, interval '1 day') as gs
  loop
    v_event_key := 'daily-net-' || to_char(v_target_date, 'YYYY-MM-DD');

    -- Skip if already settled for this date
    if exists (
      select 1
        from public.game_ledger_events
       where user_id = v_user_id
         and event_key = v_event_key
    ) then
      continue;
    end if;

    -- Asia/Shanghai business day window [00:00:00+08, next day 00:00:00+08)
    v_day_start := (v_target_date::timestamp at time zone 'Asia/Shanghai');
    v_day_end := ((v_target_date + 1)::timestamp at time zone 'Asia/Shanghai');

    select coalesce(sum(earned_minutes), 0)
      into v_activity_earned
      from public.activity_records
     where user_id = v_user_id
       and coalesce(record_kind, 'growth') <> 'neutral'
       and created_at >= v_day_start
       and created_at < v_day_end;

    select coalesce(sum(delta_minutes), 0)
      into v_daily_bonus_earned
      from public.game_ledger_events
     where user_id = v_user_id
       and event_type in ('checklist_reward', 'zero_idle_reward')
       and delta_minutes > 0
       and created_at >= v_day_start
       and created_at < v_day_end;

    select coalesce(sum(minutes), 0)
      into v_spent
      from public.entertainment_spends
     where user_id = v_user_id
       and created_at >= v_day_start
       and created_at < v_day_end;

    v_net := round(v_activity_earned + v_daily_bonus_earned - v_spent, 2);

    -- Skip days with zero net change (or completely inactive days)
    if abs(v_net) < 0.05 then
      continue;
    end if;

    if v_net > 0 then
      v_event_type := 'daily_net_bonus';
      v_title := '每日净挣 1 倍赠时 (' || to_char(v_target_date, 'YYYY-MM-DD') || ')';
    else
      v_event_type := 'daily_net_penalty';
      v_title := '每日净耗 1 倍追扣 (' || to_char(v_target_date, 'YYYY-MM-DD') || ')';
    end if;

    insert into public.game_ledger_events (
      user_id,
      event_type,
      event_key,
      title,
      delta_minutes,
      metadata,
      created_at
    ) values (
      v_user_id,
      v_event_type,
      v_event_key,
      v_title,
      v_net,
      jsonb_build_object(
        'business_date', to_char(v_target_date, 'YYYY-MM-DD'),
        'activity_earned', round(v_activity_earned, 2),
        'daily_bonus_earned', round(v_daily_bonus_earned, 2),
        'spent', round(v_spent, 2),
        'net', v_net
      ),
      v_day_end
    )
    on conflict (user_id, event_key) where event_key is not null do nothing
    returning * into v_event;

    if v_event.id is not null then
      v_settled := v_settled || jsonb_build_array(to_jsonb(v_event));
    end if;
  end loop;

  return jsonb_build_object(
    'settled', v_settled,
    'checked_until', to_char(v_yesterday_shanghai, 'YYYY-MM-DD')
  );
end;
$$;

revoke all on function public.settle_daily_net_balance(text) from public, anon;
grant execute on function public.settle_daily_net_balance(text) to authenticated;

commit;
notify pgrst, 'reload schema';
