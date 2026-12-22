-- 040: match_content finds the closest items, one row each, with their similarity
--
-- The search behind briefs (/api/v1/brief, MCP ast_brief). Decision 024.
-- Three faults in the version from 016:
--   * It used an approximate index that checks about 1 of its 100 lists and
--     drops items outside date_from afterwards, so it missed most of the
--     closest items in a short date range. This version compares every item
--     in range, which takes tens of milliseconds at this table's size.
--   * An item with two signals came back twice. This returns the item once,
--     with its highest-scoring signal.
--   * It did not return the similarity, so the app read each embedding again.
--
-- Same name and arguments, one more returned column, so the app works before
-- and after. The index idx_content_embedding stays; nothing else changes.
--
-- Matt runs this in the Supabase SQL Editor. Idempotent.
-- Check: supabase/ops/040_check.sql. Rollback: supabase/ops/040_rollback.sql.

begin;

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

commit;
