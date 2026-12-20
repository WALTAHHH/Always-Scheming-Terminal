-- 037: content.origin_cluster_id
--
-- Groups near-duplicate stories, so an agent can count independent origins
-- instead of echoes (the Field Notes pipeline, card C9). An item that repeats
-- an earlier story from the last 72 hours points at that story's first item.
-- The first item, and any item with no earlier match, keeps null: its origin
-- is itself. The API returns coalesce(origin_cluster_id, id).
--
-- The daily ingest assigns it (src/lib/origin-clusters.ts) over the last 30
-- days, so the first run after this migration also backfills that window.
--
-- Matt runs this in the Supabase SQL Editor before the PR that reads it is
-- merged: GET /api/v1/items selects the column and fails without it.
-- Idempotent. Check: supabase/ops/037_check.sql. Rollback: supabase/ops/037_rollback.sql.

alter table public.content
  add column if not exists origin_cluster_id uuid
  references public.content(id) on delete set null;

create index if not exists content_origin_cluster_id_idx
  on public.content (origin_cluster_id)
  where origin_cluster_id is not null;
