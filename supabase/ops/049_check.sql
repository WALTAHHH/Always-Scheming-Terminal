-- Check for 049_fold_tags.sql. Reads only. One result row: expect every
-- column true.
select
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'custom_tags' and column_name = 'merged_into') as merged_into_ok,
  to_regprocedure('public.admin_fold_custom_tag(uuid, uuid, text)') is not null as fold_function_ok,
  (select not bool_or(has_function_privilege(r, 'public.admin_fold_custom_tag(uuid, uuid, text)', 'execute'))
     from unnest(array['anon', 'authenticated']) r) as function_private_ok,
  has_function_privilege('service_role', 'public.admin_fold_custom_tag(uuid, uuid, text)', 'execute') as function_service_ok;
