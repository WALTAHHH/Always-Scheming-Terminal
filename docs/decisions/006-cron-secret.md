# 006: Scheduled and chained calls authenticate with `CRON_SECRET`

Date: 2026-12-13. Recorded by Claude with the route auth fix (PR #206); moved here from the root `decisions.md` on 2026-12-14.

Supersedes decision 005.

## Context
The 2026-09 decision trusted the `x-vercel-cron: 1` request header. Any caller can set a request header, so it is not proof that a call came from Vercel cron.

## Decision
Scheduled routes and routes that call themselves to chain batches check `Authorization: Bearer <CRON_SECRET>` through `src/lib/cron-auth.ts`. Vercel sends this header on cron invocations when `CRON_SECRET` is set on the project. The check fails closed: with the variable unset, nothing is authorized.

## Consequences
Do not reintroduce header-based trust. Vercel cron invokes paths with GET, so a scheduled route needs a GET handler, and that handler accepts the secret only (never a session cookie). Routes that use the service-role key each name their own auth, because the middleware skips `/api/*`. Admin checks go through `requireAdmin()`, which verifies the user with the Supabase Auth server (`getUser()`, not `getSession()`).
