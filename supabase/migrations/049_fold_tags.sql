-- 049: fold one tag into another in Admin > Tags
--
-- admin_fold_custom_tag(p_from, p_into, p_meaning) moves every item from one
-- tag to another of the same type in one transaction, and remembers where the
-- old tag went in custom_tags.merged_into (decision 062):
--   a built-in tag   status 'off', merged_into set: keyword rules that still
--                    produce its code name give the other tag instead
--   an added tag, or status 'dismissed', merged_into set: the name is never
--   a dismissed one  suggested again
-- The API reads merged_into too, so the old name still works as a filter.
-- merged_into is a row id, so it follows a later rename of the target.
-- Saved filters that name the old tag are changed to the new one.
-- p_meaning, when given, becomes the target's meaning.
--
-- Needs 044 and 045. Matt runs this file in the Supabase SQL Editor. The app
-- works before it runs: folding says to run 049, the rest is unchanged.
-- Idempotent. Check: supabase/ops/049_check.sql. Rollback:
-- supabase/ops/049_rollback.sql.

alter table public.custom_tags add column if not exists merged_into uuid
  references public.custom_tags(id) on delete set null;

create or replace function public.admin_fold_custom_tag(p_from uuid, p_into uuid, p_meaning text default null)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_from custom_tags%rowtype;
  v_into custom_tags%rowtype;
  v_key text;
  v_items int;
begin
  if p_from = p_into then
    raise exception 'a tag cannot be folded into itself';
  end if;
  -- Locked in id order, so two folds at once cannot block each other.
  perform 1 from custom_tags where id in (p_from, p_into) order by id for update;
  select * into v_from from custom_tags where id = p_from;
  select * into v_into from custom_tags where id = p_into;
  if v_from.id is null or v_into.id is null then
    raise exception 'custom tag not found';
  end if;
  if v_from.dimension <> v_into.dimension then
    raise exception 'both tags must be themes or both categories';
  end if;
  if v_into.status <> 'active' then
    raise exception 'the tag to fold into is not in use';
  end if;

  update content c
     set tags = jsonb_set(
       c.tags,
       array[v_from.dimension],
       (select coalesce(jsonb_agg(distinct case when x = v_from.slug then v_into.slug else x end), '[]'::jsonb)
          from jsonb_array_elements_text(c.tags -> v_from.dimension) x)
     )
   where jsonb_typeof(c.tags -> v_from.dimension) = 'array'
     and c.tags -> v_from.dimension ? v_from.slug;
  get diagnostics v_items = row_count;

  -- An item that has both tags keeps one row.
  delete from content_tags a
   where a.dimension = v_from.dimension and a.value = v_from.slug
     and exists (select 1 from content_tags b
                  where b.content_id = a.content_id and b.dimension = v_from.dimension and b.value = v_into.slug);
  update content_tags set value = v_into.slug where dimension = v_from.dimension and value = v_from.slug;

  v_key := case v_from.dimension when 'theme' then 'themes' else 'categories' end;
  update saved_filters f
     set filters = jsonb_set(
       f.filters,
       array[v_key],
       (select coalesce(jsonb_agg(distinct case when x = v_from.slug then v_into.slug else x end), '[]'::jsonb)
          from jsonb_array_elements_text(f.filters -> v_key) x)
     ),
     updated_at = now()
   where jsonb_typeof(f.filters -> v_key) = 'array'
     and f.filters -> v_key ? v_from.slug;

  -- Tags folded into this one earlier now point at the new target.
  update custom_tags set merged_into = p_into, updated_at = now() where merged_into = p_from;
  update custom_tags
     set status = case when builtin is null then 'dismissed' else 'off' end,
         merged_into = p_into,
         updated_at = now()
   where id = p_from;
  if p_meaning is not null then
    update custom_tags set meaning = p_meaning, updated_at = now() where id = p_into;
  end if;

  return json_build_object('items', v_items);
end;
$$;

revoke all on function public.admin_fold_custom_tag(uuid, uuid, text) from public;
revoke all on function public.admin_fold_custom_tag(uuid, uuid, text) from anon, authenticated;
grant execute on function public.admin_fold_custom_tag(uuid, uuid, text) to service_role;

notify pgrst, 'reload schema';
