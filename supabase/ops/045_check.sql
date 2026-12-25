-- Check for 045_builtin_tag_edits.sql. Reads only. One result row: expect
-- every column true.
select
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'custom_tags' and column_name = 'builtin') as builtin_column_ok,
  exists (select 1 from pg_indexes
           where schemaname = 'public' and tablename = 'custom_tags' and indexname = 'custom_tags_builtin_key') as builtin_unique_ok,
  pg_get_constraintdef((select oid from pg_constraint where conname = 'custom_tags_status_check'
                         and conrelid = 'public.custom_tags'::regclass)) like '%off%' as status_off_ok,
  pg_get_functiondef('public.admin_remove_custom_tag(uuid)'::regprocedure) like '%v_builtin%' as remove_function_ok,
  (select not bool_or(has_function_privilege(r, 'public.admin_remove_custom_tag(uuid)', 'execute'))
     from unnest(array['anon', 'authenticated']) r) as function_private_ok,
  has_function_privilege('service_role', 'public.admin_remove_custom_tag(uuid)', 'execute') as function_service_ok;
