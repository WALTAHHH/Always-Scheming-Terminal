# 029: PostHog counts how people and agents use AST

Date: 2026-12-24. Matt chose PostHog, for people and agents, over Google Analytics and Vercel Analytics.

## Context
PostHog has been on the site for some time, recording first page loads and clicks. Nothing recorded which actions matter, moves between pages were not counted, and agent use leaves only short-lived request counts. A/B tests are needed once AST has users.

## Decision
- Keep PostHog. It covers the site, the API and MCP server, and later A/B tests, on its free plan (1 million events a month, kept 1 year).
- `src/lib/analytics.ts` lists every named event and its properties. Components call `track`; story links carry `data-story` and one listener counts them.

| Event | Means | Properties |
|---|---|---|
| `story_opened` | A story opened in a new tab | `from`: feed, signals, company or alert |
| `company_opened` | The company drawer opened | `company` |
| `filter_saved`, `filter_applied` | Saved filters used | `saved_count` on save |
| `watchlist_changed` | A company followed or unfollowed | `action` |
| `api_key_created` | A key made on the profile page | none |
| `plan_interest` | A plan button sent its message | `plan`, `billing`, `from` (the page) |
| `access_requested` | An access request sent | `from` |
| `account_created` | A sign-up or an accepted invite | `how`: code or invite |
| `api_request` | A REST call with a working key | `route`, `method`, `status`, `ok`, `duration_ms`, `user_agent`, `access` |
| `$mcp_initialize`, `$mcp_tool_call` | An app connected over MCP, or called a tool | tool, failed or not, duration, app name, `access` |

- `src/lib/analytics-server.ts` counts agents from the server, after the answer has gone out. It leaves out questions, parameters, answers and error text. Calls without a working key are not counted, so stray traffic cannot use up the allowance. The MCP events use the names PostHog's MCP reports read, sent by our own code: their kit is in beta, records arguments and answers unless told not to, and adds an argument to every tool.
- terminal.always-scheming.fyi sends pages to .com, so one person is not counted at two addresses. API calls there are not redirected, because programs drop their key on the way.
- PostHog's code (about 120 kB compressed) loads after the page, in its own file, so nobody waits for it. Events before then are kept and sent once it arrives. Someone who leaves within a moment may not be counted.
- Page views include moves between pages. Coming back each week needs no event: PostHog works it out.
- Events never carry what someone typed, a key or an email. The account's email is on the person's profile in PostHog, as before. Page addresses are cleaned first (`src/lib/analytics-scrub.ts`), and the box showing a new key is left out of recordings.
- Signing in ties events to the account and signing out lets go of it. Admins carry `is_admin`, so reports can leave them out. Other accounts of our own are filtered in PostHog's settings, not named in this public repo.

## A/B tests, later
PostHog's feature flags and experiments, in the same project, with no second tool. Each test needs one question, one of the events above as its measure, and enough people: with a few dozen readers only a very large difference would show, so ask them instead.

## Alternatives
- Google Analytics: no A/B testing of its own since Optimize closed in 2023, and its rules ban data that identifies a person.
- Vercel Analytics: custom events need a paid plan, and no A/B testing was found in it.

## Consequences
- Ad blockers hide some people, so counts are a floor.
- The web app's own calls to the API carry no key and are not counted.
