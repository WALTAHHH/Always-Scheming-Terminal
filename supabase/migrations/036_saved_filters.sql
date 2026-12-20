-- 036: saved_filters
--
-- A person's named feed filter sets, so a search they repeat is one tap, and
-- so their agent can list and run the same sets over the API and MCP.
--
-- One row per saved set. `filters` holds the feed's FilterState as JSON
-- (sources, categories, platforms, themes, companies, segments, search, mode);
-- the app validates it (src/lib/feed-filters.ts) before every write.
--
-- Access: service role only, like api_keys (030). Every read and write goes
-- through a server route that checks the session (/api/user/saved-filters) or
-- the API key (/api/v1/saved-filters, MCP) and filters on user_id itself.
-- Row-level security is on with no policy, so the public key reads nothing.
--
-- Matt runs this in the Supabase SQL Editor. It only adds a table, so it is
-- safe to run before or after the PR that uses it is deployed (until it runs,
-- the Saved section in the filter drawer shows an error and the agent tools
-- answer with one). Idempotent.
-- Check: supabase/ops/036_check.sql. Rollback: supabase/ops/036_rollback.sql.

create table if not exists public.saved_filters (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  filters     jsonb not null check (jsonb_typeof(filters) = 'object'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- One name per person, ignoring case, so "Tencent" and "tencent" are one set.
create unique index if not exists saved_filters_user_name_key
  on public.saved_filters (user_id, lower(name));

alter table public.saved_filters enable row level security;
revoke all on table public.saved_filters from anon, authenticated;
grant all on table public.saved_filters to service_role;
