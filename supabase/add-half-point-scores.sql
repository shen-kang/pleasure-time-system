-- Adds half-point scoring without changing existing records.
-- This transition constraint keeps the currently deployed 0-20 integer UI
-- working until the new 0-10 UI is deployed.

begin;

alter table public.activity_records
  drop constraint if exists activity_records_focus_score_check;

alter table public.activity_records
  alter column focus_score type numeric(4, 1) using focus_score::numeric;

alter table public.activity_records
  add constraint activity_records_focus_score_check
  check (
    focus_score >= 0
    and focus_score <= 20
    and mod(focus_score * 2, 1) = 0
    and (focus_score <= 10 or focus_score = trunc(focus_score))
  )
  not valid;

alter table public.entertainment_spends
  drop constraint if exists entertainment_spends_enjoyment_score_check;

alter table public.entertainment_spends
  add constraint entertainment_spends_enjoyment_score_check
  check (
    enjoyment_score is null or (
      enjoyment_score >= 0
      and enjoyment_score <= 10
      and mod(enjoyment_score * 2, 1) = 0
    )
  )
  not valid;

commit;

notify pgrst, 'reload schema';
