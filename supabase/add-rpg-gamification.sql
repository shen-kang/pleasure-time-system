begin;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- 1. Extend activity_records with RPG crit, flow stage, and buff tracking
alter table public.activity_records
  add column if not exists is_crit boolean not null default false,
  add column if not exists flow_stage smallint not null default 0,
  add column if not exists buff_applied text;

alter table public.activity_records
  drop constraint if exists activity_records_flow_stage_check;
alter table public.activity_records
  add constraint activity_records_flow_stage_check
  check (flow_stage between 0 and 3);

alter table public.activity_records
  drop constraint if exists activity_records_reward_rate_check;
alter table public.activity_records
  add constraint activity_records_reward_rate_check
  check (entertainment_minutes_per_point > 0 and entertainment_minutes_per_point <= 120);

-- 2. Unified game ledger events (quests, bosses, zero-idle, shop purchases, wishes)
create table if not exists public.game_ledger_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  event_type text not null check (event_type in (
    'quest_reward', 'boss_reward', 'zero_idle_reward', 'shop_purchase', 'wish_redeem'
  )),
  event_key text,
  title text not null check (length(trim(title)) between 1 and 200),
  delta_minutes numeric(12, 4) not null check (delta_minutes <> 0),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists game_ledger_events_user_created_idx
  on public.game_ledger_events (user_id, created_at desc);

create unique index if not exists game_ledger_events_user_event_key_uidx
  on public.game_ledger_events (user_id, event_key)
  where event_key is not null;

alter table public.game_ledger_events enable row level security;
revoke all on public.game_ledger_events from anon, authenticated;
grant select on public.game_ledger_events to authenticated;

drop policy if exists "Users can read own game ledger events" on public.game_ledger_events;
create policy "Users can read own game ledger events"
  on public.game_ledger_events for select to authenticated
  using ((select auth.uid()) = user_id);

-- 3. Player tactical inventory & streak protection dates
create table if not exists public.game_inventory (
  user_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  streak_shields integer not null default 0 check (streak_shields >= 0),
  lucky_dice integer not null default 0 check (lucky_dice >= 0),
  double_charge integer not null default 0 check (double_charge >= 0),
  lucky_dice_armed boolean not null default false,
  double_charge_armed boolean not null default false,
  protected_dates text[] not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.game_inventory enable row level security;
revoke all on public.game_inventory from anon, authenticated;
grant select on public.game_inventory to authenticated;

drop policy if exists "Users can read own game inventory" on public.game_inventory;
create policy "Users can read own game inventory"
  on public.game_inventory for select to authenticated
  using ((select auth.uid()) = user_id);

-- 4. Real-life wish store redeemable with entertainment balance
create table if not exists public.game_wishes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  title text not null check (length(trim(title)) between 1 and 200),
  cost_minutes numeric(12, 2) not null check (cost_minutes > 0 and cost_minutes <= 100000),
  checklist_item_id uuid references public.life_checklist_items(id) on delete set null,
  redeemed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists game_wishes_user_created_idx
  on public.game_wishes (user_id, created_at desc);

alter table public.game_wishes enable row level security;
revoke all on public.game_wishes from anon, authenticated;
grant select, insert, update, delete on public.game_wishes to authenticated;

drop policy if exists "Users can read own game wishes" on public.game_wishes;
drop policy if exists "Users can insert own game wishes" on public.game_wishes;
drop policy if exists "Users can update own game wishes" on public.game_wishes;
drop policy if exists "Users can delete own game wishes" on public.game_wishes;

create policy "Users can read own game wishes"
  on public.game_wishes for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users can insert own game wishes"
  on public.game_wishes for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users can update own game wishes"
  on public.game_wishes for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users can delete own game wishes"
  on public.game_wishes for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 5. Idle auto-play supervision trigger logs (Asia/Shanghai business_date)
create table if not exists public.idle_auto_triggers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  business_date date not null,
  triggered_at timestamptz not null default now()
);

create index if not exists idle_auto_triggers_user_date_idx
  on public.idle_auto_triggers (user_id, business_date desc);

