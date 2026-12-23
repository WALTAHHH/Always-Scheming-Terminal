-- 041: earnings_comparisons
--
-- One row per company and quarter: what changed between two consecutive
-- shareholder letters or earnings releases. `found` is what the model listed
-- and is never edited. `changes` is what an admin picked from it, null until
-- published. Keeping both shows how often the model's list can be trusted
-- (decision 027).
--
-- Holds short quotes from the documents in `found`, so the table is private.
-- The app hands out only published `changes` (/api/earnings-changes).
--
-- Access: service role only, like saved_filters (036). Row-level security is
-- on with no policy, so the public key reads nothing.
--
-- Matt runs this in the Supabase SQL Editor. It only adds a table. The app
-- works before it runs: the drawer keeps showing the comparisons in code, and
-- the admin card says the table is missing. Idempotent.
-- Check: supabase/ops/041_check.sql. Rollback: supabase/ops/041_rollback.sql.

create table if not exists public.earnings_comparisons (
  id              uuid primary key default gen_random_uuid(),
  ticker          text not null check (ticker ~ '^[A-Z0-9.-]{1,12}$'),
  document        text not null check (document in ('shareholder letter', 'earnings release')),
  earlier_period  text not null,
  earlier_date    date not null,
  earlier_url     text not null check (earlier_url like 'https://%'),
  later_period    text not null,
  later_date      date not null,
  later_url       text not null check (later_url like 'https://%'),
  model           text not null,
  found           jsonb not null check (jsonb_typeof(found) = 'array'),
  changes         jsonb check (jsonb_typeof(changes) = 'array' and jsonb_array_length(changes) > 0),
  published_at    timestamptz,
  created_at      timestamptz not null default now(),
  check (earlier_date < later_date),
  check ((changes is null) = (published_at is null)),
  unique (ticker, later_date)
);

alter table public.earnings_comparisons enable row level security;
revoke all on table public.earnings_comparisons from anon, authenticated;
grant all on table public.earnings_comparisons to service_role;
