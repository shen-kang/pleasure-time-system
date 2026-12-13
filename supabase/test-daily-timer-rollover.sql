-- Run after the migration. All changes, including the active timer, are rolled back.
begin;
do $$
declare
  u uuid := (select id from auth.users order by created_at limit 1);
  timer_id uuid := gen_random_uuid();
  session uuid := gen_random_uuid();
  cutoff timestamptz := '2090-01-01 23:58:00+08';
  r jsonb;
  first_result jsonb;
  next_id uuid;
  n integer;
begin
  if u is null then raise exception 'Test requires an existing account'; end if;
  perform set_config('TimeZone', 'America/New_York', true);
  assert private.next_timer_rollover('2026-03-07 23:58:00+08') = '2026-03-08 23:58:00+08'::timestamptz,
    'Shanghai cutoff must not follow a server DST change';
  perform set_config('TimeZone', 'UTC', true);
  insert into public.user_settings(user_id, reward_rate_min, reward_rate_max, entertainment_adjustment_percent)
    values (u, 4, 4, 30) on conflict (user_id) do update
      set reward_rate_min = 4, reward_rate_max = 4, entertainment_adjustment_percent = 30;
  insert into public.active_timers(id, user_id, kind, category, started_at, session_id, score)
    values(timer_id, u, 'activity', 'rollover-test', cutoff - interval '4 hours', session, 10)
    on conflict(user_id) do update set id=excluded.id, kind=excluded.kind, category=excluded.category,
      started_at=excluded.started_at, session_id=excluded.session_id, score=excluded.score, is_running=true;

  r := private.process_active_timer(u, session, cutoff - interval '1 second');
  assert (r->'timer'->>'id')::uuid = timer_id, 'Must not settle early';
  r := private.process_active_timer(u, session, cutoff);
  next_id := (r->'timer'->>'id')::uuid;
  assert next_id <> timer_id, 'New segment needs a unique ledger id';
  assert r->'timer'->>'session_id' = session::text, 'Continuation must keep the same session';
  assert (r->'timer'->>'started_at')::timestamptz = cutoff, 'No gap at restart';
  assert (r->'timer'->>'score')::numeric = 10, 'Growth score must survive restart';
  assert (r->'record'->>'points')::numeric = 80, '4 hours at 10 earns 80 points';
  assert (r->'record'->>'earned_minutes')::numeric = 320, 'Growth reward must match rate';
  assert (r->'record'->>'created_at')::timestamptz = cutoff, 'Use boundary date, not processing time';
  assert exists(select 1 from public.goal_rewards where user_id=u and reward_type='daily'
    and period_key='2090-01-01' and awarded_at=cutoff and bonus_points=18.75), 'Daily goal must pay before midnight';

  r := private.process_active_timer(u, session, cutoff + interval '1 second');
  assert (r->'timer'->>'id')::uuid = next_id, 'Retry must not settle twice';
  r := private.process_active_timer(u, session, cutoff + interval '1 hour', true, 7.5);
  first_result := r;
  assert r->'timer' = 'null'::jsonb, 'Manual finish must stop current segment';
  assert (r->'record'->>'duration_seconds')::integer=3600, 'Only the new segment can finish';
  assert (r->'record'->>'points')::numeric=15, 'Final score applies to current segment';
  r := private.process_active_timer(u, session, cutoff + interval '2 hours', true, 7.5);
  assert r->'record' = first_result->'record', 'Finish retry must return the same saved record';
  select count(*) into n from public.activity_records where id in(timer_id,next_id);
  assert n=2, 'No duplicate growth credit';
  begin
    perform private.process_active_timer(u, gen_random_uuid(), cutoff, true, 5);
    raise exception 'A stale session was allowed to finish';
  exception when serialization_failure then null;
  end;
  begin
    perform private.process_active_timer(u, session, cutoff, false, 10.5);
    raise exception 'Invalid score accepted';
  exception when invalid_parameter_value then null;
  end;

  timer_id:=gen_random_uuid(); session:=gen_random_uuid(); cutoff:='2090-01-03 23:58:00+08';
  update public.active_timers set id=timer_id, session_id=session, kind='entertainment', category=null,
    started_at=cutoff-interval '1 hour', score=2.5, is_running=true where user_id=u;
  r:=private.process_active_timer(u, session, cutoff+interval '10 minutes');
  assert (r->'spend'->>'minutes')::numeric=69, 'Apply entertainment score to the deduction';
  assert (r->'spend'->>'actual_minutes')::numeric=60, 'Retain actual play duration';
  assert (r->'spend'->>'created_at')::timestamptz=cutoff, 'Play belongs to the cutoff day';
  assert r->'timer'->>'kind'='entertainment' and (r->'timer'->>'score')::numeric=2.5, 'Continue same play score';
  next_id:=(r->'timer'->>'id')::uuid;
  perform private.process_active_timer(u, session, cutoff+interval '11 minutes');
  select count(*) into n from public.entertainment_spends where id in(timer_id,next_id);
  assert n=1, 'No double deduction';

  timer_id:=gen_random_uuid(); session:=gen_random_uuid(); cutoff:='2090-01-04 23:58:00+08';
  update public.active_timers set id=timer_id, session_id=session, kind='neutral', category='rollover-neutral',
    started_at=cutoff-interval '2 hours', score=0, is_running=true where user_id=u;
  r:=private.process_active_timer(u, session, cutoff);
  assert (r->'record'->>'duration_seconds')::integer=7200, 'Neutral duration';
  assert (r->'record'->>'points')::numeric=0 and (r->'record'->>'earned_minutes')::numeric=0, 'Neutral must not change balance';
  assert r->'record'->>'record_kind'='neutral' and r->'timer'->>'category'='rollover-neutral', 'Preserve neutral category';

  timer_id:=gen_random_uuid(); session:=gen_random_uuid(); cutoff:='2090-01-05 23:58:00+08';
  update public.active_timers set id=timer_id, session_id=session, kind='activity', category='rollover-catchup',
    started_at=cutoff-interval '4 hours', score=10, is_running=true where user_id=u;
  r:=private.process_active_timer(u, session, cutoff+interval '25 hours');
  assert (r->'timer'->>'started_at')::timestamptz=cutoff+interval '1 day', 'Catch up each missed boundary';
  assert exists(select 1 from public.goal_rewards where user_id=u and reward_type='daily'
    and period_key='2090-01-05' and awarded_at=cutoff), 'Catch-up daily reward uses original day';
  assert exists(select 1 from public.goal_rewards where user_id=u and reward_type='daily'
    and period_key='2090-01-06' and awarded_at=cutoff+interval '1 day'), 'Second missed day also earns its goal';

  assert not has_function_privilege('anon','public.sync_active_timer(uuid,numeric,boolean)','EXECUTE'), 'Anon must not settle';
  assert not has_schema_privilege('authenticated','private','USAGE'), 'Private helpers must not be client callable';
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  r := public.sync_active_timer();
  assert r->'timer'='null'::jsonb, 'Authenticated users must not see another timer';
