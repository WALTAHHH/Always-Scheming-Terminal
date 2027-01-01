# 073: The sign-in check does not start on API routes

2026-12-31

## Context
`src/middleware.ts` has always passed `/api/*` straight through, because each API route checks access itself. Vercel still started it for every API call. Middleware was 28% of the account's processing time in December 2026, and nearly all of AST's requests are API calls. The account went over the free plan's limit and was paused (see decision 072).

## Decision
The matcher leaves out paths starting with `/api/`. Nothing about access changes: the same requests were passed through before. The pass-through inside the function stays as a second guard. Pages, `/api-explorer` and `/.well-known/` still go through the middleware.

## Alternatives
- Leaving it: costs processing time on every API call for no check.

## Consequences
A new API route must still name its own access check, as before. `src/middleware.matcher.test.ts` tests which paths start the middleware, by Next's own rules.
