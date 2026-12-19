# Status

As of 2026-12-19. Last merge to `main`: 2026-12-18 (ESLint setup).

## Built
- Ingestion from RSS sources (19 per Matt), with Gemini tagging and importance scoring. Pipeline: ingest, extract signals, retag (decision 003). Ingest stores a Gemini embedding for each new item; `scripts/backfill-embeddings.ts` fills older gaps.
- Feed beside a Signals briefing ranked by impact (Top 3, also notable, the rest collapsed; decision 009). Relevance scores come from a rubric of AI ratings shared by ingest and the daily extraction (decision 010); the admin page can preview scoring changes side by side. A company drawer covers about 75 companies and shows who owns a company and what it owns (decision 008).
- Markets view: a `/companies` page (the header's Markets link) with a sortable table on wide screens, and the same dense list as the phone Markets tab. Lists: My list (the watchlist), All and segments. Benchmarks (My list equal weight, S&P 500, Nasdaq 100, and the gaming ETFs ESPO, HERO, METV, GAMR, NERD) with a compare chart; the AS Primitives Index is one line that opens its detail. Quotes in the browser go through `src/lib/stock-client.ts`, shared by the header ticker and the Markets list: answers kept 2 to 5 minutes, at most 6 requests at once, a pause after a rate-limit answer. `/api/stock` allows 120 requests a minute per visitor.
- PWA and mobile support.
- RAG `/api/v1/brief` endpoint and an MCP server with 4 tools (`ast_brief` and item, entity and signal lookups). The public demo key can call the read tools but not briefs, over REST or MCP. End-to-end walkthrough on the live site (2026-12-19, a real user key): 7 REST briefs and 1 MCP `ast_brief` call answered with cited, dated sources in 1.6 to 3.5 s; `entity` and `date_from` filters narrow the sources; `limit` above 20 is capped at 20; a missing query gets a 400.
- REST API under `/api/v1` with API keys; API explorer page; OpenAPI spec (`public/api/v1/openapi.json`, absolute server URL, brief documented; `src/app/api/v1/openapi.json/spec.test.ts` checks it names only existing routes). `/signals` and `/items` answer 400 for an unknown `signal_type` or a bad `limit`. Signed-in users make and revoke their own keys on `/profile` (up to 3 active; decision 007).
- Invite-gated sign-in, access requests, and an admin tab (sources, entities, invites, pipeline). Admin > Entities edits aliases, ticker, segment and owners, and folds one entity into another.
- Invite and password-reset email links land on `/auth/set-password`, which signs the person in and asks for a password. All of them use the implicit flow (tokens in the URL hash), so a link works in any browser, not only the one that asked for it.
- Profile page (redesign merged as PR #201), watchlists, alerts and email digests. Settings include theme and ticker speed.
- Discovery layer: `llms.txt` (llmstxt.org shape, with a quick start for agents: first call, key, MCP setup), MCP well-known file, OpenAPI, RSS, and site-wide Open Graph tags and JSON-LD (decision 011). No sitemap while every page needs sign-in.
- Accessibility pass (UX and a11y PRs merged through 2026-12-12) and two security passes (route auth hardening merged 2026-12-12, PR #206 review follow-ups closed 2026-12-14).
- Live on Vercel; `main` deploys to production.

## Checks
- `npm test`: 134 Vitest files, 1,484 tests, all pass (2026-12-18).
- `npm run typecheck` passes.
- `npm run build` passes with placeholder Supabase variables (53 routes); it fails with none set.
- `npm run lint`: ESLint with Next's recommended rules (`eslint.config.mjs`, decision 013). 0 errors, 157 warnings (2026-12-18), mostly `any` types and unused variables. `next build` also runs it, so a lint error fails the Vercel check.
- `AI review` workflow: Claude reviews each non-draft PR with read-only tools and `github-actions[bot]` posts approve or request changes; the check fails on request changes (decision 012). Live since 2026-12-18: Matt added the `CLAUDE_CODE_OAUTH_TOKEN` secret and allowed Actions to approve PRs, and its first run (on its own PR) posted an approval with counts. It is not yet a required check. No CI runs tests. The `protect-main` ruleset requires only the Vercel check.

## Constraints
- Public repo. `main` is protected by ruleset `protect-main`: PR required, Code Owner review on the paths in `.github/CODEOWNERS`, Vercel check, squash only, linear history, no bypass.
- Cloud PRs are authored as `WALTAHHH` and cannot get Code Owner approval; code-owned changes go through `waltahhh-claude` on Matt's PC.
- Matt runs SQL on the live database. Migration files `003` to `035`, with `011` used twice; all of `030` to `035` are applied live (Matt; `035` dropped `entities.parent_id` on 2026-12-16). The next free number is `036`.
- Ingestion and signal extraction run once a day (Vercel crons at 08:00 and 08:15 UTC).
- Supabase project ref `ekynojgesnxhjtblwbyq`.

## Next up
- Launch gate: Matt uses AST himself regularly (`docs/context.md`).
- Brief quality, from the 2026-12-19 walkthrough: give the model each article's date and today's date; drop duplicate sources; skip the model call when nothing relevant matches (retrieval has no similarity floor); record `last_used_at` on API keys reliably.
- Agent-first experience: a ranked proposal (public developer page, a key path for developers, MCP tool fixes, OAuth for Claude and ChatGPT connectors, rate limits, MCP registry) awaits Matt's choices.
- Tester outreach, gated on quality.
- Phase 2: make `AI review` a required check in `protect-main` once it has run on a few more PRs (decision 012 lists the setup). Matt's step; the cloud proxy refuses ruleset writes.
- Bring lint warnings down (157 on 2026-12-18), then make `no-explicit-any` an error again (decision 013).

## Parked
- Gaming prediction markets (`docs/prediction-markets-spec.md`): waits for written permission from Polymarket or Kalshi.
- Earnings tag backfill for older stories: parked by Matt on 2026-12-15.

## Open questions
- Matt reports the login smoke test passed (invited email gets in, random one rejected). No record of it in the repo; should it become an automated check?
