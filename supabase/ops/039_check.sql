-- Check for 039_mcp_connections.sql. Reads only. One result row: expect
-- tables_ok, rls_ok, private_ok, functions_ok and answers_ok all true. An
-- error saying something "does not exist" means 039 has not run.
with t(name) as (values ('mcp_connections'), ('mcp_auth_codes'), ('mcp_tokens')),
f as (
  select oid from pg_proc
  where pronamespace = 'public'::regnamespace
    and proname in ('mcp_account_allowed', 'mcp_store_tokens', 'mcp_exchange_code', 'mcp_refresh', 'mcp_check_access')
)
select
  (select count(*) = 3 from t join pg_class c on c.oid = to_regclass('public.' || t.name)) as tables_ok,
  (select bool_and(c.relrowsecurity) from t join pg_class c on c.oid = to_regclass('public.' || t.name)) as rls_ok,
  (select not bool_or(has_table_privilege(r, 'public.' || t.name, 'select, insert, update, delete'))
     from t, unnest(array['anon', 'authenticated']) r)
    and (select not bool_or(has_function_privilege(r, f.oid, 'execute'))
     from f, unnest(array['anon', 'authenticated']) r) as private_ok,
  (select count(*) = 5 and bool_and(has_function_privilege('service_role', oid, 'execute')) from f) as functions_ok,
  not public.mcp_account_allowed(gen_random_uuid(), false) as answers_ok;
