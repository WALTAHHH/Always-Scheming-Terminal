-- Rollback for 046_shutdown_signals.sql. Roll the app back first: the newer app
-- writes 'shutdown'. Those signals become 'platform_change', which is how
-- closures were typed before.
begin;
update public.signals set signal_type = 'platform_change' where signal_type = 'shutdown';
alter table public.signals drop constraint if exists signals_signal_type_check;
alter table public.signals add constraint signals_signal_type_check check (signal_type in (
  'acquisition', 'fundraising', 'earnings', 'layoffs', 'leadership',
  'product_launch', 'regulatory', 'platform_change', 'macro'
));
commit;
