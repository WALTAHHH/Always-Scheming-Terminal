-- Behaviour test for 039_mcp_connections.sql. For a LOCAL database only: it
-- adds made-up accounts, then rolls everything back. Run with
-- psql -v ON_ERROR_STOP=1. Prints "039 smoke test: all passed" at the end.
begin;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'Admin@example.com', now()),
  ('00000000-0000-0000-0000-00000000000b', 'Invited@example.com', now()),
  ('00000000-0000-0000-0000-00000000000c', 'stranger@example.com', now());
insert into public.profiles (id, role) values ('00000000-0000-0000-0000-00000000000a', 'admin')
  on conflict (id) do update set role = excluded.role;
insert into public.allowed_emails (email) values ('invited@example.com');

set local role service_role;

do $$
declare
  a constant uuid := '00000000-0000-0000-0000-00000000000a';
  b constant uuid := '00000000-0000-0000-0000-00000000000b';
  c constant uuid := '00000000-0000-0000-0000-00000000000c';
begin
  -- Who may connect
  assert public.mcp_account_allowed(a, true), 'admin, admins only';
  assert public.mcp_account_allowed(a, false), 'admin';
  assert not public.mcp_account_allowed(b, true), 'invited, admins only';
  assert public.mcp_account_allowed(b, false), 'invited';
  assert not public.mcp_account_allowed(b, null), 'a missing setting is the strict one';
  assert not public.mcp_account_allowed(c, false), 'stranger';

  insert into public.mcp_auth_codes (code_hash, user_id, app, code_challenge, expires_at) values
    ('code-b', b, 'claude', 'ch', now() + interval '1 minute'),
    ('code-old', b, 'claude', 'ch', now() - interval '1 second'),
    ('code-c', c, 'claude', 'ch', now() + interval '1 minute'),
    ('code-r', b, 'chatgpt', 'ch', now() + interval '1 minute');

  -- Codes
  assert public.mcp_exchange_code('nope', 'claude', 'ch', false, 'x', 'y', 60, 600) = 'invalid', 'unknown code';
  assert public.mcp_exchange_code('code-b', 'chatgpt', 'ch', false, 'x', 'y', 60, 600) = 'invalid', 'other app';
  assert public.mcp_exchange_code('code-b', 'claude', 'wrong', false, 'x', 'y', 60, 600) = 'invalid', 'wrong challenge';
  assert public.mcp_exchange_code('code-b', 'claude', null, false, 'x', 'y', 60, 600) = 'invalid', 'no challenge';
  assert public.mcp_exchange_code('code-old', 'claude', 'ch', false, 'x', 'y', 60, 600) = 'invalid', 'expired code';
  assert public.mcp_exchange_code('code-c', 'claude', 'ch', false, 'x', 'y', 60, 600) = 'not_allowed', 'stranger code';
  assert public.mcp_exchange_code('code-b', 'claude', 'ch', true, 'x', 'y', 60, 600) = 'not_allowed', 'admins only';
  assert (select count(*) from public.mcp_connections) = 0, 'refusals make no connection';
  assert public.mcp_exchange_code('code-b', 'claude', 'ch', false, 'at1', 'rt1', 60, 600) = 'ok', 'good code';

  -- Access tokens
  assert (select user_id from public.mcp_check_access('at1', false)) = b, 'access works';
  assert (select last_used_at from public.mcp_connections) is not null, 'use is noted';
  assert not exists (select 1 from public.mcp_check_access('rt1', false)), 'a refresh token is not an access token';
  assert not exists (select 1 from public.mcp_check_access('at1', true)), 'admins only';

  -- Refresh
  assert public.mcp_refresh('at1', 'claude', false, 'x', 'y', 60, 600) = 'invalid', 'an access token cannot refresh';
  assert public.mcp_refresh('rt1', 'chatgpt', false, 'x', 'y', 60, 600) = 'invalid', 'refresh by the other app';
  assert public.mcp_refresh('rt1', 'claude', true, 'x', 'y', 60, 600) = 'not_allowed', 'refresh, admins only';
  assert public.mcp_refresh('rt1', 'claude', false, 'at2', 'rt2', 60, 600) = 'ok', 'refresh';
  assert exists (select 1 from public.mcp_check_access('at2', false)), 'new access works';

  -- A lost answer: the same token again within 30 seconds
  -- (first refused twice, which must leave the replacement alone)
  assert public.mcp_refresh('rt1', 'claude', true, 'x', 'y', 60, 600) = 'not_allowed', 'a refused retry';
  update public.mcp_tokens set expires_at = now() where token_hash = 'rt1';
  assert public.mcp_refresh('rt1', 'claude', false, 'x', 'y', 60, 600) = 'invalid', 'an expired retry';
  assert (select used_at from public.mcp_tokens where token_hash = 'rt2') is null, 'refused retries leave the replacement alone';
  update public.mcp_tokens set expires_at = now() + interval '10 minutes' where token_hash = 'rt1';
  assert public.mcp_refresh('rt1', 'claude', false, 'at2b', 'rt2b', 60, 600) = 'ok', 'a quick retry';
  assert public.mcp_refresh('rt1', 'claude', false, 'at2c', 'rt2c', 60, 600) = 'ok', 'a second quick retry';
  assert public.mcp_refresh('rt2b', 'claude', false, 'x', 'y', 60, 600) = 'reused', 'the replaced replacement';
  assert not exists (select 1 from public.mcp_check_access('at2c', false)), 'which ends the connection';
  update public.mcp_connections set revoked_at = null;

  -- Real reuse: too late, or after the replacement was used
  update public.mcp_tokens set used_at = now() - interval '31 seconds' where token_hash = 'rt1';
  assert public.mcp_refresh('rt1', 'claude', false, 'x', 'y', 60, 600) = 'reused', 'reuse after 30 seconds';
  assert not exists (select 1 from public.mcp_check_access('at2', false)), 'reuse ends the connection';
  assert public.mcp_refresh('rt2c', 'claude', false, 'x', 'y', 60, 600) = 'invalid', 'and its newest refresh token';
  update public.mcp_connections set revoked_at = null;
  update public.mcp_tokens set used_at = now() where token_hash = 'rt1';
  assert public.mcp_refresh('rt2c', 'claude', false, 'at4', 'rt4', 60, 600) = 'ok', 'the replacement works';
  assert public.mcp_refresh('rt1', 'claude', false, 'x', 'y', 60, 600) = 'reused', 'reuse once the replacement was used';

  -- A code used twice
  assert public.mcp_exchange_code('code-r', 'chatgpt', 'ch', false, 'at3', 'rt3', 60, 600) = 'ok', 'second app';
  assert public.mcp_exchange_code('code-r', 'chatgpt', 'ch', false, 'x', 'y', 60, 600) = 'reused', 'code reuse';
  assert not exists (select 1 from public.mcp_check_access('at3', false)), 'code reuse ends the connection';

  -- Expiry, invite taken away
  update public.mcp_connections set revoked_at = null;
  update public.mcp_tokens set expires_at = now() where token_hash in ('at3', 'rt3');
  update public.mcp_tokens set expires_at = now() - interval '1 second' where token_hash = 'at1';
  assert not exists (select 1 from public.mcp_check_access('at3', false)), 'expired access';
  assert public.mcp_refresh('rt3', 'chatgpt', false, 'x', 'y', 60, 600) = 'invalid', 'expired refresh';
  assert exists (select 1 from public.mcp_check_access('at2', false)), 'at2 works again for the next check';
  delete from public.allowed_emails where email = 'invited@example.com';
  assert not exists (select 1 from public.mcp_check_access('at2', false)), 'no longer invited';
  assert public.mcp_refresh('rt4', 'claude', false, 'x', 'y', 60, 600) = 'not_allowed', 'no longer invited, refresh';
