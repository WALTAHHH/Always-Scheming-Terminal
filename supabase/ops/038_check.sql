-- Check for 038_api_usage.sql. One result row: expect table_ok = true,
-- rls_ok = true, private_ok = true, counts_ok = true. The last one makes a
-- test count in its own bucket; the row is cleaned up with the others.
select
  to_regclass('public.api_usage') is not null as table_ok,
  (select relrowsecurity from pg_class where oid = 'public.api_usage'::regclass) as rls_ok,
  not has_function_privilege('anon', 'public.count_api_use(text, integer, integer)', 'execute')
    and not has_function_privilege('authenticated', 'public.count_api_use(text, integer, integer)', 'execute')
    and not has_table_privilege('anon', 'public.api_usage', 'select') as private_ok,
  (select allowed from public.count_api_use('check:038', 60, 1000)) as counts_ok;
