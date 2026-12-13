create table if not exists public.activity_records (
  id uuid primary key,
  profile_id text not null,
  category text not null,
  hours integer not null check (hours >= 0 and hours <= 24),
  minutes integer not null check (minutes >= 0 and minutes <= 59),
  decimal_hours numeric(12, 6) not null,
  focus_score numeric(4, 1) not null
    check (focus_score >= 0 and focus_score <= 10 and mod(focus_score * 2, 1) = 0),
  points numeric(12, 4) not null,
  earned_minutes numeric(12, 4) not null,
  entertainment_minutes_per_point numeric(10, 4) not null default 4
    check (entertainment_minutes_per_point > 0 and entertainment_minutes_per_point <= 60),
  duration_seconds integer check (duration_seconds is null or duration_seconds > 0),
  record_kind text not null default 'growth' check (record_kind in ('growth', 'neutral')),
  created_at timestamptz not null default now()
);

-- Older installations limited activities to the five original categories.
-- Categories are user-managed now, so remove that obsolete restriction.
alter table public.activity_records
  drop constraint if exists activity_records_category_check;

alter table public.activity_records
  add column if not exists record_kind text not null default 'growth';
alter table public.activity_records
  drop constraint if exists activity_records_record_kind_check;
alter table public.activity_records
  add constraint activity_records_record_kind_check
  check (record_kind in ('growth', 'neutral'));

-- Growth efficiency uses a 0-10 scale in half-point steps. NOT VALID keeps
-- historical scores above 10 readable while enforcing the new scale on writes.
alter table public.activity_records
  drop constraint if exists activity_records_focus_score_check;
alter table public.activity_records
  alter column focus_score type numeric(4, 1) using focus_score::numeric;
alter table public.activity_records
  add constraint activity_records_focus_score_check
  check (focus_score >= 0 and focus_score <= 10 and mod(focus_score * 2, 1) = 0)
  not valid;

alter table public.activity_records
  add column if not exists entertainment_minutes_per_point numeric(10, 4);

alter table public.activity_records
  alter column entertainment_minutes_per_point type numeric(10, 4)
  using entertainment_minutes_per_point::numeric;
update public.activity_records
   set entertainment_minutes_per_point = case
     when points > 0 then round(earned_minutes / points, 2)
     else 4
   end
 where entertainment_minutes_per_point is null;
alter table public.activity_records
  alter column entertainment_minutes_per_point set default 4,
  alter column entertainment_minutes_per_point set not null;
alter table public.activity_records
  drop constraint if exists activity_records_reward_rate_check;
alter table public.activity_records
  add constraint activity_records_reward_rate_check
  check (entertainment_minutes_per_point > 0 and entertainment_minutes_per_point <= 60);

create table if not exists public.entertainment_spends (
  id uuid primary key,
  profile_id text not null,
  minutes numeric(12, 4) not null check (minutes >= 0 and minutes <= 2880),
  actual_minutes numeric(12, 4) check (actual_minutes is null or (actual_minutes > 0 and actual_minutes <= 1440)),
  enjoyment_score numeric(3, 1) check (
    enjoyment_score is null or (
      enjoyment_score >= 0 and enjoyment_score <= 10 and mod(enjoyment_score * 2, 1) = 0
    )
  ),
  adjustment_percent numeric(6, 2) check (adjustment_percent is null or (adjustment_percent >= -100 and adjustment_percent <= 100)),
  duration_seconds integer check (duration_seconds is null or duration_seconds > 0),
  created_at timestamptz not null default now()
);

alter table public.entertainment_spends
  add column if not exists actual_minutes numeric(12, 4),
  add column if not exists enjoyment_score numeric(3, 1),
  add column if not exists adjustment_percent numeric(6, 2);

alter table public.entertainment_spends
  drop constraint if exists entertainment_spends_minutes_check;
alter table public.entertainment_spends
  add constraint entertainment_spends_minutes_check
  check (minutes >= 0 and minutes <= 2880);

alter table public.entertainment_spends
  drop constraint if exists entertainment_spends_actual_minutes_check;
alter table public.entertainment_spends
  add constraint entertainment_spends_actual_minutes_check
  check (actual_minutes is null or (actual_minutes > 0 and actual_minutes <= 1440));

