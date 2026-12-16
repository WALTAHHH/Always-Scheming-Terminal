-- 035: drop entities.parent_id
--
-- 033 moved ownership into entity_ownership and copied every parent_id into it
-- as a controlling row (decision 008). The app stopped reading parent_id in
-- the same PR as this file, so nothing reads or writes the column any more.
--
-- What this file does, in one transaction:
--   1. replaces admin_merge_entity() (033) with the same function minus the
--      line that re-pointed children's parent_id, and minus 'children_moved'
--      in its result (nothing read it). Owned companies still move through
--      entity_ownership, as in 033.
--   2. drops entities.parent_id, and with it its foreign key.
--
-- Run this only AFTER the PR that adds it is merged and deployed: the code on
-- main before that PR still selects parent_id in /api/v1/entities.
--
-- Postgres refuses the drop if a view depends on the column (no CASCADE here),
-- so a failure leaves everything as it was.
--
-- Matt runs this in the Supabase SQL Editor. Check: supabase/ops/035_check.sql.
-- Rollback: supabase/ops/035_rollback.sql (run it before 033_rollback.sql,
-- which still expects the column).

begin;

-- 1. Merge without parent_id.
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
  v_owners int;
  v_holdings int;
  v_dup record;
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

  -- Refuse when the source is the target's parent, grandparent, and so on
  -- (current controlling rows in entity_ownership): moving its holdings to the
  -- target would make an ownership loop.
  if exists (
    with recursive ancestors(id, depth) as (
      select owner_id, 1 from entity_ownership
       where owned_id = p_target and role = 'controlling' and until is null
      union all
      select o.owner_id, a.depth + 1
        from entity_ownership o join ancestors a on o.owned_id = a.id
       where o.role = 'controlling' and o.until is null and a.depth < 50
    )
    select 1 from ancestors where id = p_source and depth > 1
  ) then
    raise exception 'The entity you are merging is a parent of the target''s parent. Merge the other way round, or end that ownership first.'
      using errcode = '22023';
  end if;

  -- Ownership (033): a company can have only one current controlling owner.
  -- Refuse when source and target each have a different one.
  if exists (
    select 1
      from entity_ownership s
      join entity_ownership t
        on t.owned_id = p_target and t.role = 'controlling' and t.until is null
     where s.owned_id = p_source and s.role = 'controlling' and s.until is null
       and s.owner_id <> t.owner_id and s.owner_id <> p_target
       and t.owner_id <> p_source
  ) then
    raise exception 'Both entities have a different controlling owner. End one of those ownerships first.'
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

  -- Ownership (033). Drop rows that would make the target own itself, and the
  -- source's current rows that the target already has with the same company;
  -- then the rest move to the target.
  delete from entity_ownership
   where (owner_id = p_source and owned_id = p_target)
      or (owner_id = p_target and owned_id = p_source);
  -- Where source and target both have a current row with the same company,
  -- keep the target's row but give it the stronger role of the two (parent
  -- over co-owner over minority), so a merge never loses a parent link.
  for v_dup in
    select s.id as s_id, t.id as t_id, s.role as s_role, s.stake_pct as s_stake
      from entity_ownership s
      join entity_ownership t
        on t.until is null
       and ((s.owned_id = p_source and t.owned_id = p_target and t.owner_id = s.owner_id)
         or (s.owner_id = p_source and t.owner_id = p_target and t.owned_id = s.owned_id))
     where s.until is null
  loop
    delete from entity_ownership where id = v_dup.s_id;
    update entity_ownership
       set role = case
             when array_position(array['minority','co-owner','controlling'], v_dup.s_role)
                > array_position(array['minority','co-owner','controlling'], role)
             then v_dup.s_role else role end,
           stake_pct = coalesce(stake_pct, v_dup.s_stake)
     where id = v_dup.t_id;
  end loop;
  -- Ownership loops (A owns B owns A) are not prevented here or in the admin
  -- route: cross-holdings exist. Anything that walks ownership upward must
  -- keep a depth limit, as the check above does.
  update entity_ownership set owned_id = p_target where owned_id = p_source;
  get diagnostics v_owners = row_count;
  update entity_ownership set owner_id = p_target where owner_id = p_source;
  get diagnostics v_holdings = row_count;

  delete from entities where id = p_source;

  return json_build_object(
    'source', v_source_name,
    'target', v_target_name,
    'aliases_moved', v_aliases,
    'tags_moved', v_tags,
    'follows_moved', v_watches,
    'follows_merged', v_watch_dupes,
    'alerts_moved', v_alerts,
    'owners_moved', v_owners,
    'holdings_moved', v_holdings
  );
end;
$$;

-- Only the service role may run it. Functions are executable by PUBLIC by
-- default, and this one deletes an entity, so take that away explicitly.
revoke all on function public.admin_merge_entity(uuid, uuid) from public;
revoke all on function public.admin_merge_entity(uuid, uuid) from anon, authenticated;
grant execute on function public.admin_merge_entity(uuid, uuid) to service_role;

-- 2. The column itself.
alter table public.entities drop column if exists parent_id;

commit;
