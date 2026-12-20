-- Rollback for 037_origin_cluster_id.sql. Revert the PR that reads the
-- column first, or GET /api/v1/items fails.
drop index if exists public.content_origin_cluster_id_idx;
alter table public.content drop column if exists origin_cluster_id;