alter table public.entertainment_spends
  drop constraint if exists entertainment_spends_enjoyment_score_check;
alter table public.entertainment_spends
  add constraint entertainment_spends_enjoyment_score_check
  check (
    enjoyment_score is null or (
      enjoyment_score >= 0 and enjoyment_score <= 10 and mod(enjoyment_score * 2, 1) = 0
    )
  );

alter table public.entertainment_spends
  drop constraint if exists entertainment_spends_adjustment_percent_check;
alter table public.entertainment_spends
  add constraint entertainment_spends_adjustment_percent_check
  check (adjustment_percent is null or (adjustment_percent >= -100 and adjustment_percent <= 100));

create index if not exists activity_records_profile_created_idx
  on public.activity_records (profile_id, created_at desc);

create index if not exists entertainment_spends_profile_created_idx
  on public.entertainment_spends (profile_id, created_at desc);

alter table public.activity_records enable row level security;
alter table public.entertainment_spends enable row level security;

drop policy if exists "single user activity access" on public.activity_records;
drop policy if exists "single user spend access" on public.entertainment_spends;

-- Single-user version for this app.
-- The app writes the same NEXT_PUBLIC_APP_PROFILE_ID from Mac and iPhone.
-- For personal use this is the simplest setup; add Supabase Auth later if you want account-level privacy.
create policy "single user activity access"
  on public.activity_records for all
  using (true)
  with check (true);

create policy "single user spend access"
  on public.entertainment_spends for all
  using (true)
  with check (true);

do $$
begin
  alter publication supabase_realtime add table public.activity_records;
exception
  when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.entertainment_spends;
exception
  when duplicate_object then null;
end $$;
 -- ============================================================
 -- Add user_id column to existing tables (for auth-based isolation)
 -- ============================================================
 alter table public.activity_records add column if not exists user_id uuid references auth.users not null default auth.uid();
 alter table public.entertainment_spends add column if not exists user_id uuid references auth.users not null default auth.uid();
 
 -- ============================================================
 -- Create categories table (user-defined activity types)
 -- ============================================================
 create table if not exists public.categories (
   id uuid primary key default gen_random_uuid(),
   user_id uuid references auth.users not null default auth.uid(),
   name text not null,
   color text not null default '#0EA5A4',
   kind text not null default 'growth' check (kind in ('growth', 'neutral')),
   created_at timestamptz not null default now(),
   archived_at timestamptz,
   unique(user_id, name)
 );

 alter table public.categories
   add column if not exists kind text not null default 'growth';
 alter table public.categories
   drop constraint if exists categories_kind_check;
 alter table public.categories
   add constraint categories_kind_check
   check (kind in ('growth', 'neutral'));

 create table if not exists public.active_timers (
   id uuid primary key default gen_random_uuid(),
   user_id uuid not null unique references auth.users on delete cascade default auth.uid(),
   kind text not null check (kind in ('activity', 'entertainment', 'neutral')),
   category text,
   started_at timestamptz not null default now(),
   is_running boolean not null default true,
   created_at timestamptz not null default now(),
   check (
     (kind in ('activity', 'neutral') and category is not null and length(trim(category)) > 0)
     or (kind = 'entertainment' and category is null)
   )
 );

 alter table public.active_timers
   drop constraint if exists active_timers_kind_check;
 alter table public.active_timers
   add constraint active_timers_kind_check
   check (kind in ('activity', 'entertainment', 'neutral'));
 alter table public.active_timers
   drop constraint if exists active_timers_check;
 alter table public.active_timers
   drop constraint if exists active_timers_category_check;
 alter table public.active_timers
   add constraint active_timers_category_check
   check (
     (kind in ('activity', 'neutral') and category is not null and length(trim(category)) > 0)
     or (kind = 'entertainment' and category is null)
   );

 insert into public.categories (user_id, name, color, kind)
