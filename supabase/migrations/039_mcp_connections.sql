-- 039: mcp_connections, mcp_auth_codes, mcp_tokens and their functions
--
-- Lets Claude and ChatGPT connect to the MCP server by signing in, without an
-- API key (decision 023). A connection is one account's permission for one
-- app. Codes and tokens are stored only as sha256 hashes.
--
-- The checks that must not race (a code used once, a refresh token used once)
-- are done here, in one transaction each, not in the app.
--
-- Access: service role only, like api_keys (030).
--
-- Matt runs this in the Supabase SQL Editor. Idempotent.
-- Check: supabase/ops/039_check.sql. Rollback: supabase/ops/039_rollback.sql.
-- Behaviour test for a local database: supabase/ops/039_smoke_test.sql.

create table if not exists public.mcp_connections (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  app           text not null check (app in ('claude', 'chatgpt')),
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);
create index if not exists mcp_connections_user_idx on public.mcp_connections (user_id);

-- One row per press of Connect. Works once, for a minute.
create table if not exists public.mcp_auth_codes (
  code_hash       text primary key,
  user_id         uuid not null references auth.users (id) on delete cascade,
  app             text not null check (app in ('claude', 'chatgpt')),
  code_challenge  text not null,
  expires_at      timestamptz not null,
  used_at         timestamptz,
  connection_id   uuid references public.mcp_connections (id) on delete cascade
);

create table if not exists public.mcp_tokens (
  token_hash     text primary key,
  connection_id  uuid not null references public.mcp_connections (id) on delete cascade,
  kind           text not null check (kind in ('access', 'refresh')),
  expires_at     timestamptz not null,
  used_at        timestamptz,
  replaced_by    text  -- the refresh token given out in exchange for this one
);
create index if not exists mcp_tokens_connection_idx on public.mcp_tokens (connection_id);
create index if not exists mcp_tokens_expires_idx on public.mcp_tokens (expires_at);

alter table public.mcp_connections enable row level security;
alter table public.mcp_auth_codes enable row level security;
alter table public.mcp_tokens enable row level security;
revoke all on table public.mcp_connections, public.mcp_auth_codes, public.mcp_tokens from anon, authenticated;
grant all on table public.mcp_connections, public.mcp_auth_codes, public.mcp_tokens to service_role;

-- May this account hold a connection right now? Invited accounts and admins
-- may; with p_admins_only, admins alone. Security definer because it reads
-- auth.users, where the current email and any ban are.
create or replace function public.mcp_account_allowed(p_user_id uuid, p_admins_only boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users u
    where u.id = p_user_id
      and u.deleted_at is null
      and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until < now())
      and (
        exists (select 1 from public.profiles p where p.id = u.id and p.role = 'admin')
        or (
          not coalesce(p_admins_only, true)
          and exists (select 1 from public.allowed_emails a where a.email = lower(trim(u.email)))
        )
      )
  );
$$;

-- Saves a new access and refresh token for a connection.
create or replace function public.mcp_store_tokens(
  p_connection_id uuid, p_access_hash text, p_refresh_hash text,
  p_access_seconds integer, p_refresh_seconds integer)
returns void
language sql
set search_path = ''
as $$
  -- A used refresh token is kept until it would have expired, so that a late
  -- reuse is still recognised.
  -- Rows another request holds are skipped, so cleaning up never waits.
  delete from public.mcp_tokens where token_hash in (
    select token_hash from public.mcp_tokens where expires_at < now() for update skip locked);
  delete from public.mcp_auth_codes where code_hash in (
    select code_hash from public.mcp_auth_codes
    where expires_at < now() - interval '1 day' for update skip locked);
  insert into public.mcp_tokens (token_hash, connection_id, kind, expires_at) values
    (p_access_hash, p_connection_id, 'access', now() + make_interval(secs => p_access_seconds)),
    (p_refresh_hash, p_connection_id, 'refresh', now() + make_interval(secs => p_refresh_seconds));
$$;

-- Turns a code into a connection with its first tokens. Returns 'ok',
-- 'invalid', 'reused' or 'not_allowed'. A second use of a code ends the
-- connection the first use made.
create or replace function public.mcp_exchange_code(
  p_code_hash text, p_app text, p_code_challenge text, p_admins_only boolean,
  p_access_hash text, p_refresh_hash text, p_access_seconds integer, p_refresh_seconds integer)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_code public.mcp_auth_codes;
  v_connection_id uuid;
