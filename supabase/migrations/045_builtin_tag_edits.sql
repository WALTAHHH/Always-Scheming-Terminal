-- 045: built-in tags can be renamed, reworded or turned off in Admin > Tags
--
-- Built-in themes and categories stay in code (src/lib/tagger.ts), with their
-- keyword rules. An admin's change to one is a custom_tags row whose
-- `builtin` column holds the code name (decision 043):
--   slug     the name items carry now (the code name unless renamed)
--   meaning  what the AI tagger reads for it
--   status   'active', or 'off' when turned off (no rule or AI call gives it)
-- Added tags (decision 040) keep builtin = null.
--
-- admin_remove_custom_tag now turns a built-in tag off instead of deleting
-- its row, so the keyword rules know to stop giving it. It still takes the
-- value off every item. admin_rename_custom_tag is unchanged and already
-- works for these rows.
--
-- Needs 044. Matt runs this file in the Supabase SQL Editor. The app works
-- before it runs: built-in tags show in Admin > Tags but saving a change says
-- to run 045. Idempotent. Check: supabase/ops/045_check.sql. Rollback:
-- supabase/ops/045_rollback.sql.

alter table public.custom_tags add column if not exists builtin text
  check (builtin is null or builtin ~ '^[a-z0-9]+(-[a-z0-9]+)*$');

-- One row per built-in tag.
create unique index if not exists custom_tags_builtin_key
  on public.custom_tags (dimension, builtin) where builtin is not null;

alter table public.custom_tags drop constraint if exists custom_tags_status_check;
alter table public.custom_tags add constraint custom_tags_status_check
  check (status in ('active', 'dismissed', 'off'));

create or replace function public.admin_remove_custom_tag(p_id uuid)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_dim text;
  v_slug text;
  v_builtin text;
  v_items int;
begin
  select dimension, slug, builtin into v_dim, v_slug, v_builtin from custom_tags where id = p_id for update;
  if v_dim is null then
    raise exception 'custom tag % not found', p_id;
  end if;

  update content c
     set tags = jsonb_set(
       c.tags,
       array[v_dim],
       (select coalesce(jsonb_agg(x), '[]'::jsonb)
          from jsonb_array_elements_text(c.tags -> v_dim) x
         where x <> v_slug)
     )
   where jsonb_typeof(c.tags -> v_dim) = 'array'
     and c.tags -> v_dim ? v_slug;
  get diagnostics v_items = row_count;

  delete from content_tags where dimension = v_dim and value = v_slug;

  if v_builtin is null then
    delete from custom_tags where id = p_id;
  else
    update custom_tags set status = 'off', updated_at = now() where id = p_id;
  end if;

  return json_build_object('items', v_items);
end;
$$;

-- create or replace keeps grants, but restate them so this file stands alone.
revoke all on function public.admin_remove_custom_tag(uuid) from public;
revoke all on function public.admin_remove_custom_tag(uuid) from anon, authenticated;
grant execute on function public.admin_remove_custom_tag(uuid) to service_role;
