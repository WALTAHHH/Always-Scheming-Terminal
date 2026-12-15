-- 032 rollback: removes exactly the tags that 032_backfill_feed_tags.sql added,
-- using the list it saved in public.ops_032_tag_backfill. Run as one block.
begin;

update content c
set tags = jsonb_set(c.tags, '{category}', (c.tags -> 'category') - r.vals)
from (select content_id, array_agg(value) as vals
      from public.ops_032_tag_backfill where dimension = 'category' group by 1) r
where c.id = r.content_id and jsonb_typeof(c.tags -> 'category') = 'array';

update content c
set tags = jsonb_set(c.tags, '{platform}', (c.tags -> 'platform') - r.vals)
from (select content_id, array_agg(value) as vals
      from public.ops_032_tag_backfill where dimension = 'platform' group by 1) r
where c.id = r.content_id and jsonb_typeof(c.tags -> 'platform') = 'array';

update content c
set tags = jsonb_set(c.tags, '{theme}', (c.tags -> 'theme') - r.vals)
from (select content_id, array_agg(value) as vals
      from public.ops_032_tag_backfill where dimension = 'theme' group by 1) r
where c.id = r.content_id and jsonb_typeof(c.tags -> 'theme') = 'array';

update content c
set tags = jsonb_set(c.tags, '{company}', (c.tags -> 'company') - r.vals)
from (select content_id, array_agg(value) as vals
      from public.ops_032_tag_backfill where dimension = 'company' group by 1) r
where c.id = r.content_id and jsonb_typeof(c.tags -> 'company') = 'array';

delete from content_tags t
using public.ops_032_tag_backfill b
where b.added_tag_row
  and t.content_id = b.content_id and t.dimension = b.dimension and t.value = b.value;

select count(*) as tags_removed from public.ops_032_tag_backfill;

drop table public.ops_032_tag_backfill;

commit;
