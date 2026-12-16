-- Rollback for 035_drop_entity_parent_id.sql. Run in the Supabase SQL Editor.
-- Puts entities.parent_id back and fills it from the current controlling
-- owners in entity_ownership, which is where 033 copied the old values.
--
-- admin_merge_entity() is left as 035 has it: it works without parent_id, and
-- the app no longer reads the column. Run this before 033_rollback.sql if you
-- ever need to undo 033 as well; that file expects the column to exist.

begin;

alter table public.entities
  add column if not exists parent_id uuid references public.entities(id) on delete set null;

update public.entities e
   set parent_id = o.owner_id
  from public.entity_ownership o
 where o.owned_id = e.id
   and o.role = 'controlling'
   and o.until is null
   and e.parent_id is null;

commit;
