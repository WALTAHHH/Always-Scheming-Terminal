-- Check for 046_shutdown_signals.sql. Reads only. One result row.
-- Expect allowed = true, other_rules = 0 and left_over = 0. shutdowns lists
-- the stories that now have the type.
select
  (select pg_get_constraintdef(oid) like '%''shutdown''%' from pg_constraint
    where conrelid = 'public.signals'::regclass and conname = 'signals_signal_type_check') as allowed,
  (select count(*) from pg_constraint
    where conrelid = 'public.signals'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%signal_type%' and pg_get_constraintdef(oid) not like '%''shutdown''%') as other_rules,
  (select count(*) from public.signals s join public.content c on c.id = s.content_id
    where s.signal_type in ('platform_change', 'product_launch')
      and (c.title || ' ' || s.summary) ~* '\m(shut(s|ting)? down|shutdown|ceas(e|es|ing) operations)\M') as left_over,
  (select string_agg(c.title, ' | ' order by s.created_at desc) from public.signals s join public.content c on c.id = s.content_id
    where s.signal_type = 'shutdown') as shutdowns;
