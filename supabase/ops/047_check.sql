-- Check for 047_short_search.sql. Reads only, takes up to a minute. One result
-- row. Expect missing = 0, stale = 0 and found = expected (300, or a few under).
-- It searches with 10 stories, and counts how many of the 30 closest the slow,
-- exact way finds that match_content finds too. search_ms is the average time.
with questions as materialized (
  select id, embedding from public.content where embedding is not null order by md5(id::text) limit 10
), exact as materialized (
  select q.id as question, e.id
  from questions q, lateral (
    select c.id from public.content c where c.embedding is not null
    order by (c.embedding <=> q.embedding) + 0 limit 30
  ) e
), started as materialized (
  select clock_timestamp() as at, n.expected from (select count(*)::int as expected from exact) n
), fast as materialized (
  select q.id as question, m.id
  -- The case only makes this wait for the clock above.
  from started, questions q, lateral public.match_content(q.embedding, case when started.expected >= 0 then 30 end) m
), ended as materialized (
  select clock_timestamp() as at, n.rows from (select count(*) as rows from fast) n
)
select
  (select count(*) from public.content c left join public.content_search s on s.content_id = c.id
    where c.embedding is not null and s.content_id is null) as missing,
  (select count(*) from public.content c join public.content_search s on s.content_id = c.id
    where c.embedding is null or c.published_at is distinct from s.published_at) as stale,
  (select expected from started) as expected,
  (select count(*) from exact join fast using (question, id)) as found,
  (select round(extract(epoch from (ended.at - started.at)) * 1000 / 10) from started, ended) as search_ms;