end;
$$;
rollback;
select 'PASS: growth/play/neutral, UTC+8 cutoff, scores, daily goals, retries, catch-up and isolation; all test writes rolled back' as result;

begin;
do $$ begin
  perform set_config('request.jwt.claim.sub', (select id::text from auth.users order by created_at limit 1), true);
end $$;
set local role authenticated;
do $$
declare k text; sid uuid; r jsonb; saved jsonb;
begin
  update public.user_settings set entertainment_adjustment_percent=30 where user_id=auth.uid();
  for k in select unnest(array['activity','entertainment','neutral']) loop
    sid:=gen_random_uuid();
    update public.active_timers set id=gen_random_uuid(), session_id=sid, kind=k,
      category=case when k='entertainment' then null else 'rollover-auth-test' end,
      started_at=date_trunc('second',clock_timestamp())-interval '5 minutes', score=5, is_running=true
      where user_id=auth.uid();
    r:=public.sync_active_timer(sid,8.5,false);
    assert (r->'timer'->>'score')::numeric=8.5, 'Authenticated slider update must persist';
    r:=public.sync_active_timer(sid,8.5,true);
    assert r->'timer'='null'::jsonb, 'Authenticated finish must stop the session';
    saved:=coalesce(r->'record',r->'spend');
    assert saved is not null, 'Authenticated finish must return a record';
    assert (saved->>'duration_seconds')::integer>=300, 'Actual timer duration';
    if k='activity' then assert (saved->>'points')::numeric>1.4, 'Growth gets points';
    elsif k='entertainment' then
      assert (saved->>'minutes')::numeric<(saved->>'actual_minutes')::numeric, 'High enjoyment reduces deduction';
    else assert (saved->>'points')::numeric=0, 'Neutral has no points'; end if;
    r:=public.sync_active_timer(sid,8.5,true);
    assert coalesce(r->'record',r->'spend')=saved, 'Public finish retry is idempotent';
  end loop;
end $$;
rollback;
select 'PASS: all 3 authenticated timer flows, rating persistence and retry; all writes rolled back' as result;
