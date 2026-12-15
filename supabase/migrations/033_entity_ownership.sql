-- 033: entity_ownership — who owns whom
--
-- Replaces the single entities.parent_id with one row per owner, so a company
-- can have several owners (Jagex: CVC Capital Partners and Haveli Investments)
-- and an owner can hold a minority stake (Tencent in Epic). See
-- docs/decisions/008-entity-ownership.md.
--
--   role       controlling  the parent; at most one current one per company
--              co-owner     shares control with other co-owners (Jagex)
--              minority     a stake without control
--   stake_pct  optional, 0 to 100
--   since, until  optional dates. A row with until set is history, not current.
--   source_url optional link to the deal announcement
--
-- What this file does, in one transaction:
--   1. creates the table (service role only, like the other entity tables
--      after 020: logged-in users may read, nobody else, no client writes)
--   2. copies every existing entities.parent_id into it as a controlling row
--   3. replaces admin_merge_entity() (031) so a merge also moves ownership rows
--
-- entities.parent_id is left in place for now so the code that is live while
-- this runs keeps working. The app stops reading it in the same PR; a later
-- migration drops it.
--
-- Matt runs this in the Supabase SQL Editor. Check: supabase/ops/033_check.sql.
-- Rollback: supabase/ops/033_rollback.sql.

begin;

create table if not exists public.entity_ownership (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.entities(id) on delete cascade,
  owned_id    uuid not null references public.entities(id) on delete cascade,
  role        text not null check (role in ('controlling', 'co-owner', 'minority')),
  stake_pct   numeric(5,2) check (stake_pct is null or (stake_pct > 0 and stake_pct <= 100)),
  since       date,
  until       date,
  source_url  text,
  created_at  timestamptz not null default now(),
  constraint entity_ownership_not_self check (owner_id <> owned_id),
  constraint entity_ownership_dates check (until is null or since is null or until >= since)
);

-- One current row per owner and company; history rows may repeat the pair.
create unique index if not exists entity_ownership_current_pair
  on public.entity_ownership (owner_id, owned_id) where until is null;
-- At most one current controlling owner per company.
create unique index if not exists entity_ownership_one_controlling
  on public.entity_ownership (owned_id) where role = 'controlling' and until is null;
create index if not exists entity_ownership_owned on public.entity_ownership (owned_id);
create index if not exists entity_ownership_owner on public.entity_ownership (owner_id);

alter table public.entity_ownership enable row level security;
drop policy if exists "entity_ownership_authenticated_read" on public.entity_ownership;
create policy "entity_ownership_authenticated_read" on public.entity_ownership
  for select to authenticated using (true);

-- 2. Existing parents become controlling owners.
insert into public.entity_ownership (owner_id, owned_id, role)
select e.parent_id, e.id, 'controlling'
  from public.entities e
 where e.parent_id is not null
   and e.parent_id <> e.id
   and not exists (
     select 1 from public.entity_ownership o
      where o.owned_id = e.id and o.role = 'controlling' and o.until is null
   );

-- 3. Merge moves ownership rows too. Same function as 031 plus the ownership
-- check and moves; it still re-points parent_id while that column exists.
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
  -- target would make an ownership loop. parent_id is no longer kept up to
  -- date, so it is not consulted.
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

  -- Children of the source now hang off the target; the target can't be its own parent.
  update entities set parent_id = p_target where parent_id = p_source and id <> p_target;
  get diagnostics v_children = row_count;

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
    'children_moved', v_children,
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

commit;
