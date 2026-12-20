-- Harden public RPC and trigger function execution privileges
-- 1. Trigger function does not need direct EXECUTE grants for PUBLIC, anon, or authenticated.
revoke all on function public.record_time_interest_rate_change() from public, anon, authenticated;

-- 2. Revoke execution on retired gamification RPCs (keep function definitions intact without deleting historical data).
revoke all on function public.buy_game_item(text) from public, anon, authenticated;
revoke all on function public.use_game_item(text, text) from public, anon, authenticated;
revoke all on function public.redeem_game_wish(uuid) from public, anon, authenticated;

-- 3. Ensure active business RPCs are never executable by PUBLIC or anon (authenticated only).
revoke all on function public.claim_goal_rewards() from public, anon;
grant execute on function public.claim_goal_rewards() to authenticated;

revoke all on function public.sync_active_timer(uuid, numeric, boolean) from public, anon;
grant execute on function public.sync_active_timer(uuid, numeric, boolean) to authenticated;

revoke all on function public.claim_game_reward(text, text, text, numeric, jsonb) from public, anon;
grant execute on function public.claim_game_reward(text, text, text, numeric, jsonb) to authenticated;

revoke all on function public.restore_goal_rewards(jsonb) from public, anon;
grant execute on function public.restore_goal_rewards(jsonb) to authenticated;

revoke all on function public.reorder_life_checklist(text, uuid[], uuid[]) from public, anon;
grant execute on function public.reorder_life_checklist(text, uuid[], uuid[]) to authenticated;
