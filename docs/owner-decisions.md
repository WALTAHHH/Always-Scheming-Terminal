# Owner decisions

Append-only. One dated line per decision, newest last.

2026-06  AST repositioned from a news feed to an investment-intelligence layer: free feed, paid agentic API, dataset moat.  (answered)
2026-12-12  Scheduled routes authenticate with `CRON_SECRET`, not the Vercel cron header. See decisions/006.  (answered)
2026-12-12  `main` protected by ruleset `protect-main`; Code Owner review required on the paths in `.github/CODEOWNERS`.  (answered)
2026-12-13  Sensitive-path PRs get their independent review before merge, not after.  (answered)
2026-12-14  AST joins the Web Factory handover; repo contract docs added.  (answered)
2026-12-15  Gaming prediction markets parked until Polymarket or Kalshi gives written permission to use its data; no Phase 1 build. See prediction-markets-spec.md.  (answered)
2026-12-17  Add an automatic PR reviewer as a GitHub Action (phase 2). See decisions/012.  (answered)
2026-12-18  Matt merged the reviewer and set it up (secret, Actions may approve PRs). Making it a required check waits until it has run on a few PRs.  (answered)
2026-12-18  Agent-first review: build MCP tool fixes and errors that teach (proposals 3 and 4) first; developer page, key path and OAuth wait. See decisions/014.  (answered)
2026-12-21  Build the public developer page at `/developers` (proposed 2026-12-18). It goes in behind sign-in first; making it public is a separate PR Matt approves. See decisions/019.  (answered)
2026-12-21  `/developers` is kept out of search engines and only `llms.txt` and the digest card may link to it, until Matt changes that.  (default)
2026-12-21  `/developers` carries no prices or plan names: "Early access, invite-gated".  (default)
2026-12-21  `/developers` states only limits the code enforces, so no per-key rate limits or scopes.  (default)
2026-12-21  Example questions on `/developers` use Tencent and Roblox; Matt picks any others.  (default)
2026-12-21  Quickstart snippets on `/developers` are run against the live site, with the output in the PR. Cursor's and Claude Desktop's requests were sent without opening those apps.  (default)
2026-12-21  Delete `mcp-server/`, the old local MCP server: 4 of the 7 tools, no `package.json`, not used by anything in the repo. `/api/mcp` replaces it.  (answered)
2026-12-21  Link `/developers` from the signed-in profile menu, above API explorer, and from the API explorer. The home and sign-in pages still do not link it.  (answered)
2026-12-21  Limit API use: requests per key, a lower limit and recent stories only for the demo key, the same for signals without a key, and a daily brief cap. See decisions/020.  (answered)
2026-12-21  The numbers: 60 requests a minute per key, 20 per visitor without one, 7 days back, 50 briefs a day per account.  (default)