begin
  select * into v_code from public.mcp_auth_codes where code_hash = p_code_hash for update;
  if not found or v_code.app <> p_app then return 'invalid'; end if;

  if v_code.used_at is not null then
    update public.mcp_connections set revoked_at = now()
    where id = v_code.connection_id and revoked_at is null;
    return 'reused';
  end if;

  if v_code.expires_at <= now() or v_code.code_challenge is distinct from p_code_challenge then
    return 'invalid';
  end if;
  if not public.mcp_account_allowed(v_code.user_id, p_admins_only) then return 'not_allowed'; end if;

  insert into public.mcp_connections (user_id, app) values (v_code.user_id, v_code.app)
  returning id into v_connection_id;
  update public.mcp_auth_codes set used_at = now(), connection_id = v_connection_id
  where code_hash = p_code_hash;
  perform public.mcp_store_tokens(v_connection_id, p_access_hash, p_refresh_hash, p_access_seconds, p_refresh_seconds);
  return 'ok';
end;
$$;

-- Swaps a refresh token for new tokens. Same answers as above. A refresh
-- token works once; a second use means that a copy exists, so it ends the
-- connection.
--
-- One exception: an app whose answer got lost sends the same token again. So
-- for 30 seconds, while the replacement has not been used, a repeat gets a
-- new replacement. The one it takes the place of is marked used, so if
-- someone does hold it, using it ends the connection.
create or replace function public.mcp_refresh(
  p_token_hash text, p_app text, p_admins_only boolean,
  p_access_hash text, p_refresh_hash text, p_access_seconds integer, p_refresh_seconds integer)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_token public.mcp_tokens;
  v_connection public.mcp_connections;
  v_retry boolean := false;
begin
  -- The connection is locked first, always, so that a retry and a use of its
  -- replacement wait for each other instead of deadlocking.
  select c.* into v_connection from public.mcp_connections c
  where c.id = (select t.connection_id from public.mcp_tokens t where t.token_hash = p_token_hash and t.kind = 'refresh')
  for update;
  if not found or v_connection.app <> p_app or v_connection.revoked_at is not null then return 'invalid'; end if;

  select * into v_token from public.mcp_tokens
  where token_hash = p_token_hash and kind = 'refresh' for update;
  -- Refusals come before the reuse check, so a refused retry changes nothing.
  if not found or v_token.expires_at <= now() then return 'invalid'; end if;
  if not public.mcp_account_allowed(v_connection.user_id, p_admins_only) then return 'not_allowed'; end if;

  if v_token.used_at is not null then
    if v_token.used_at > now() - interval '30 seconds' then
      update public.mcp_tokens set used_at = now()
      where token_hash = v_token.replaced_by and used_at is null;
      v_retry := found;
    end if;
    if not v_retry then
      update public.mcp_connections set revoked_at = now() where id = v_connection.id;
      return 'reused';
    end if;
  end if;

  -- A retry keeps the time of the first use, so the 30 seconds do not restart.
  update public.mcp_tokens set used_at = coalesce(used_at, now()), replaced_by = p_refresh_hash
  where token_hash = p_token_hash;
  perform public.mcp_store_tokens(v_connection.id, p_access_hash, p_refresh_hash, p_access_seconds, p_refresh_seconds);
  return 'ok';
end;
$$;

-- Who an access token belongs to; no row when it does not work. Notes the use,
-- at most once a minute.
create or replace function public.mcp_check_access(p_token_hash text, p_admins_only boolean)
returns table (connection_id uuid, user_id uuid)
language plpgsql
set search_path = ''
as $$
declare
  v_connection public.mcp_connections;
begin
  select c.* into v_connection
  from public.mcp_tokens t join public.mcp_connections c on c.id = t.connection_id
  where t.token_hash = p_token_hash and t.kind = 'access' and t.expires_at > now() and c.revoked_at is null;
  if not found or not public.mcp_account_allowed(v_connection.user_id, p_admins_only) then return; end if;

  update public.mcp_connections c set last_used_at = now()
  where c.id = v_connection.id and (c.last_used_at is null or c.last_used_at < now() - interval '1 minute');
  return query select v_connection.id, v_connection.user_id;
end;
$$;

revoke all on function
  public.mcp_account_allowed(uuid, boolean),
  public.mcp_store_tokens(uuid, text, text, integer, integer),
  public.mcp_exchange_code(text, text, text, boolean, text, text, integer, integer),
  public.mcp_refresh(text, text, boolean, text, text, integer, integer),
  public.mcp_check_access(text, boolean)
from public, anon, authenticated;
grant execute on function
  public.mcp_account_allowed(uuid, boolean),
  public.mcp_store_tokens(uuid, text, text, integer, integer),
  public.mcp_exchange_code(text, text, text, boolean, text, text, integer, integer),
  public.mcp_refresh(text, text, boolean, text, text, integer, integer),
  public.mcp_check_access(text, boolean)
to service_role;
