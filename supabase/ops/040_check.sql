-- Check for 040_match_content_exact.sql. One result row: expect
-- similarity_ok = true, one_row_each = true, finds_itself = true,
-- in_order = true. It searches with the newest item's own embedding.
with probe as materialized (
  select id, embedding from public.content where embedding is not null order by published_at desc nulls last limit 1
), found as materialized (
  select m.id, m.similarity, row_number() over () as n
  from probe, lateral public.match_content(probe.embedding, 20) m
)
select
  bool_and(similarity between -1.0001 and 1.0001) as similarity_ok,
  count(*) = count(distinct id) as one_row_each,
  bool_or(id = (select id from probe) and similarity > 0.999) as finds_itself,
  (select bool_and(a.similarity >= b.similarity) from found a join found b on b.n = a.n + 1) as in_order
from found;
