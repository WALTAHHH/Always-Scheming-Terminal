-- Read-only checks after running 033_entity_ownership.sql.

-- 1. Every parent_id was copied: expect 0 rows. Only meaningful straight
--    after the migration; once an admin ends or removes a copied parent, that
--    company shows up here, and that is fine.
select e.canonical_name as company, p.canonical_name as parent
  from public.entities e
  join public.entities p on p.id = e.parent_id
 where not exists (
   select 1 from public.entity_ownership o
    where o.owned_id = e.id and o.owner_id = e.parent_id
 );

-- 2. What the table holds now, readable.
select owned.canonical_name as company, owner.canonical_name as owner,
       o.role, o.stake_pct, o.since, o.until
  from public.entity_ownership o
  join public.entities owned on owned.id = o.owned_id
  join public.entities owner on owner.id = o.owner_id
 order by owned.canonical_name, o.role, owner.canonical_name;

-- 3. The merge function knows about ownership: expect true.
select pg_get_functiondef('public.admin_merge_entity(uuid, uuid)'::regprocedure)
       like '%entity_ownership%' as merge_moves_ownership;
