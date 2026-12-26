-- Check for 046_shutdown_signals.sql. Reads only. One result row.
-- Expect allowed = true and other_rules = 0. maybe_closures lists stored
-- signals that may be about a closure, to be retyped by id after a person or
-- Claude has read them.
select
  (select pg_get_constraintdef(oid) like '%''shutdown''%' from pg_constraint
    where conrelid = 'public.signals'::regclass and conname = 'signals_signal_type_check') as allowed,
  (select count(*) from pg_constraint
    where conrelid = 'public.signals'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%signal_type%' and pg_get_constraintdef(oid) not like '%''shutdown''%') as other_rules,
  (select string_agg(format('%s | %s | %s | %s', s.id, s.signal_type, c.title, s.summary), E'\n' order by s.created_at desc)
    from public.signals s join public.content c on c.id = s.content_id
    where s.signal_type in ('platform_change', 'product_launch')
      and (c.title || ' ' || s.summary) ~* '\m(shut(s|ting|ters?|tered)?( down)?|shutdown|clos(e|es|ed|ing|ure)|sunset(s|ting)?|ceas(e|es|ing)|discontinu\w+|end(s|ing)? (of )?(service|support)|offline|delist\w*)\M'
  ) as maybe_closures;
