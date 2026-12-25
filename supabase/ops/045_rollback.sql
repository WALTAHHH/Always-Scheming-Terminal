-- Rollback for 045_builtin_tag_edits.sql. Forgets every change to a built-in
-- tag: they go back to their code names and wording, and turned-off ones come
-- back for new items. Items keep whatever names they carry now, so rename a
-- built-in tag back in Admin > Tags first if items should follow.
delete from public.custom_tags where builtin is not null;
drop index if exists public.custom_tags_builtin_key;
alter table public.custom_tags drop constraint if exists custom_tags_status_check;
alter table public.custom_tags add constraint custom_tags_status_check
  check (status in ('active', 'dismissed'));
alter table public.custom_tags drop column if exists builtin;
-- Back to 044's remove function (deletes the row).
create or replace function public.admin_remove_custom_tag(p_id uuid)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_dim text;
  v_slug text;
  v_items int;
begin
  select dimension, slug into v_dim, v_slug from custom_tags where id = p_id for update;
  if v_dim is null then
    raise exception 'custom tag % not found', p_id;
  end if;
  update content c
     set tags = jsonb_set(c.tags, array[v_dim],
       (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements_text(c.tags -> v_dim) x where x <> v_slug))
   where jsonb_typeof(c.tags -> v_dim) = 'array' and c.tags -> v_dim ? v_slug;
  get diagnostics v_items = row_count;
  delete from content_tags where dimension = v_dim and value = v_slug;
  delete from custom_tags where id = p_id;
  return json_build_object('items', v_items);
end;
$$;
revoke all on function public.admin_remove_custom_tag(uuid) from public;
revoke all on function public.admin_remove_custom_tag(uuid) from anon, authenticated;
grant execute on function public.admin_remove_custom_tag(uuid) to service_role;