alter table public.idle_auto_triggers enable row level security;
revoke all on public.idle_auto_triggers from anon, authenticated;
grant select, insert on public.idle_auto_triggers to authenticated;

drop policy if exists "Users can read own idle triggers" on public.idle_auto_triggers;
drop policy if exists "Users can insert own idle triggers" on public.idle_auto_triggers;

create policy "Users can read own idle triggers"
  on public.idle_auto_triggers for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users can insert own idle triggers"
  on public.idle_auto_triggers for insert to authenticated
  with check ((select auth.uid()) = user_id);

-- 6. Upgrade timer settlement to apply flow combo floor, armed buffs, and 5% 1.5x golden crit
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
  v_adjustment numeric;
  v_flow_stage smallint := 0;
  v_flow_floor numeric := 0;
  v_dice_floor numeric := 0;
  v_lucky_armed boolean := false;
  v_double_armed boolean := false;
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

    if pg_catalog.random() < 0.05 then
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

-- 7. Tactical shop & wish RPCs
create or replace function public.buy_game_item(p_item_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_cost numeric(12, 4);
  v_title text;
  v_inventory public.game_inventory;
  v_event public.game_ledger_events;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_item_key = 'streak_shield' then
    v_cost := 60;
    v_title := '购买道具：连胜护盾';
  elsif p_item_key = 'lucky_dice' then
    v_cost := 45;
    v_title := '购买道具：幸运骰子';
  elsif p_item_key = 'double_charge' then
    v_cost := 50;
    v_title := '购买道具：双倍充能卡';
  else
    raise exception 'Unknown item key: %', p_item_key using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text, 1));

  insert into public.game_inventory (user_id) values (v_user_id)
    on conflict (user_id) do nothing;

  insert into public.game_ledger_events (
    user_id, event_type, title, delta_minutes, metadata, created_at
  ) values (
    v_user_id, 'shop_purchase', v_title, -v_cost,
    jsonb_build_object('item_key', p_item_key), v_now
  ) returning * into v_event;

  update public.game_inventory
     set streak_shields = streak_shields + case when p_item_key = 'streak_shield' then 1 else 0 end,
         lucky_dice = lucky_dice + case when p_item_key = 'lucky_dice' then 1 else 0 end,
         double_charge = double_charge + case when p_item_key = 'double_charge' then 1 else 0 end,
         updated_at = v_now
   where user_id = v_user_id
   returning * into v_inventory;

  return jsonb_build_object('inventory', to_jsonb(v_inventory), 'event', to_jsonb(v_event));
end;
$$;

create or replace function public.use_game_item(p_item_key text, p_target_date text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_inventory public.game_inventory;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text, 1));

  insert into public.game_inventory (user_id) values (v_user_id)
    on conflict (user_id) do nothing;

  select * into strict v_inventory from public.game_inventory where user_id = v_user_id for update;

  if p_item_key = 'lucky_dice' then
    if v_inventory.lucky_dice <= 0 then
      raise exception '幸运骰子库存不足' using errcode = '22023';
    end if;
    if v_inventory.lucky_dice_armed then
      raise exception '幸运骰子已装备生效中' using errcode = '22023';
    end if;
    update public.game_inventory
       set lucky_dice = lucky_dice - 1,
           lucky_dice_armed = true,
           updated_at = v_now
     where user_id = v_user_id
     returning * into v_inventory;
  elsif p_item_key = 'double_charge' then
    if v_inventory.double_charge <= 0 then
      raise exception '双倍充能卡库存不足' using errcode = '22023';
    end if;
    if v_inventory.double_charge_armed then
      raise exception '双倍充能卡已装备生效中' using errcode = '22023';
    end if;
    update public.game_inventory
       set double_charge = double_charge - 1,
           double_charge_armed = true,
           updated_at = v_now
     where user_id = v_user_id
     returning * into v_inventory;
  elsif p_item_key = 'streak_shield' then
    if v_inventory.streak_shields <= 0 then
      raise exception '连胜护盾库存不足' using errcode = '22023';
    end if;
    if p_target_date is null or p_target_date !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception '护盾日期格式无效' using errcode = '22023';
    end if;
    if p_target_date = any(v_inventory.protected_dates) then
      raise exception '该日期已受到连胜护盾保护' using errcode = '22023';
    end if;
    update public.game_inventory
       set streak_shields = streak_shields - 1,
           protected_dates = array_append(protected_dates, p_target_date),
           updated_at = v_now
     where user_id = v_user_id
     returning * into v_inventory;
  else
    raise exception 'Unknown item key: %', p_item_key using errcode = '22023';
  end if;

  return jsonb_build_object('inventory', to_jsonb(v_inventory));