select auth_user.id, defaults.name, defaults.color, 'neutral'
from auth.users as auth_user
 cross join (values
   ('睡眠'::text, '#6366F1'::text),
   ('饮食'::text, '#F59E0B'::text)
 ) as defaults(name, color)
 on conflict (user_id, name) do nothing;

 create table if not exists public.user_settings (
   user_id uuid primary key references auth.users on delete cascade default auth.uid(),
   entertainment_minutes_per_point numeric(10, 4) not null default 4
     check (entertainment_minutes_per_point > 0 and entertainment_minutes_per_point <= 60),
   reward_rate_min numeric(8, 1) not null default 2
     check (reward_rate_min >= 0.1 and reward_rate_min <= 60),
   reward_rate_max numeric(8, 1) not null default 6
     check (reward_rate_max >= 0.1 and reward_rate_max <= 60),
   entertainment_adjustment_percent numeric(5, 1) not null default 30
     check (entertainment_adjustment_percent >= 0 and entertainment_adjustment_percent <= 100),
   estimated_growth_points_per_hour numeric(6, 1) not null default 12
     check (estimated_growth_points_per_hour >= 0.1 and estimated_growth_points_per_hour <= 100),
   time_interest_annual_rate numeric(6, 1) not null default 36.5
     check (time_interest_annual_rate >= 0 and time_interest_annual_rate <= 10000),
   theme text not null default 'dark' check (theme in ('dark', 'light')),
   sound_enabled boolean not null default true,
   updated_at timestamptz not null default now()
 );

 alter table public.user_settings
   add column if not exists reward_rate_min numeric(8, 1) not null default 2,
   add column if not exists reward_rate_max numeric(8, 1) not null default 6,
   add column if not exists entertainment_adjustment_percent numeric(5, 1) not null default 30,
   add column if not exists estimated_growth_points_per_hour numeric(6, 1) not null default 12,
   add column if not exists time_interest_annual_rate numeric(6, 1) not null default 36.5;

 alter table public.user_settings
   alter column time_interest_annual_rate set default 36.5;

 alter table public.user_settings
   drop constraint if exists user_settings_entertainment_adjustment_percent_check;
 alter table public.user_settings
   add constraint user_settings_entertainment_adjustment_percent_check
   check (entertainment_adjustment_percent >= 0 and entertainment_adjustment_percent <= 100);

 alter table public.user_settings
   drop constraint if exists user_settings_estimated_growth_points_per_hour_check;
 alter table public.user_settings
   add constraint user_settings_estimated_growth_points_per_hour_check
   check (estimated_growth_points_per_hour >= 0.1 and estimated_growth_points_per_hour <= 100);

 alter table public.user_settings
   drop constraint if exists user_settings_time_interest_annual_rate_check;
 alter table public.user_settings
   add constraint user_settings_time_interest_annual_rate_check
   check (time_interest_annual_rate >= 0 and time_interest_annual_rate <= 10000);

 alter table public.user_settings
   drop constraint if exists user_settings_reward_rate_min_check;
 alter table public.user_settings
   add constraint user_settings_reward_rate_min_check
   check (reward_rate_min >= 0.1 and reward_rate_min <= 60);
 alter table public.user_settings
   drop constraint if exists user_settings_reward_rate_max_check;
 alter table public.user_settings
   add constraint user_settings_reward_rate_max_check
   check (reward_rate_max >= 0.1 and reward_rate_max <= 60);

 alter table public.user_settings
   drop constraint if exists user_settings_reward_rate_range_check;
 alter table public.user_settings
   add constraint user_settings_reward_rate_range_check
   check (reward_rate_min <= reward_rate_max);

 create table if not exists public.goal_rewards (
   id uuid primary key default gen_random_uuid(),
   user_id uuid not null references auth.users on delete cascade default auth.uid(),
   reward_type text not null check (reward_type in ('daily', 'rolling7', 'rolling30', 'rolling90', 'rolling365')),
   window_days integer not null check (window_days in (1, 7, 30, 90, 365)),
   target_points numeric(12, 4) not null check (target_points > 0),
   bonus_rate numeric(6, 4) not null check (bonus_rate > 0 and bonus_rate <= 1),
   bonus_points numeric(12, 4) not null check (bonus_points > 0),
   entertainment_minutes_per_point numeric(10, 4) not null check (entertainment_minutes_per_point > 0),
   earned_minutes numeric(14, 4) not null check (earned_minutes > 0),
   period_key text not null,
   awarded_at timestamptz not null default now(),
   unique (user_id, reward_type, period_key)
 );

 create table if not exists public.time_interest_rate_history (
   id uuid primary key default gen_random_uuid(),
   user_id uuid not null references auth.users on delete cascade default auth.uid(),
   annual_rate_percent numeric(6, 1) not null
     check (annual_rate_percent >= 0 and annual_rate_percent <= 10000),
   effective_at timestamptz not null default now(),
   created_at timestamptz not null default now()
 );

 create index if not exists time_interest_rate_history_user_effective_idx
   on public.time_interest_rate_history (user_id, effective_at asc);

 create or replace function public.record_time_interest_rate_change()
 returns trigger
 language plpgsql
 security definer
 set search_path = ''
 as $$
 begin
   if tg_op = 'INSERT' then
     insert into public.time_interest_rate_history (user_id, annual_rate_percent, effective_at)
     values (new.user_id, new.time_interest_annual_rate, pg_catalog.clock_timestamp());
   elsif old.time_interest_annual_rate is distinct from new.time_interest_annual_rate then
     insert into public.time_interest_rate_history (user_id, annual_rate_percent, effective_at)
     values (new.user_id, new.time_interest_annual_rate, pg_catalog.clock_timestamp());
   end if;
   return new;
 end;
 $$;

 drop trigger if exists user_settings_record_time_interest_rate on public.user_settings;
 create trigger user_settings_record_time_interest_rate
 after insert or update on public.user_settings
 for each row execute function public.record_time_interest_rate_change();

 insert into public.time_interest_rate_history (user_id, annual_rate_percent, effective_at)
 select settings.user_id, settings.time_interest_annual_rate, pg_catalog.clock_timestamp()
   from public.user_settings as settings
  where not exists (
    select 1
      from public.time_interest_rate_history as history
     where history.user_id = settings.user_id
  );

 alter table public.goal_rewards
   alter column entertainment_minutes_per_point type numeric(10, 4)
   using entertainment_minutes_per_point::numeric;

 create index if not exists goal_rewards_user_type_awarded_idx
   on public.goal_rewards (user_id, reward_type, awarded_at desc);
 
 -- ============================================================
 -- Drop old single-user policies
 -- ============================================================
 drop policy if exists "single user activity access" on public.activity_records;
 drop policy if exists "single user spend access" on public.entertainment_spends;
 
 -- ============================================================
 -- New RLS policies for activity_records (auth-based)
 -- ============================================================
 drop policy if exists "Users can read own activity records" on public.activity_records;
 drop policy if exists "Users can insert own activity records" on public.activity_records;
 drop policy if exists "Users can delete own activity records" on public.activity_records;

 create policy "Users can read own activity records"
   on public.activity_records for select
   using (auth.uid() = user_id);
 
 create policy "Users can insert own activity records"
   on public.activity_records for insert
   with check (auth.uid() = user_id);
 
 create policy "Users can delete own activity records"
   on public.activity_records for delete
   using (auth.uid() = user_id);
 
 -- ============================================================
 -- New RLS policies for entertainment_spends (auth-based)
 -- ============================================================
 drop policy if exists "Users can read own spends" on public.entertainment_spends;
 drop policy if exists "Users can insert own spends" on public.entertainment_spends;
 drop policy if exists "Users can delete own spends" on public.entertainment_spends;

 create policy "Users can read own spends"
   on public.entertainment_spends for select
   using (auth.uid() = user_id);
 
 create policy "Users can insert own spends"
   on public.entertainment_spends for insert
   with check (auth.uid() = user_id);

 create policy "Users can delete own spends"
   on public.entertainment_spends for delete
   using (auth.uid() = user_id);
 
 -- ============================================================
 -- RLS policies for categories
 -- ============================================================
 alter table public.categories enable row level security;
 alter table public.active_timers enable row level security;
 alter table public.user_settings enable row level security;
 alter table public.goal_rewards enable row level security;
 alter table public.time_interest_rate_history enable row level security;

 revoke all on table public.time_interest_rate_history from anon;
 grant select, insert on table public.time_interest_rate_history to authenticated;

 drop policy if exists "Users can read own categories" on public.categories;
 drop policy if exists "Users can insert own categories" on public.categories;
 drop policy if exists "Users can update own categories" on public.categories;
 drop policy if exists "Users can delete own categories" on public.categories;
 
 create policy "Users can read own categories"
   on public.categories for select
   using (auth.uid() = user_id);
 
 create policy "Users can insert own categories"
   on public.categories for insert
   with check (auth.uid() = user_id);
 
 create policy "Users can update own categories"
   on public.categories for update
   using (auth.uid() = user_id);
 
 create policy "Users can delete own categories"
   on public.categories for delete
   using (auth.uid() = user_id);

 drop policy if exists "Users can read own active timer" on public.active_timers;
 drop policy if exists "Users can insert own active timer" on public.active_timers;
 drop policy if exists "Users can update own active timer" on public.active_timers;
 drop policy if exists "Users can delete own active timer" on public.active_timers;

 create policy "Users can read own active timer"
   on public.active_timers for select using (auth.uid() = user_id);
 create policy "Users can insert own active timer"
   on public.active_timers for insert with check (auth.uid() = user_id);
 create policy "Users can update own active timer"
   on public.active_timers for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
 create policy "Users can delete own active timer"
   on public.active_timers for delete using (auth.uid() = user_id);

 drop policy if exists "Users can read own settings" on public.user_settings;
 drop policy if exists "Users can insert own settings" on public.user_settings;
 drop policy if exists "Users can update own settings" on public.user_settings;

 create policy "Users can read own settings"
   on public.user_settings for select using (auth.uid() = user_id);
 create policy "Users can insert own settings"
   on public.user_settings for insert with check (auth.uid() = user_id);
 create policy "Users can update own settings"
   on public.user_settings for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

 drop policy if exists "Users can read own time interest rates" on public.time_interest_rate_history;
 drop policy if exists "Users can insert own time interest rates" on public.time_interest_rate_history;

 create policy "Users can read own time interest rates"
   on public.time_interest_rate_history for select using (auth.uid() = user_id);
 create policy "Users can insert own time interest rates"
   on public.time_interest_rate_history for insert with check (auth.uid() = user_id);

 drop policy if exists "Users can read own goal rewards" on public.goal_rewards;

 create policy "Users can read own goal rewards"
   on public.goal_rewards for select using (auth.uid() = user_id);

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

      v_can_claim := v_last_awarded_at is null
        or (v_last_awarded_at at time zone 'Asia/Shanghai')::date < v_today;
      v_period_key := v_today::text;
    else
      v_window_started_at :=
        (v_today - (v_goal.window_days - 1))::timestamp at time zone 'Asia/Shanghai';

      -- A rolling reward starts a fresh round immediately after it is awarded.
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
   if jsonb_typeof(p_rewards) <> 'array' or jsonb_array_length(p_rewards) > 10000 then
     raise exception 'Invalid rewards backup' using errcode = '22023';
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
       (v_reward->>'id')::uuid, v_user_id, v_reward->>'reward_type',
       (v_reward->>'window_days')::integer, (v_reward->>'target_points')::numeric,
       (v_reward->>'bonus_rate')::numeric, (v_reward->>'bonus_points')::numeric,
       (v_reward->>'entertainment_minutes_per_point')::numeric,
       (v_reward->>'earned_minutes')::numeric, v_reward->>'period_key',
       (v_reward->>'awarded_at')::timestamptz
     ) on conflict do nothing;
     get diagnostics v_inserted = row_count;
     v_total := v_total + v_inserted;
   end loop;
   return v_total;
 end;
 $$;

 revoke all on function public.restore_goal_rewards(jsonb) from public, anon;
 grant execute on function public.restore_goal_rewards(jsonb) to authenticated;
 
 -- ============================================================
 -- Enable realtime for categories
 -- ============================================================
 do $$
 begin
   alter publication supabase_realtime add table public.categories;
 exception
   when duplicate_object then null;
 end $$;

 do $$
 begin
   alter publication supabase_realtime add table public.active_timers;
 exception
   when duplicate_object then null;
 end $$;

 do $$
 begin
   alter publication supabase_realtime add table public.user_settings;
 exception
   when duplicate_object then null;
 end $$;

 do $$
 begin
   alter publication supabase_realtime add table public.goal_rewards;
 exception
   when duplicate_object then null;
 end $$;
 
 -- ============================================================
 -- Grant table access to anon and authenticated roles
 -- ============================================================
 grant usage on schema public to anon, authenticated;
 grant all on all tables in schema public to anon, authenticated;
 grant all on all sequences in schema public to anon, authenticated;
 revoke insert, update, delete on public.goal_rewards from anon, authenticated;
 grant select on public.goal_rewards to authenticated;

