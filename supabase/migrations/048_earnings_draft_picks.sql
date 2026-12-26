-- 048: keep an admin's ticks, order and wording on an earnings draft (decision 056)
--
-- Adds earnings_comparisons.picks: what an admin has chosen and reworded so
-- far, null until they save something. `found` (the model's list) stays as it
-- was, and readers still get only published `changes`.
--
-- Run this BEFORE the app that saves picks goes live: without it the admin
-- card says to run it, and publishing waits. The app before that works with
-- either.
--
-- Matt runs this in the Supabase SQL Editor. It only adds a column, with the
-- table's own access rules. Idempotent.
-- Check: supabase/ops/048_check.sql. Rollback: supabase/ops/048_rollback.sql.

alter table public.earnings_comparisons
  add column if not exists picks jsonb check (jsonb_typeof(picks) = 'array');

-- The API learns about new columns when it reloads its copy of the schema.
notify pgrst, 'reload schema';
