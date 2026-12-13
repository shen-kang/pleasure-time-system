-- Run only after removing neutral timers, records, and categories.
-- The guards deliberately stop rollback while neutral data still exists.

begin;

do $$
begin
  if exists (select 1 from public.active_timers where kind = 'neutral') then
    raise exception 'Cannot rollback: neutral timers still exist';
  end if;
  if exists (select 1 from public.activity_records where record_kind = 'neutral') then
    raise exception 'Cannot rollback: neutral activity records still exist';
  end if;
  if exists (select 1 from public.categories where kind = 'neutral') then
    raise exception 'Cannot rollback: neutral categories still exist';
  end if;
end $$;

alter table public.active_timers
  drop constraint if exists active_timers_category_check;
alter table public.active_timers
  drop constraint if exists active_timers_kind_check;
alter table public.active_timers
  add constraint active_timers_kind_check
  check (kind in ('activity', 'entertainment'));
alter table public.active_timers
  add constraint active_timers_category_check
  check (
    (kind = 'activity' and category is not null and length(trim(category)) > 0)
    or (kind = 'entertainment' and category is null)
  );

alter table public.activity_records
  drop constraint if exists activity_records_record_kind_check;
alter table public.activity_records
  drop column if exists record_kind;

alter table public.categories
  drop constraint if exists categories_kind_check;
alter table public.categories
  drop column if exists kind;

commit;

notify pgrst, 'reload schema';
