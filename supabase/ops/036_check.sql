-- Check for 036_saved_filters.sql. Run in the Supabase SQL Editor after 036.
-- Every query should return what its comment says.

-- 1. The table exists with its six columns: expect 6 rows.
select column_name, data_type
  from information_schema.columns
 where table_schema = 'public' and table_name = 'saved_filters'
 order by ordinal_position;

-- 2. Row-level security is on: expect true.
select relrowsecurity from pg_class where oid = 'public.saved_filters'::regclass;

-- 3. No policies, so only the service role can read it: expect 0 rows.
select policyname from pg_policies where schemaname = 'public' and tablename = 'saved_filters';

-- 4. anon and authenticated hold no privileges: expect 0 rows.
select grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'saved_filters'
   and grantee in ('anon', 'authenticated');

-- 5. The per-person name index exists: expect 1 row.
select indexname from pg_indexes
 where schemaname = 'public' and tablename = 'saved_filters'
   and indexname = 'saved_filters_user_name_key';
