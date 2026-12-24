-- Rollback for 041_earnings_comparisons.sql. Deletes every draft and every
-- published comparison. The drawer goes back to the comparisons in code.
drop table if exists public.earnings_comparisons;
