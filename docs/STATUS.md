# Status

As of 2026-12-20. Last merge to `main`: 2026-12-19 (digest MCP card).

## Built
- Ingestion from RSS sources (19 per Matt), with Gemini tagging and importance scoring. Ingest waits for AI tagging (at most 8 Gemini calls at once, none started after 40 s of a full run or 20 s of a single-source fetch; until Dec 2026 it was fire-and-forget and Vercel often cut it off) and then retries items from the last 30 days that were ingested over 2 hours ago and still have no tags (a random 40 per run, so items that can never be tagged do not take the same slots each day, within the 60 s budget; `src/lib/ai-tagging.ts`). The retry shows as an "Untagged retry" row in the ingest results, and AI tagging failures show in each source's ingestion log without failing the source. Pipeline: ingest, extract signals, retag (decision 003). Ingest stores a Gemini embedding for each new item; `scripts/backfill-embeddings.ts` fills older gaps. Each item's `body` is a plain-text excerpt (at most 1,000 characters) of the text the feed itself gives (`src/lib/feed-text.ts`); ingest never fetches the article page. From 2026-06-06 to the fix in Dec 2026 ingest stored no body at all (a June rename made it read fields rss-parser does not set). Each run fills the body of stored rows that are still in their feed; older rows of that period stay empty, because feeds keep only their latest items. Ingest also cuts feed boilerplate from the end of titles (sponsor lines, `| Opinion`, `| Year in Review`, `| Week in Views`, and trailing dates; `src/lib/title-clean.ts`, one rule list for all sources). It keeps `| Part N` and `| ... podcast`, and skips any cut that would change how signal scoring reads the title as a roundup or commentary (`titleFormat`), because scoring reads the stored title. Rule tags still read the feed's own title, so `| Opinion` still tags an opinion piece. Titles stored before the change keep their suffixes.
- Feed beside a Signals briefing ranked by impact (Top 3, also notable, the rest collapsed; decision 009). Relevance scores come from a rubric of AI ratings shared by ingest and the daily extraction (decision 010); the admin page can preview scoring changes side by side. A company drawer covers about 75 companies and shows who owns a company and what it owns (decision 008).
- Markets view: a `/companies` page (the header's Markets link) with a sortable table on wide screens, and the same dense list as the phone Markets tab. Lists: My list (the watchlist), All and segments. Benchmarks (My list equal weight, S&P 500, Nasdaq 100, and the gaming ETFs ESPO, HERO, METV, GAMR, NERD) with a compare chart; the AS Primitives Index is one line that opens its detail. Quotes in the browser go through `src/lib/stock-client.ts`, shared by the header ticker and the Markets list: answers kept 2 to 5 minutes, at most 6 requests at once, a pause after a rate-limit answer. `/api/stock` allows 120 requests a minute per visitor.
- Saved filters (decision 015): a Saved block at the top of the Filter drawer saves the current filters under a name (up to 20 per person), applies one in a tap and deletes them. The person's agent lists and runs them read-only over REST (`/api/v1/saved-filters`) and MCP, with the same match rule as the feed (`src/lib/feed-filters.ts`). Needs migration `036`.
- PWA and mobile support.
- RAG `/api/v1/brief` endpoint and an HTTP MCP server (`/api/mcp`) with 7 read-only tools: `ast_get_company` (name, alias or ticker to profile, owners, holdings, recent signals), signals (by type, company, date), items (by company, date), entities, `ast_brief`, and the key owner's saved filters (`ast_get_saved_filters`, `ast_run_saved_filter`). The server sends instructions on initialize. Company lookups match name, alias or ticker exactly, never a substring (decision 014). The public demo key can call the read tools but not briefs, over REST or MCP. A brief's model failure is an error (REST 502 or 503, MCP tool error), never answer text; no matching items gives a plain answer with no model call. The brief prompt carries today's date and each article's publish date, and sources are deduplicated by item, URL and title. End-to-end walkthrough on the live site (2026-12-19, a real user key): 7 REST briefs and 1 MCP `ast_brief` call answered with cited, dated sources in 1.6 to 3.5 s; `entity` and `date_from` filters narrow the sources; `limit` above 20 is capped at 20; a missing query gets a 400.
- A 401 says how to send the key, where keys come from, and links `llms.txt`, with a `WWW-Authenticate: Bearer` header.
- REST API under `/api/v1` with API keys; API explorer page; OpenAPI spec (`public/api/v1/openapi.json`, absolute server URL, brief documented; `src/app/api/v1/openapi.json/spec.test.ts` checks it names only existing routes). `/signals` and `/items` answer 400 for an unknown `signal_type` or a bad `limit`. `/items` returns each item's `importance_score` and takes `min_importance`; it answers 400 for any parameter it does not know (`offset` included); its cursor is opaque and carries the last row's `published_at` and `id`, so rows that share a timestamp are not skipped (a bare timestamp cursor from before Dec 2026 still works the old way); `count` is the rows on the page and `total` the exact match count. Signed-in users make and revoke their own keys on `/profile` (up to 3 active; decision 007).
- Invite-gated sign-in, access requests, and an admin tab (sources, entities, invites, pipeline). Admin > Entities edits aliases, ticker, segment and owners, and folds one entity into another.
- Invite and password-reset email links land on `/auth/set-password`, which signs the person in and asks for a password. All of them use the implicit flow (tokens in the URL hash), so a link works in any browser, not only the one that asked for it.
- Profile page (redesign merged as PR #201), watchlists, alerts and email digests. Settings include theme and ticker speed. The weekly digest ends with a card that invites readers to connect an agent over MCP (server URL, a link to make an API key, the setup guide), with an example question about a company from that digest.
- Discovery layer: `llms.txt` (llmstxt.org shape, with a quick start for agents: first call, key, MCP setup), MCP well-known file, OpenAPI, RSS, and site-wide Open Graph tags and JSON-LD (decision 011). No sitemap while every page needs sign-in.
- Accessibility pass (UX and a11y PRs merged through 2026-12-12) and two security passes (route auth hardening merged 2026-12-12, PR #206 review follow-ups closed 2026-12-14).
- Live on Vercel; `main` deploys to production.

## Checks
- `npm test`: 147 Vitest files, 1,616 tests, all pass (2026-12-20).
- `npm run typecheck` passes.
- `npm run build` passes with placeholder Supabase variables (57 routes); it fails with none set.
- `npm run lint`: ESLint with Next's recommended rules (`eslint.config.mjs`, decision 013). 0 errors, 153 warnings (2026-12-20), mostly `any` types and unused variables. `next build` also runs it, so a lint error fails the Vercel check.
- `AI review` workflow: Claude reviews each non-draft PR with read-only tools and `github-actions[bot]` posts approve or request changes; the check fails on request changes (decision 012). Live since 2026-12-18: Matt added the `CLAUDE_CODE_OAUTH_TOKEN` secret and allowed Actions to approve PRs, and its first run (on its own PR) posted an approval with counts. It is not yet a required check. No CI runs tests. The `protect-main` ruleset requires only the Vercel check.

## Constraints
- Public repo. `main` is protected by ruleset `protect-main`: PR required, Code Owner review on the paths in `.github/CODEOWNERS`, Vercel check, squash only, linear history, no bypass.
- Cloud PRs are authored as `WALTAHHH` and cannot get Code Owner approval; code-owned changes go through `waltahhh-claude` on Matt's PC.
- Matt runs SQL on the live database. Migration files `003` to `036`, with `011` used twice; `030` to `035` are applied live (Matt; `035` dropped `entities.parent_id` on 2026-12-16). `036` (saved filters) waits for Matt. The next free number is `037`.
- Ingestion and signal extraction run once a day (Vercel crons at 08:00 and 08:15 UTC).
- Supabase project ref `ekynojgesnxhjtblwbyq`.

## Next up
- Launch gate: Matt uses AST himself regularly (`docs/context.md`).
- Brief quality: skip the model call when nothing relevant matches. `match_content` has no similarity floor and returns one row per signal; fixing it needs a migration Matt runs.
- Agent-first review (2026-12-18): MCP tool fixes and clearer errors are built (decision 014). Still proposed, waiting on Matt: a public developer page, a key path for developers, per-key rate limits, OAuth on MCP for Claude.ai and ChatGPT, MCP registry listing, and tidying the local `mcp-server/` (no `package.json`, still 4 tools).
- Tester outreach, gated on quality.
- Phase 2: make `AI review` a required check in `protect-main` once it has run on a few more PRs (decision 012 lists the setup). Matt's step; the cloud proxy refuses ruleset writes.
- Bring lint warnings down (157 on 2026-12-18), then make `no-explicit-any` an error again (decision 013).

## Parked
- Gaming prediction markets (`docs/prediction-markets-spec.md`): waits for written permission from Polymarket or Kalshi.
- Earnings tag backfill for older stories: parked by Matt on 2026-12-15.

## Open questions
- Matt reports the login smoke test passed (invited email gets in, random one rejected). No record of it in the repo; should it become an automated check?
