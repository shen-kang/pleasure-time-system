-- Adds user-managed neutral time categories without changing existing rewards.
-- Existing categories and records remain growth data by default.

begin;

alter table public.categories
  add column if not exists kind text not null default 'growth';

alter table public.categories
  drop constraint if exists categories_kind_check;
alter table public.categories
  add constraint categories_kind_check
  check (kind in ('growth', 'neutral'));

alter table public.activity_records
  add column if not exists record_kind text not null default 'growth';

alter table public.activity_records
  drop constraint if exists activity_records_record_kind_check;
alter table public.activity_records
  add constraint activity_records_record_kind_check
  check (record_kind in ('growth', 'neutral'));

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

commit;

notify pgrst, 'reload schema';
