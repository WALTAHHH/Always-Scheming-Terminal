# 020: Request limits for the API and MCP server

Date: 2026-12-21. Matt asked for these four limits; the numbers are defaults he can change.

## Decision
| Caller | Requests | How far back | Briefs |
|---|---|---|---|
| Own key | `api_keys.rate_limit_rpm` a minute (60 by default) | everything | 50 a day (UTC) per account |
| Demo key | 20 a minute per visitor | stories and signals of the last 7 days | none (as before) |
| No key (signals only) | 20 a minute per visitor | signals of the last 7 days | none |
| Signed in to the web app, no key (signals only) | not counted | everything | not applicable |

- The numbers live in `src/lib/api-limits.ts` and `src/lib/api-keys-shared.ts`, both code-owned. `/developers` reads them from there; tests compare `llms.txt` and the OpenAPI spec with them.
- Counting happens in `requireApiKey`, so every key-protected route and the MCP server is covered, new ones included. Signals use `requireSignalAccess`.
- Counts are in Postgres (`count_api_use`, migration 038), because each Vercel instance has its own memory. If the call fails, or before the migration has run, a per-instance count stands in: a database fault neither locks callers out nor removes the limit.
- The demo key counts per visitor, so one person cannot use it up for everyone. The visitor is the client address Vercel sets, stored only as a keyed hash; rows are deleted after about two days.
- Briefs count per account, so revoking a key and making another does not reset the day. A key an admin made has no account and counts by itself.
- Over the limit is a 429 with `Retry-After`; over MCP a used-up brief allowance is a tool error. Shortened answers carry a `notice`.
- An MCP request with a batch of messages is refused, since it would count many calls as one. MCP dropped batching in its 2025-06-18 version.

## Alternatives
- Counting in memory only, as `src/lib/rate-limit.ts` does for the web app: every new instance starts from zero.
- A hosted counter such as Redis: one more service and secret for one table's work.

## Consequences
- Each API call makes one more database call.
- Windows are fixed (a minute starts at :00), so a caller can briefly get up to twice the rate across a boundary.
- `/signals` now checks a key when one is sent, so a wrong key gets a 401 where it was ignored before.
- An agent that pages quickly through a long history has to respect `Retry-After`, or get a higher `rate_limit_rpm` on its key.
- `scopes` is still stored and not enforced (decision 007).
