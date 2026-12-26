-- Rollback for 047_short_search.sql: puts back match_content from 040 and
-- removes the small table. The app works with either version.
begin;
set local lock_timeout = '5s';
drop function if exists public.match_content(vector, integer, timestamptz, text);

create function public.match_content(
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
  with nearest as materialized (
    select c.id, c.title, c.body, c.url, c.published_at,
           (c.embedding <=> query_embedding) as distance
    from content c
    where c.embedding is not null
      and (date_from is null or c.published_at >= date_from)
      and (entity_value is null or exists (
        select 1 from content_tags ct
        where ct.content_id = c.id and ct.dimension = 'company' and ct.value = entity_value
      ))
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
drop trigger if exists content_search_sync on public.content;
drop function if exists public.sync_content_search();
drop table if exists public.content_search;
commit;
