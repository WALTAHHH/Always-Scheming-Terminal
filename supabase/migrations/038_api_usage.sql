-- 038: api_usage and count_api_use()
--
-- Counts API calls so the request and brief limits (decision 020) hold across
-- every server instance. The app falls back to a per-instance count when this
-- function is missing or fails, so it is safe to run before or after the PR
-- that calls it is deployed; the limits are exact only once it has run.
--
-- One row per bucket and time window. A bucket is "key:<api key id>",
-- "visitor:<hashed address>" or "brief:<account or key>"; no address is stored
-- in the clear. Rows older than two days are deleted along the way.
--
-- Access: service role only, like api_keys (030).
--
-- Matt runs this in the Supabase SQL Editor. Idempotent.
-- Check: supabase/ops/038_check.sql. Rollback: supabase/ops/038_rollback.sql.

create table if not exists public.api_usage (
  bucket        text not null,
  window_start  timestamptz not null,
  hits          integer not null default 0,
  primary key (bucket, window_start)
);

create index if not exists api_usage_window_start_idx on public.api_usage (window_start);

alter table public.api_usage enable row level security;
revoke all on table public.api_usage from anon, authenticated;
grant all on table public.api_usage to service_role;

-- Adds one call to the bucket's current window and says whether it is within
-- the limit. One statement does the count, so calls at the same moment cannot
-- slip past it. Windows are aligned to the clock: a minute starts at :00, a
-- day at 00:00 UTC.
create or replace function public.count_api_use(p_bucket text, p_window_seconds integer, p_limit integer)
returns table (allowed boolean, reset_at timestamptz)
language plpgsql
set search_path = ''
as $$
declare
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits  integer;
begin
  insert into public.api_usage as u (bucket, window_start, hits)
  values (p_bucket, v_start, 1)
  on conflict (bucket, window_start) do update set hits = u.hits + 1
  returning u.hits into v_hits;

  if random() < 0.01 then
    delete from public.api_usage where window_start < now() - interval '2 days';
  end if;

  return query select v_hits <= p_limit, v_start + make_interval(secs => p_window_seconds);
end;
$$;

revoke all on function public.count_api_use(text, integer, integer) from public, anon, authenticated;
grant execute on function public.count_api_use(text, integer, integer) to service_role;
