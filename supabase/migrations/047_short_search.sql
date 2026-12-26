-- 047: faster story search for briefs (decision 055)
--
-- match_content compared the question with every story's full 1,536-number
-- embedding: 1.9 s on average over 13,372 stories (2026-12-26), 7.7 s at worst,
-- against an 8 s limit. It now compares every story's first 512 numbers, kept
-- in a small table of their own, and then ranks the closest few hundred with
-- the full embedding. Same name, arguments and columns, so the app works
-- before and after.
--
-- A trigger keeps the small table in step with content. Stories cannot be
-- added while this runs (a few seconds), and on a second run they cannot be
-- read either. Do not run it from 08:00 to 09:00 UTC, while the daily jobs run.
-- If it stops with a lock timeout, nothing has changed: run it again.
--
-- Matt runs this in the Supabase SQL Editor. Idempotent.
-- Check: supabase/ops/047_check.sql. Rollback: supabase/ops/047_rollback.sql.

begin;
set local lock_timeout = '5s';

create table if not exists public.content_search (
  content_id uuid primary key references public.content(id) on delete cascade,
  published_at timestamptz,
  short vector(512) not null
);
-- Keeps the numbers in the row itself, which is most of the speed: at 2 KB
-- they would otherwise be stored apart and fetched one by one.
alter table public.content_search alter column short set storage plain;
alter table public.content_search enable row level security;
revoke all on table public.content_search from anon, authenticated;
-- Searches and the trigger run as the app's role.
grant select, insert, update, delete on table public.content_search to service_role;

create or replace function public.sync_content_search()
returns trigger
language plpgsql
as $$
begin
  if new.embedding is null then
    delete from content_search where content_id = new.id;
  else
    insert into content_search (content_id, published_at, short)
    values (new.id, new.published_at, subvector(new.embedding, 1, 512))
    on conflict (content_id) do update set published_at = excluded.published_at, short = excluded.short;
  end if;
  return null;
end;
$$;

drop trigger if exists content_search_sync on public.content;
create trigger content_search_sync
  after insert or update of embedding, published_at on public.content
  for each row execute function public.sync_content_search();

insert into public.content_search (content_id, published_at, short)
select id, published_at, subvector(embedding, 1, 512)
from public.content where embedding is not null
on conflict (content_id) do update set published_at = excluded.published_at, short = excluded.short;

create or replace function public.match_content(
  query_embedding vector(1536),
  match_limit integer default 5,
  date_from timestamptz default null,
  entity_value text default null
)
returns table (
  id uuid,
  title text,
  body text,
  url text,
  published_at timestamptz,
  signal_type text,
  summary text,
  similarity double precision
)
language sql
stable
as $$
  with candidates as materialized (
    select cs.content_id
    from content_search cs
    where (date_from is null or cs.published_at >= date_from)
      and (entity_value is null or exists (
        select 1 from content_tags ct
        where ct.content_id = cs.content_id and ct.dimension = 'company' and ct.value = entity_value
      ))
    order by cs.short <=> subvector(query_embedding, 1, 512)
    -- On live stories the 30 closest were all within the first 273 (decision 055).
    limit greatest(500, match_limit * 10)
  ),
  nearest as materialized (
    select c.id, c.title, c.body, c.url, c.published_at,
           (c.embedding <=> query_embedding) as distance
    from candidates
    join content c on c.id = candidates.content_id
    -- "+ 0" keeps the planner off the approximate index.
    order by (c.embedding <=> query_embedding) + 0
    limit match_limit
  )
  select n.id, n.title, n.body, n.url, n.published_at, s.signal_type, s.summary, 1 - n.distance
  from nearest n
  left join lateral (
    select signal_type, summary from signals
    where content_id = n.id
    order by investment_relevance_score desc nulls last, created_at desc
    limit 1
  ) s on true
  order by n.distance;
$$;

commit;

analyze public.content_search;
