-- Check for 037_origin_cluster_id.sql. One result row: expect
-- column_ok = true, index_ok = true, fk_ok = true.
select
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'content'
             and column_name = 'origin_cluster_id' and data_type = 'uuid') as column_ok,
  exists (select 1 from pg_indexes
           where schemaname = 'public' and tablename = 'content'
             and indexname = 'content_origin_cluster_id_idx') as index_ok,
  exists (select 1 from information_schema.key_column_usage
           where table_schema = 'public' and table_name = 'content'
             and column_name = 'origin_cluster_id') as fk_ok;
