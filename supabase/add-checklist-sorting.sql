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
