-- Life Game System 3.0 Schema Migration
-- 1. Optional deadline_at for time-limited bounties in life_checklist_items
-- 2. Optional one-line review note on activity_records & entertainment_spends
-- 3. Narrow, authenticated-only RPC set_record_note so users can attach/edit notes without widening table UPDATE RLS

begin;

alter table public.life_checklist_items
  add column if not exists deadline_at timestamptz null;

alter table public.activity_records
  add column if not exists note text null;

alter table public.activity_records
  drop constraint if exists activity_records_note_length_check;
alter table public.activity_records
  add constraint activity_records_note_length_check
  check (note is null or length(note) <= 200);

alter table public.entertainment_spends
  add column if not exists note text null;

alter table public.entertainment_spends
  drop constraint if exists entertainment_spends_note_length_check;
alter table public.entertainment_spends
  add constraint entertainment_spends_note_length_check
  check (note is null or length(note) <= 200);

create or replace function public.set_record_note(
  p_kind text,
  p_record_id uuid,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_clean text := nullif(trim(coalesce(p_note, '')), '');
  v_updated boolean := false;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_kind not in ('activity', 'spend') then
    raise exception 'Unsupported record kind: %', p_kind using errcode = '22023';
  end if;
  if v_clean is not null and length(v_clean) > 200 then
    raise exception 'Note must be at most 200 characters' using errcode = '22023';
  end if;

  if p_kind = 'activity' then
    update public.activity_records
       set note = v_clean
     where id = p_record_id
       and user_id = v_user_id;
    v_updated := found;
  else
    update public.entertainment_spends
       set note = v_clean
     where id = p_record_id
       and user_id = v_user_id;
    v_updated := found;
  end if;

  return jsonb_build_object('updated', v_updated, 'note', v_clean);
end;
$$;

revoke all on function public.set_record_note(text, uuid, text) from public, anon;
grant execute on function public.set_record_note(text, uuid, text) to authenticated;

commit;
notify pgrst, 'reload schema';
