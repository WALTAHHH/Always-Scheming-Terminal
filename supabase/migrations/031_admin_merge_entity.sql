-- 031: admin_merge_entity(source, target)
--
-- Folds one entity into another, for an entity that should have been an alias
-- (e.g. "Scopely Explore" → Scopely). Runs as one transaction, so it either
-- fully happens or not at all. Called only by POST /api/admin/entities/merge
-- (service role, after requireAdmin).
--
-- What moves to the target:
--   * every alias of the source (its canonical alias becomes a 'common' alias,
--     so the source's name keeps resolving, now to the target)
--   * the source's name itself, as an alias, if it had no canonical alias row
--   * content_tags.entity_id
--   * watchlists (a user who already follows the target keeps one follow)
--   * alert_events.entity_id
--   * child entities whose parent was the source
-- Then the source entity row is deleted. The source's ticker, public flag and
-- segment are not copied; the target keeps its own.
--
-- Refused (nothing changes) when the two are the same entity, either one is
-- missing, or the source is an ancestor of the target (a parent loop).
--
-- Matt runs this file in the Supabase SQL Editor. Until it exists, the merge
-- route returns an error and nothing changes. Rollback: drop the function
-- (it holds no data): drop function if exists public.admin_merge_entity(uuid, uuid);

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
