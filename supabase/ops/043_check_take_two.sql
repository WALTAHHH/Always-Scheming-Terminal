select
  (select count(*) from public.entity_aliases a join public.entities e on e.id = a.entity_id where a.alias in ('Zynga', '2K Games') and e.canonical_name = 'Take-Two Interactive') = 2 as aliases_ok,
  (select count(*) from public.content_tags where dimension = 'company' and value in ('Zynga', '2K Games') and entity_id is not null) as stories_linked,
  (select count(*) from public.content_tags where dimension = 'company' and value in ('Zynga', '2K Games') and entity_id is null) as stories_left_expect_0;
