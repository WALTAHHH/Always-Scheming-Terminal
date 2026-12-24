-- 044: custom_tags, admin_rename_custom_tag, admin_remove_custom_tag
--
-- Themes and categories an admin adds in Admin > Tags (decision 033). The
-- built-in tags stay in code (src/lib/tagger.ts). Each row is one tag: an
-- 'active' row is used by the tagger, the feed filters, the items API and
-- MCP; a 'dismissed' row is a suggestion the admin turned down, kept so the
-- suggester does not propose it again.
--
-- Access: service role only, like saved_filters (036). Row-level security is
-- on with no policy, so the public key reads nothing. The app reaches it only
-- through /api/admin/custom-tags (requireAdmin) and the server-side tagger.
--
-- The two functions change a tag on every item in one transaction:
--   admin_rename_custom_tag(id, new_slug): renames the row and the value in
--     content.tags and content_tags.
--   admin_remove_custom_tag(id): removes the value from every item and deletes
--     the row. A dismissed row has no items, so this only forgets it.
--
-- Matt runs this file in the Supabase SQL Editor. The app works before it
-- runs: Admin > Tags says the table is missing and ingest tags as before.
-- Idempotent. Check: supabase/ops/044_check.sql. Rollback:
-- supabase/ops/044_rollback.sql.

create table if not exists public.custom_tags (
  id          uuid primary key default gen_random_uuid(),
  dimension   text not null check (dimension in ('theme', 'category')),
  slug        text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 2 and 40),
  meaning     text not null check (length(btrim(meaning)) between 5 and 300),
  status      text not null default 'active' check (status in ('active', 'dismissed')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (dimension, slug)
);

alter table public.custom_tags enable row level security;
revoke all on table public.custom_tags from anon, authenticated;
grant all on table public.custom_tags to service_role;

create or replace function public.admin_rename_custom_tag(p_id uuid, p_slug text)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_dim text;
  v_old text;
  v_items int;
begin
  select dimension, slug into v_dim, v_old from custom_tags where id = p_id for update;
  if v_dim is null then
    raise exception 'custom tag % not found', p_id;
  end if;
  if v_old = p_slug then
    return json_build_object('items', 0);
  end if;

  -- The unique (dimension, slug) constraint refuses a name already in use.
  update custom_tags set slug = p_slug, updated_at = now() where id = p_id;

  update content c
     set tags = jsonb_set(
       c.tags,
       array[v_dim],
       (select coalesce(jsonb_agg(distinct case when x = v_old then p_slug else x end), '[]'::jsonb)
          from jsonb_array_elements_text(c.tags -> v_dim) x)
     )
   where jsonb_typeof(c.tags -> v_dim) = 'array'
     and c.tags -> v_dim ? v_old;
  get diagnostics v_items = row_count;

  -- An item that somehow has both values keeps one row.
  delete from content_tags a
   where a.dimension = v_dim and a.value = v_old
     and exists (select 1 from content_tags b
                  where b.content_id = a.content_id and b.dimension = v_dim and b.value = p_slug);
  update content_tags set value = p_slug where dimension = v_dim and value = v_old;

  return json_build_object('items', v_items);
end;
$$;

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
  delete from custom_tags where id = p_id;

  return json_build_object('items', v_items);
end;
$$;

-- Only the service role may run them. Functions are executable by PUBLIC by
-- default, and these change every item, so take that away explicitly.
revoke all on function public.admin_rename_custom_tag(uuid, text) from public;
revoke all on function public.admin_rename_custom_tag(uuid, text) from anon, authenticated;
grant execute on function public.admin_rename_custom_tag(uuid, text) to service_role;
revoke all on function public.admin_remove_custom_tag(uuid) from public;
revoke all on function public.admin_remove_custom_tag(uuid) from anon, authenticated;
grant execute on function public.admin_remove_custom_tag(uuid) to service_role;
