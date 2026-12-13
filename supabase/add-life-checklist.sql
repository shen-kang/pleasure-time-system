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
