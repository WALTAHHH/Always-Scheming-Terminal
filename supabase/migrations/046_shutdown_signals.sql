-- 046: a signal type for games and services that close down (decision 053)
--
-- * Lets signals.signal_type be 'shutdown'.
-- * Retypes stored signals about a closure, now 'platform_change' or (before
--   decision 035) 'product_launch'. The words are the ones company watch
--   already labels "shut down" (src/lib/company-watch.ts).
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

update public.signals s
set signal_type = 'shutdown'
from public.content c
where c.id = s.content_id
  and s.signal_type in ('platform_change', 'product_launch')
  and (c.title || ' ' || s.summary) ~* '\m(shut(s|ting)? down|shutdown|ceas(e|es|ing) operations)\M';

commit;
