# 023: Claude and ChatGPT connect to the MCP server by signing in

Date: 2026-12-22. Matt approved the plan and its defaults (who may connect, which apps, how long a connection lasts).

## Context
ChatGPT cannot send an API key to an MCP server, and pasting a key into Claude is more work than signing in. Both apps support OAuth as the MCP specification describes it.

## Decision
AST runs a small OAuth 2.1 server of its own on top of the existing sign-in.

- **Two apps only.** Claude and ChatGPT use fixed, published client ids. Those and their return addresses are written in `src/lib/mcp-oauth.ts`. AST fetches nothing and has no open registration.
- **Who:** accounts on the invite list, and admins. The database checks this when connecting, on every refresh and on every call.
- **Codes** work once, within a minute, with PKCE (S256), for the app they were made for.
- **Access tokens** last an hour and work only on `/api/mcp`. **Refresh tokens** work once. A second use of a code or refresh token ends the connection, since it means a copy exists. The exception is a retry: for 30 seconds, while the replacement is unused, the same refresh token gets a new replacement, and using the replaced one ends the connection. Without this, one lost answer would sign the person out.
- **A connection lasts** until the person disconnects it or it goes 30 days without use.
- Codes and tokens are random and stored as sha256 hashes. The once-only rules are in Postgres functions (migration 039), so two requests at the same moment cannot both succeed.
- **`resource`** is required when signing in starts. At the token endpoint a different value is refused and a missing one is accepted, because an AST token can only be for the MCP server.
- **`/connect`** asks the person before anything is connected. An app is told about a mistake only once its id and return address are both known; otherwise nobody is sent anywhere. Every answer to the app carries `iss`. The page cannot be framed, and the Connect button works only from AST's own page and for the account it was shown to.
- **The request travels through sign-in packed** as base64url (`packRequest`), because the `?next=` check decodes once more and would change the app's `state`. It is checked in full again when read.
- **On `/api/mcp`** a connection acts as its account: same saved filters and daily briefs, and its plan's requests a minute (decision 049) for all of the account's connections together. A 401 there points at the discovery file. The REST API takes API keys only.
- **Stages:** `MCP_SIGN_IN_STAGE` is `off`, `admins` or `invited`. While it is `off`, the discovery files and the token endpoint answer 404. `admins` was for the live test; `invited` followed once both apps had connected (2026-12-26).

API keys keep working as before, and stay the way to connect Claude Code, Claude Desktop and Cursor.

## Alternatives
- Supabase's OAuth server: in beta, and its tokens act as the full user on the database API, not only on the MCP server.
- A hosted identity provider: another service, and a second place where accounts live.
- Signed tokens (JWT): they cannot be ended before they expire without a lookup, and then they save nothing.

## Consequences
- Each MCP call from a connected app makes one more database call than reading a session would.
- An app that loses the answer to a refresh and retries after more than 30 seconds has to connect again.
- The 30 seconds cover a lost answer, not refreshes sent side by side: each gets an answer, but only the last refresh token given out stays good.
- The 30 seconds also cost a little safety. A stolen refresh token replayed right after the app used it works until the app's next refresh, which then ends the connection. If a thief refreshes first and the app retries, the thief's access token still lasts its hour. Accepted, because connections are read-only.
- `npm test` mocks the database, so the rules in the SQL are covered only by `supabase/ops/039_smoke_test.sql`, run by hand on a local database.
- Any other app needs a change to a code-owned file.
