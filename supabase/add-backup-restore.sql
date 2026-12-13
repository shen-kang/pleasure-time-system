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

notify pgrst, 'reload schema';