end $$;

reset role;
-- A banned, soft-deleted or unconfirmed admin, and an account that is deleted
update auth.users set banned_until = now() + interval '1 day' where email = 'Admin@example.com';
do $$ begin
  assert not public.mcp_account_allowed('00000000-0000-0000-0000-00000000000a', false), 'banned';
end $$;
update auth.users set banned_until = null, deleted_at = now() where email = 'Admin@example.com';
do $$ begin
  assert not public.mcp_account_allowed('00000000-0000-0000-0000-00000000000a', false), 'soft-deleted';
end $$;
update auth.users set deleted_at = null, email_confirmed_at = null where email = 'Admin@example.com';
do $$ begin
  assert not public.mcp_account_allowed('00000000-0000-0000-0000-00000000000a', false), 'unconfirmed';
  perform public.mcp_store_tokens((select id from public.mcp_connections limit 1), 'at9', 'rt9', 60, 600);
  assert not exists (select 1 from public.mcp_tokens where token_hash = 'at1'), 'expired tokens are deleted';
  assert exists (select 1 from public.mcp_tokens where token_hash = 'rt1'), 'used ones that have not expired are kept';
end $$;
delete from auth.users where email = 'Invited@example.com';
do $$ begin
  assert (select count(*) from public.mcp_connections) = 0, 'deleting the account deletes its connections';
end $$;

select '039 smoke test: all passed' as result;
rollback;
