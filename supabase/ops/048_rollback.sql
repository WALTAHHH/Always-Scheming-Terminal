-- Rollback for 048_earnings_draft_picks.sql. Roll the app back first. Deletes
-- saved ticks and wording on drafts. Published changes are not touched.
alter table public.earnings_comparisons drop column if exists picks;
notify pgrst, 'reload schema';
