-- 034: rescale the email alert levels to the rubric-v2 relevance scores
-- (decision 010). New scores run lower (preview average about 40, was 62), so
-- the old Balanced (0.75) and Broad (0.50) levels would rarely fire.
--
--   Top signals only  0.90 -> 0.90 (unchanged)
--   Balanced          0.75 -> 0.65 (also the column default)
--   Broad             0.50 -> 0.45
--
-- Users on a custom value (any other number) are left alone.
-- Run right after the scoring-switch PR merges. Rollback: supabase/ops/034_rollback.sql.

begin;

alter table public.user_preferences
  alter column watchlist_min_score set default 0.65;

update public.user_preferences set watchlist_min_score = 0.65 where watchlist_min_score = 0.75;
update public.user_preferences set watchlist_min_score = 0.45 where watchlist_min_score = 0.50;

commit;

-- Check: how many users are on each level now.
select watchlist_min_score, count(*) as users
  from public.user_preferences
 group by watchlist_min_score
 order by watchlist_min_score desc;
