# Status

As of 2026-12-15. Last commit on `main`: 2026-12-15 (Companies redesign).

## Built
- Ingestion from RSS sources (19 per Matt), with Gemini tagging and importance scoring. Pipeline: ingest, extract signals, retag (decision 003). Ingest stores a Gemini embedding for each new item; `scripts/backfill-embeddings.ts` fills older gaps.
- Feed beside a Signals briefing ranked by impact (Top 3, also notable, the rest collapsed; decision 009). Relevance scores come from a rubric of AI ratings shared by ingest and the daily extraction (decision 010); the admin page can preview scoring changes side by side. A company drawer covers about 75 companies and shows who owns a company and what it owns (decision 008).
- Markets view: a `/companies` page (the header's Markets link) with a sortable table on wide screens, and the same dense list as the phone Markets tab. Lists: My list (the watchlist), All and segments. Benchmarks (My list equal weight, S&P 500, Nasdaq 100, and the gaming ETFs ESPO, HERO, METV, GAMR, NERD) with a compare chart; the AS Primitives Index is one line that opens its detail.
- PWA and mobile support.
- RAG `/api/v1/brief` endpoint and an MCP server with 4 tools (`ast_brief` and item, entity and signal lookups).
- REST API under `/api/v1` with API keys; API explorer page; OpenAPI spec. Signed-in users make and revoke their own keys on `/profile` (up to 3 active; decision 007).
- Invite-gated sign-in, access requests, and an admin tab (sources, entities, invites, pipeline). Admin > Entities edits aliases, ticker, segment and owners, and folds one entity into another.
- Invite and password-reset email links land on `/auth/set-password`, which signs the person in and asks for a password.
- Profile page (redesign merged as PR #201), watchlists, alerts and email digests.
- Discovery layer: `llms.txt`, MCP well-known file, OpenAPI.
- Accessibility pass (UX and a11y PRs merged through 2026-12-12) and two security passes (route auth hardening merged 2026-12-12, PR #206 review follow-ups closed 2026-12-14).
- Live on Vercel; `main` deploys to production.

## Checks
- `npm test`: 115 Vitest files, 1,323 tests, all pass (2026-12-15).
- `npm run typecheck` passes.
- `npm run build` passes with placeholder Supabase variables (45 routes); it fails with none set.
- `npm run lint`: not set up (no ESLint config).
- No CI workflow. The `protect-main` ruleset requires the Vercel check on every PR.

## Constraints
- Public repo. `main` is protected by ruleset `protect-main`: PR required, Code Owner review on the paths in `.github/CODEOWNERS`, Vercel check, squash only, linear history, no bypass.
- Cloud PRs are authored as `WALTAHHH` and cannot get Code Owner approval; code-owned changes go through `waltahhh-claude` on Matt's PC.
- Matt runs SQL on the live database. Migration files `003` to `033`, with `011` used twice and `030` and `032` held by work not yet on `main` (API keys branch; feed-tag backfill). `033_entity_ownership.sql` must be run before owners can be edited.
- Ingestion and signal extraction run once a day (Vercel crons at 08:00 and 08:15 UTC).
- Supabase project ref `ekynojgesnxhjtblwbyq`.

## Next up
- Drop `entities.parent_id` once 033 is live (decision 008).
- Launch gate: Matt uses AST himself regularly (`docs/context.md`).
- End-to-end `ast_brief` walkthrough.
- Tester outreach, gated on quality.
- GEO and AI-discoverability work.
- Phase 2 reviewer GitHub Action, due 2027-01-15 or after 10 merged factory PRs, whichever is first (`web-factory/framework/agreements.md`).
- Set up `lint`.

## Parked
- Gaming prediction markets (`docs/prediction-markets-spec.md`): waits for written permission from Polymarket or Kalshi.

## Open questions
- Matt reports the login smoke test passed (invited email gets in, random one rejected). No record of it in the repo; should it become an automated check?
- Is `waltahhh-claude` a collaborator on this repo yet?