begin;

create table if not exists public.life_checklist_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  category text not null check (category in ('shopping', 'micro', 'focus', 'joy')),
  title text not null check (length(trim(title)) between 1 and 200),
  next_step text not null default '' check (length(next_step) <= 500),
  notes text not null default '' check (length(notes) <= 2000),
  completed_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists life_checklist_user_created_idx
  on public.life_checklist_items (user_id, created_at desc, id);

alter table public.life_checklist_items enable row level security;
revoke all on public.life_checklist_items from anon, authenticated;
grant select, insert, update on public.life_checklist_items to authenticated;

drop policy if exists checklist_select_own on public.life_checklist_items;
drop policy if exists checklist_insert_own on public.life_checklist_items;
drop policy if exists checklist_update_own on public.life_checklist_items;
create policy checklist_select_own on public.life_checklist_items for select to authenticated
  using ((select auth.uid()) = user_id);
create policy checklist_insert_own on public.life_checklist_items for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy checklist_update_own on public.life_checklist_items for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create or replace function public.touch_life_checklist_item()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
drop trigger if exists life_checklist_updated_at on public.life_checklist_items;
create trigger life_checklist_updated_at before update on public.life_checklist_items
  for each row execute function public.touch_life_checklist_item();

commit;
notify pgrst, 'reload schema';


 notify pgrst, 'reload schema';

