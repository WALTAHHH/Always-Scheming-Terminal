-- Check for 035_drop_entity_parent_id.sql. Run in the Supabase SQL Editor
-- after 035. Every query should return what its comment says.

-- 1. The column is gone: expect 0 rows.
select column_name
  from information_schema.columns
 where table_schema = 'public' and table_name = 'entities' and column_name = 'parent_id';

-- 2. admin_merge_entity no longer mentions parent_id: expect false.
select position('parent_id' in pg_get_functiondef('public.admin_merge_entity(uuid, uuid)'::regprocedure)) > 0
  as still_mentions_parent_id;

-- 3. Only the service role may run it: expect one row, service_role.
select grantee
  from information_schema.routine_privileges
 where routine_schema = 'public' and routine_name = 'admin_merge_entity'
   and privilege_type = 'EXECUTE'
   and grantee not in ('postgres', 'supabase_admin');

-- 4. Ownership is intact: Twitch's and Scopely's parents (from the old
-- parent_id) are still controlling owners. Expect 2 rows.
select owned.canonical_name as company, owner.canonical_name as parent
  from public.entity_ownership o
  join public.entities owned on owned.id = o.owned_id
  join public.entities owner on owner.id = o.owner_id
 where o.role = 'controlling' and o.until is null
   and owned.canonical_name in ('Twitch', 'Scopely');
