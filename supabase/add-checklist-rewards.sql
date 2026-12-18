begin;

-- 1. Add reward_minutes column to life_checklist_items (entertainment minutes gifted on completion)
alter table public.life_checklist_items
  add column if not exists reward_minutes numeric(8, 2) not null default 0;

alter table public.life_checklist_items
  drop constraint if exists life_checklist_items_reward_minutes_check;
alter table public.life_checklist_items
  add constraint life_checklist_items_reward_minutes_check
  check (reward_minutes >= 0 and reward_minutes <= 240);

-- 2. Allow 'checklist_reward' in game_ledger_events for one-time idempotent task completion bonuses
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
    'shop_purchase',
    'wish_redeem'
  ));

-- 3. Upgrade claim_game_reward RPC to accept 'checklist_reward'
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
  if p_event_type not in ('quest_reward', 'boss_reward', 'zero_idle_reward', 'synergy_reward', 'checklist_reward') then
    raise exception 'Unsupported reward event type: %', p_event_type using errcode = '22023';
  end if;
  if p_event_key is null or length(trim(p_event_key)) = 0 then
    raise exception 'Reward event key is required' using errcode = '22023';
  end if;
  if p_minutes is null or p_minutes <= 0 or p_minutes > 240 then
    raise exception 'Reward minutes must be between 0 and 240' using errcode = '22023';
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

revoke all on function public.claim_game_reward(text, text, text, numeric, jsonb) from public, anon;
grant execute on function public.claim_game_reward(text, text, text, numeric, jsonb) to authenticated;

commit;
notify pgrst, 'reload schema';