-- Checklist manual ordering.
begin;

alter table public.life_checklist_items
  add column if not exists sort_order bigint
  check (sort_order between 0 and 9007199254740991);

create or replace function public.touch_life_checklist_item()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.category is distinct from old.category then
    new.sort_order := null;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create or replace function public.reorder_life_checklist(
  p_category text,
  p_expected_ids uuid[],
  p_ordered_ids uuid[]
)
returns setof public.life_checklist_items
language plpgsql security invoker set search_path = '' as $$
declare
  current_ids uuid[];
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_category is null or p_category not in ('micro', 'focus', 'joy', 'shopping')
    or p_expected_ids is null or p_ordered_ids is null then
    raise exception 'Invalid checklist order' using errcode = '22023';
  end if;

  -- Serialize reorders with edits and completion changes in this category.
  perform id from public.life_checklist_items
    where user_id = auth.uid() and category = p_category
    order by id for update;

  select coalesce(array_agg(id order by sort_order asc nulls last, created_at, id), '{}'::uuid[])
    into current_ids from public.life_checklist_items
    where user_id = auth.uid() and category = p_category
      and completed_at is null and deleted_at is null;

  if current_ids is distinct from p_expected_ids then
    raise exception 'CHECKLIST_ORDER_CONFLICT' using errcode = '40001';
  end if;
  if cardinality(p_ordered_ids) <> cardinality(current_ids)
    or (select count(distinct id) from unnest(p_ordered_ids) as requested(id)) <> cardinality(current_ids)
    or exists (select 1 from unnest(p_ordered_ids) as requested(id) where not (id = any(current_ids))) then
    raise exception 'Invalid checklist order' using errcode = '22023';
  end if;

  update public.life_checklist_items as item
    set sort_order = ordered.position
    from unnest(p_ordered_ids) with ordinality as ordered(id, position)
    where item.id = ordered.id and item.user_id = auth.uid() and item.category = p_category
      and item.sort_order is distinct from ordered.position;

  return query select item.* from public.life_checklist_items as item
    where item.user_id = auth.uid() and item.category = p_category
      and item.completed_at is null and item.deleted_at is null
    order by item.sort_order asc nulls last, item.created_at, item.id;
end;
$$;

revoke all on function public.reorder_life_checklist(text, uuid[], uuid[]) from public, anon;
grant execute on function public.reorder_life_checklist(text, uuid[], uuid[]) to authenticated;

commit;
notify pgrst, 'reload schema';

-- Daily timer rollover (UTC+8 23:58).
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
