-- Non-destructive rollback: keep the numeric column so half-point history is
-- preserved, while restoring the previous broad score constraints.

begin;

alter table public.activity_records
  drop constraint if exists activity_records_focus_score_check;
alter table public.activity_records
  add constraint activity_records_focus_score_check
  check (focus_score >= 0 and focus_score <= 20)
  not valid;

alter table public.entertainment_spends
  drop constraint if exists entertainment_spends_enjoyment_score_check;
alter table public.entertainment_spends
  add constraint entertainment_spends_enjoyment_score_check
  check (enjoyment_score is null or (enjoyment_score >= 0 and enjoyment_score <= 10))
  not valid;

commit;

notify pgrst, 'reload schema';
