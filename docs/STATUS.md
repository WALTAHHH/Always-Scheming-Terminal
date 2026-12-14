# Status

As of 2026-12-14. Last commit on `main`: 2026-12-13 (retag chaining fix, PR #209).

## Built
- Ingestion from RSS sources (19 per Matt), with Gemini tagging and importance scoring. Pipeline: ingest, extract signals, retag (decision 003).
- Feed, signal panel, and a company drawer covering about 75 companies.
- PWA and mobile support.
- RAG `/api/v1/brief` endpoint and an MCP server with 4 tools (`ast_brief` and item, entity and signal lookups).
- REST API under `/api/v1` with API keys; API explorer page; OpenAPI spec.
- Invite-gated sign-in, access requests, and an admin tab (sources, entities, invites, pipeline).
- Profile page (redesign merged as PR #201), watchlists, alerts and email digests.
- Discovery layer: `llms.txt`, MCP well-known file, OpenAPI.
- Accessibility pass (UX and a11y PRs merged through 2026-12-12) and two security passes (route auth hardening merged 2026-12-12, follow-ups closed 2026-12-14).
- Live on Vercel; `main` deploys to production.

## Checks
- `npm test`: 77 Vitest files, 1,079 tests, all pass (2026-12-14).
- `npm run typecheck` passes.
- `npm run build` passes with placeholder Supabase variables (45 routes); it fails with none set.
- `npm run lint`: not set up (no ESLint config).
- No CI workflow. The `protect-main` ruleset requires the Vercel check on every PR.

## Constraints
- Public repo. `main` is protected by ruleset `protect-main`: PR required, Code Owner review on the paths in `.github/CODEOWNERS`, Vercel check, squash only, linear history, no bypass.
- Cloud PRs are authored as `WALTAHHH` and cannot get Code Owner approval; code-owned changes go through `waltahhh-claude` on Matt's PC.
- Matt runs SQL on the live database. 28 migration files, `003` to `029`, with `011` used twice.
- Ingestion and signal extraction run once a day (Vercel crons at 08:00 and 08:15 UTC).
- Supabase project ref `ekynojgesnxhjtblwbyq`.

## Next up
- Launch gate: Matt uses AST himself regularly (`docs/context.md`).
- End-to-end `ast_brief` walkthrough.
- Tester outreach, gated on quality.
- Self-serve API-key request form, which unblocks the paid API.
- GEO and AI-discoverability work.
- Phase 2 reviewer GitHub Action, due 2027-01-15 or after 10 merged factory PRs, whichever is first (`web-factory/framework/agreements.md`).
- Open PRs: drawer focus trap (#205), profile visual baseline (#182).
- Open issues: 8, mostly a11y and polish from June and October 2026.
- Set up `lint`.

## Open questions
- Matt reports the login smoke test passed (invited email gets in, random one rejected). No record of it in the repo; should it become an automated check?
- Is `waltahhh-claude` a collaborator on this repo yet?
