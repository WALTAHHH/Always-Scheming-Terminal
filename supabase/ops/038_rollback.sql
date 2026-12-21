-- Rollback for 038_api_usage.sql. The app keeps working without it: limits
-- fall back to a count per server instance.
drop function if exists public.count_api_use(text, integer, integer);
drop table if exists public.api_usage;
