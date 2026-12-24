-- Check for 041_earnings_comparisons.sql. Reads only. One result row: expect
-- rls_ok, private_ok and service_ok all true. An error saying the table "does
-- not exist" means 041 has not run.
select
  (select relrowsecurity from pg_class where oid = 'public.earnings_comparisons'::regclass)
    and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'earnings_comparisons') as rls_ok,
  (select not bool_or(has_table_privilege(r, 'public.earnings_comparisons', 'select, insert, update, delete'))
     from unnest(array['anon', 'authenticated']) r) as private_ok,
  has_table_privilege('service_role', 'public.earnings_comparisons', 'select') as service_ok;
