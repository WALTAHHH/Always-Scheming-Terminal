-- 025_sources_feed_url_unique.sql
--
-- Filters-tray duplicate SOURCE entries (card t_be264e83).
--
-- Root cause: the `sources` table accumulated duplicate publisher rows over
-- time — UploadVR x2 and Road to VR x2 with byte-identical `feed_url`, plus a
-- cross-feed Game Business pair. `ingestAll()` fetches every active row, so
-- each duplicate was independently ingested and the same stories were stored
-- twice (both UploadVR rows shared `latest_article_at`, confirming live
-- double-ingestion). Because `FilterBar` renders one option per `sources` row,
-- the tray listed the same source multiple times.
--
-- The duplicate rows have been merged away (content URL-dupes deleted, the
-- remainder re-pointed at the surviving source_id; see the t_be264e83 data-fix
-- backup). This migration adds the missing constraint so a duplicate
-- `feed_url` — the accidental-duplicate case — can never be inserted again.
--
-- Idempotent: safe to re-run (guards on pg_constraint). Postgres treats NULL
-- `feed_url` values as distinct, so rows without a feed_url are unaffected.
--
-- NOTE: this constraint will FAIL to apply if duplicate non-null `feed_url`
-- values still exist. Verify first:
--   select feed_url, count(*) from public.sources
--   where feed_url is not null group by feed_url having count(*) > 1;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'sources_feed_url_key'
      and conrelid = 'public.sources'::regclass
  ) then
    alter table public.sources
      add constraint sources_feed_url_key unique (feed_url);
  end if;
end $$;
