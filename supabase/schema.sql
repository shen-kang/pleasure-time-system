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
  entertainment_minutes_per_point numeric(8, 2) not null default 4
    check (entertainment_minutes_per_point > 0 and entertainment_minutes_per_point <= 60),
  duration_seconds integer check (duration_seconds is null or duration_seconds > 0),
  created_at timestamptz not null default now()
);

-- Older installations limited activities to the five original categories.
-- Categories are user-managed now, so remove that obsolete restriction.
alter table public.activity_records
  drop constraint if exists activity_records_category_check;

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
  add column if not exists entertainment_minutes_per_point numeric(8, 2);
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
   created_at timestamptz not null default now(),
   archived_at timestamptz,
   unique(user_id, name)
 );

 create table if not exists public.active_timers (
   id uuid primary key default gen_random_uuid(),
   user_id uuid not null unique references auth.users on delete cascade default auth.uid(),
   kind text not null check (kind in ('activity', 'entertainment')),
   category text,
   started_at timestamptz not null default now(),
   is_running boolean not null default true,
   created_at timestamptz not null default now(),
   check (
     (kind = 'activity' and category is not null and length(trim(category)) > 0)
     or (kind = 'entertainment' and category is null)
   )
 );

 create table if not exists public.user_settings (
   user_id uuid primary key references auth.users on delete cascade default auth.uid(),
   entertainment_minutes_per_point numeric(8, 2) not null default 4
     check (entertainment_minutes_per_point > 0 and entertainment_minutes_per_point <= 60),
   reward_rate_min numeric(8, 1) not null default 2
     check (reward_rate_min >= 0.1 and reward_rate_min <= 60),
   reward_rate_max numeric(8, 1) not null default 6
     check (reward_rate_max >= 0.1 and reward_rate_max <= 60),
   entertainment_adjustment_percent numeric(5, 1) not null default 30
     check (entertainment_adjustment_percent >= 0 and entertainment_adjustment_percent <= 100),
   theme text not null default 'dark' check (theme in ('dark', 'light')),
   sound_enabled boolean not null default true,
   updated_at timestamptz not null default now()
 );

 alter table public.user_settings
   add column if not exists reward_rate_min numeric(8, 1) not null default 2,
   add column if not exists reward_rate_max numeric(8, 1) not null default 6,
   add column if not exists entertainment_adjustment_percent numeric(5, 1) not null default 30;

 alter table public.user_settings
   drop constraint if exists user_settings_entertainment_adjustment_percent_check;
 alter table public.user_settings
   add constraint user_settings_entertainment_adjustment_percent_check
   check (entertainment_adjustment_percent >= 0 and entertainment_adjustment_percent <= 100);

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
   reward_type text not null check (reward_type in ('daily', 'rolling7', 'rolling30', 'rolling365')),
   window_days integer not null check (window_days in (1, 7, 30, 365)),
   target_points numeric(12, 4) not null check (target_points > 0),
   bonus_rate numeric(6, 4) not null check (bonus_rate > 0 and bonus_rate <= 1),
   bonus_points numeric(12, 4) not null check (bonus_points > 0),
   entertainment_minutes_per_point numeric(8, 2) not null check (entertainment_minutes_per_point > 0),
   earned_minutes numeric(14, 4) not null check (earned_minutes > 0),
   period_key text not null,
   awarded_at timestamptz not null default now(),
   unique (user_id, reward_type, period_key)
 );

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
  v_reward_rate numeric(8, 1);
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
         ('daily'::text, 1, 80::numeric, 0.25::numeric),
         ('rolling7'::text, 7, 560::numeric, 0.20::numeric),
         ('rolling30'::text, 30, 2400::numeric, 0.15::numeric),
         ('rolling365'::text, 365, 29200::numeric, 0.10::numeric)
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
        || pg_catalog.to_char(v_now at time zone 'UTC', 'YYYYMMDDHH24MISSUS');
    end if;

    if v_current_points >= v_goal.target_points and v_can_claim then
       v_reward_rate := v_reward_rate_min
         + floor(pg_catalog.random() * (((v_reward_rate_max - v_reward_rate_min) * 10)::integer + 1))::integer / 10.0;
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

 notify pgrst, 'reload schema';
