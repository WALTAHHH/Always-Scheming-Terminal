-- Check for 044_custom_tags.sql. Reads only. One result row: expect every
-- column true. An error saying the table "does not exist" means 044 has not run.
select
  (select relrowsecurity from pg_class where oid = 'public.custom_tags'::regclass)
    and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'custom_tags') as rls_ok,
  (select not bool_or(has_table_privilege(r, 'public.custom_tags', 'select, insert, update, delete'))
     from unnest(array['anon', 'authenticated']) r) as private_ok,
  has_table_privilege('service_role', 'public.custom_tags', 'select') as service_ok,
  (select not bool_or(has_function_privilege(r, f, 'execute'))
     from unnest(array['anon', 'authenticated']) r,
          unnest(array['public.admin_rename_custom_tag(uuid, text)', 'public.admin_remove_custom_tag(uuid)']) f) as functions_private_ok,
  has_function_privilege('service_role', 'public.admin_rename_custom_tag(uuid, text)', 'execute')
    and has_function_privilege('service_role', 'public.admin_remove_custom_tag(uuid)', 'execute') as functions_service_ok;
