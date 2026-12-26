-- Check for 048_earnings_draft_picks.sql. Reads only. One result row: expect
-- column_ok and private_ok true.
select
  exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'earnings_comparisons'
      and column_name = 'picks' and data_type = 'jsonb') as column_ok,
  (select not bool_or(has_table_privilege(r, 'public.earnings_comparisons', 'select, insert, update, delete'))
     from unnest(array['anon', 'authenticated']) r) as private_ok;
