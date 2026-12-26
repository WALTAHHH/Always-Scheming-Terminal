-- 046: a signal type for games and services that close down (decision 053)
--
-- Lets signals.signal_type be 'shutdown'. Changes no rows: stored closures are
-- retyped afterwards by id, from the list in the check, because words alone
-- also match "shuts down rumours" or "government shutdown".
--
-- Run this BEFORE the app that writes 'shutdown' goes live: without it the
-- database refuses those signals. The app before that works with either.
--
-- Matt runs this in the Supabase SQL Editor. Idempotent.
-- Check: supabase/ops/046_check.sql. Rollback: supabase/ops/046_rollback.sql.

begin;

alter table public.signals drop constraint if exists signals_signal_type_check;
alter table public.signals add constraint signals_signal_type_check check (signal_type in (
  'acquisition', 'fundraising', 'earnings', 'layoffs', 'leadership',
  'product_launch', 'regulatory', 'platform_change', 'shutdown', 'macro'
));

commit;
