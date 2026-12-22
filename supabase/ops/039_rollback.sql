-- Rollback for 039_mcp_connections.sql. Ends every Claude and ChatGPT
-- connection for good. API keys are not affected.
drop function if exists public.mcp_check_access(text, boolean);
drop function if exists public.mcp_refresh(text, text, boolean, text, text, integer, integer);
drop function if exists public.mcp_exchange_code(text, text, text, boolean, text, text, integer, integer);
drop function if exists public.mcp_store_tokens(uuid, text, text, integer, integer);
drop function if exists public.mcp_account_allowed(uuid, boolean);
drop table if exists public.mcp_tokens;
drop table if exists public.mcp_auth_codes;
drop table if exists public.mcp_connections;
