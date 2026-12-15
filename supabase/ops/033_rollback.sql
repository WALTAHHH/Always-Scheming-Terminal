-- Rollback for 033_entity_ownership.sql. Run in the Supabase SQL Editor.
-- Puts admin_merge_entity() back as 031 had it, then drops the ownership
-- table and every row in it. entities.parent_id was never changed by 033, so
-- the old parents are still there.
--
-- Ownership rows added through the admin page after 033 are lost. To keep a
-- copy first:  select * from public.entity_ownership;  and export the result.

begin;

create or replace function public.admin_merge_entity(p_source uuid, p_target uuid)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_source_name text;
  v_target_name text;
  v_aliases int;
  v_tags int;
  v_watch_dupes int;
  v_watches int;
  v_alerts int;
  v_children int;
begin
  if p_source is null or p_target is null or p_source = p_target then
    raise exception 'Pick two different entities' using errcode = '22023';
  end if;

  -- Lock both rows in one statement, in id order, so two merges running at
  -- the same time can't deadlock each other.
  perform 1 from entities where id in (p_source, p_target) order by id for update;
  select canonical_name into v_source_name from entities where id = p_source;
  select canonical_name into v_target_name from entities where id = p_target;
  if v_source_name is null or v_target_name is null then
    raise exception 'Entity not found' using errcode = 'P0002';
  end if;

  -- Refuse when the source is the target's parent, grandparent, and so on:
  -- moving its children to the target would make a parent loop.
  if exists (
    with recursive ancestors(id, depth) as (
      select parent_id, 1 from entities where id = p_target and parent_id is not null
      union all
      select e.parent_id, a.depth + 1
        from entities e join ancestors a on e.id = a.id
       where e.parent_id is not null and a.depth < 50
    )
    select 1 from ancestors where id = p_source
  ) then
    raise exception 'The entity you are merging is a parent of the target. Merge the other way round, or change the parent first.'
      using errcode = '22023';
  end if;

  -- Aliases: canonical becomes common on the target.
  update entity_aliases
     set entity_id = p_target,
         alias_type = case when alias_type = 'canonical' then 'common' else alias_type end
   where entity_id = p_source;
  get diagnostics v_aliases = row_count;

  -- Make sure the source's own name resolves to the target from now on.
  insert into entity_aliases (entity_id, alias, alias_type)
  values (p_target, v_source_name, 'common')
  on conflict (alias) do nothing;

  update content_tags set entity_id = p_target where entity_id = p_source;
  get diagnostics v_tags = row_count;

  -- Follows: drop the source follow where the user already follows the target.
  delete from watchlists w
   where w.entity_id = p_source
     and exists (select 1 from watchlists t where t.user_id = w.user_id and t.entity_id = p_target);
  get diagnostics v_watch_dupes = row_count;
  update watchlists set entity_id = p_target where entity_id = p_source;
  get diagnostics v_watches = row_count;

  update alert_events set entity_id = p_target where entity_id = p_source;
  get diagnostics v_alerts = row_count;

  -- Children of the source now hang off the target; the target can't be its own parent.
  update entities set parent_id = p_target where parent_id = p_source and id <> p_target;
  get diagnostics v_children = row_count;

  delete from entities where id = p_source;

  return json_build_object(
    'source', v_source_name,
    'target', v_target_name,
    'aliases_moved', v_aliases,
    'tags_moved', v_tags,
    'follows_moved', v_watches,
    'follows_merged', v_watch_dupes,
    'alerts_moved', v_alerts,
    'children_moved', v_children
  );
end;
$$;

-- Only the service role may run it. Functions are executable by PUBLIC by
-- default, and this one deletes an entity, so take that away explicitly.
revoke all on function public.admin_merge_entity(uuid, uuid) from public;
revoke all on function public.admin_merge_entity(uuid, uuid) from anon, authenticated;
grant execute on function public.admin_merge_entity(uuid, uuid) to service_role;

drop table if exists public.entity_ownership;

commit;
