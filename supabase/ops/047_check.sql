-- Check for 047_short_search.sql. Reads only, takes up to a minute. One result
-- row. Expect app_access = true, trigger_on = true, missing = 0, stale = 0 and
-- found at least 295 of expected (300). It searches with 10 stories, and counts how many of the 30 closest the slow,
-- exact way finds that match_content finds too. search_ms is the average time.
with questions as materialized (
  -- subvector copies the numbers, so they are not read again for every story,
  -- which the app does not do either.
  select id, subvector(embedding, 1, 1536) as embedding
  from public.content where embedding is not null order by md5(id::text) limit 10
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
  has_table_privilege('service_role', 'public.content_search', 'select')
    and has_table_privilege('service_role', 'public.content_search', 'insert')
    and has_table_privilege('service_role', 'public.content_search', 'update')
    and has_table_privilege('service_role', 'public.content_search', 'delete') as app_access,
  exists (select 1 from pg_trigger where tgrelid = 'public.content'::regclass
    and tgname = 'content_search_sync' and tgenabled = 'O') as trigger_on,
  (select count(*) from public.content c left join public.content_search s on s.content_id = c.id
    where c.embedding is not null and s.content_id is null) as missing,
  (select count(*) from public.content c join public.content_search s on s.content_id = c.id
    where c.embedding is null or c.published_at is distinct from s.published_at
      or s.short is distinct from subvector(c.embedding, 1, 512)) as stale,
  (select expected from started) as expected,
  (select count(*) from exact join fast using (question, id)) as found,
  (select round(extract(epoch from (ended.at - started.at)) * 1000 / 10) from started, ended) as search_ms;
