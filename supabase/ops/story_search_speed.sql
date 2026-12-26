-- How fast the story search behind briefs is (match_content, migration 040).
-- Reads only. One result row: how many stories it compares, how often it ran,
-- its average and slowest time in milliseconds since the database last reset
-- its statistics, the pgvector version, and the time limits that end a search.
select
  (select count(*) from public.content where embedding is not null) as stories,
  (select pg_size_pretty(pg_total_relation_size('public.content'))) as table_size,
  (select string_agg(format('%s searches, average %s ms, slowest %s ms, %s blocks from disk each',
            calls, round(mean_exec_time), round(max_exec_time), shared_blks_read / greatest(calls, 1)), ' | ' order by calls desc)
     from extensions.pg_stat_statements where query ilike '%match_content%' and query not ilike '%pg_stat_statements%' and calls > 1) as speed,
  current_setting('shared_buffers') as memory_for_tables,
  (select extversion from pg_extension where extname = 'vector') as vector_version,
  (select string_agg(rolname || ': ' || array_to_string(rolconfig, ', '), ' | ') from pg_roles
    where rolname in ('authenticator', 'service_role') and rolconfig is not null) as time_limits;