end;
$$;

create or replace function public.redeem_game_wish(p_wish_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_wish public.game_wishes;
  v_event public.game_ledger_events;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text, 1));

  select * into v_wish
    from public.game_wishes
   where id = p_wish_id and user_id = v_user_id
   for update;

  if not found then
    raise exception '愿望不存在或无权限' using errcode = '22023';
  end if;
  if v_wish.redeemed_at is not null then
    raise exception '这个愿望已经兑换过了' using errcode = '22023';
  end if;

  update public.game_wishes
     set redeemed_at = v_now
   where id = v_wish.id
   returning * into v_wish;

  insert into public.game_ledger_events (
    user_id, event_type, event_key, title, delta_minutes, metadata, created_at
  ) values (
    v_user_id, 'wish_redeem', 'wish-' || v_wish.id::text,
    '兑换愿望：' || v_wish.title, -v_wish.cost_minutes,
    jsonb_build_object('wish_id', v_wish.id, 'checklist_item_id', v_wish.checklist_item_id),
    v_now
  ) returning * into v_event;

  if v_wish.checklist_item_id is not null then
    update public.life_checklist_items
       set completed_at = coalesce(completed_at, v_now)
     where id = v_wish.checklist_item_id and user_id = v_user_id;
  end if;

  return jsonb_build_object('wish', to_jsonb(v_wish), 'event', to_jsonb(v_event));
end;
$$;

create or replace function public.claim_game_reward(
  p_event_type text,
  p_event_key text,
  p_title text,
  p_minutes numeric,
  p_metadata jsonb default '{}'::jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_event public.game_ledger_events;
  v_already boolean := false;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_event_type not in ('quest_reward', 'boss_reward', 'zero_idle_reward') then
    raise exception 'Unsupported reward event type: %', p_event_type using errcode = '22023';
  end if;
  if p_event_key is null or length(trim(p_event_key)) = 0 then
    raise exception 'Reward event key is required' using errcode = '22023';
  end if;
  if p_minutes is null or p_minutes <= 0 or p_minutes > 120 then
    raise exception 'Reward minutes must be between 0 and 120' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text, 1));

  select * into v_event
    from public.game_ledger_events
   where user_id = v_user_id and event_key = p_event_key;

  if found then
    v_already := true;
  else
    insert into public.game_ledger_events (
      user_id, event_type, event_key, title, delta_minutes, metadata, created_at
    ) values (
      v_user_id, p_event_type, p_event_key, trim(p_title), round(p_minutes, 4),
      coalesce(p_metadata, '{}'::jsonb), v_now
    ) returning * into v_event;
  end if;

  return jsonb_build_object('event', to_jsonb(v_event), 'already_claimed', v_already);
end;
$$;

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.buy_game_item(text) from public, anon;
revoke all on function public.use_game_item(text, text) from public, anon;
revoke all on function public.redeem_game_wish(uuid) from public, anon;
revoke all on function public.claim_game_reward(text, text, text, numeric, jsonb) from public, anon;

grant execute on function public.buy_game_item(text) to authenticated;
grant execute on function public.use_game_item(text, text) to authenticated;
grant execute on function public.redeem_game_wish(uuid) to authenticated;
grant execute on function public.claim_game_reward(text, text, text, numeric, jsonb) to authenticated;

do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array[
      'game_ledger_events',
      'game_inventory',
      'game_wishes',
      'idle_auto_triggers'
    ] loop
      if not exists (
        select 1
          from pg_publication_tables
         where pubname = 'supabase_realtime'
           and schemaname = 'public'
           and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end $$;

commit;
notify pgrst, 'reload schema';
