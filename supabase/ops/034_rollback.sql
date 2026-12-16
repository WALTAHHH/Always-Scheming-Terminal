-- Undo 034_rescale_alert_levels.sql. Note: a user who picked Balanced or Broad
-- after 034 ran is also moved back, which is what the old code expects.
begin;

alter table public.user_preferences
  alter column watchlist_min_score set default 0.75;

update public.user_preferences set watchlist_min_score = 0.75 where watchlist_min_score = 0.65;
update public.user_preferences set watchlist_min_score = 0.50 where watchlist_min_score = 0.45;

commit;
