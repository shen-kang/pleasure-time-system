-- Non-destructive rollback: future entertainment records use their true duration
-- while existing rated records keep their original charged minutes and remain deletable.

update public.user_settings
   set entertainment_adjustment_percent = 0,
       updated_at = now();

notify pgrst, 'reload schema';
