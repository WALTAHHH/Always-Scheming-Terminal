# Prediction markets: spec

Status: deferred, 2026-12-15. Nothing is built. Matt parked the feature until a venue (Polymarket or Kalshi) gives written permission to use its data; see `docs/owner-decisions.md`. The decisions below were left open when it was parked.

## Why
AST tells investors what is happening in gaming. Prediction markets add one thing the feed cannot: a live, money-backed probability for an event that moves a company, such as "GTA VI sells 36M units before 2027" (Take-Two) or "Epic Games valuation reaches $X" (Epic). Shown next to the news and the share price, it answers "what does the market expect?" in one line.

## What exists (checked 2026-12-15)
Both venues list gaming markets, but most are pop culture, not investment signals.

| Venue | Gaming markets seen | Investment-relevant ones |
|---|---|---|
| Kalshi (category Culture, Video games) | 24 open: The Game Awards categories (GOTY at $6.6M volume, most others $2k to $120k), GTA VI units sold before 2027 ($4.0M) and before March 2027 ($171k), GTA VI Online release date ($1.5M), GTA VI PC release date ($81k). Earlier: GTA VI release date, trailers, radio songs, Metacritic score, 24-hour revenue record | Units sold, release and delay dates, PC and Online release dates, revenue record (all Take-Two) |
| Polymarket (tags `gaming`, `video-games`) | Epic Games valuation by Dec 31 ($86k, 10 thresholds), MLB The Show 27 cover athlete ($22k), Game Awards categories, GTA VI delay, launch-day record and story outcomes, plus esports match markets | Epic valuation, GTA VI delay and launch records |

Takeaways:
- Volume is concentrated in GTA VI and The Game Awards. Outside those, most markets trade under $100k and many sub-markets show no volume.
- The useful set is small: perhaps 5 to 15 open markets at a time, almost all about one company. Esports, cover athletes, awards and soundtrack markets are noise for an investor.
- Markets come and go weekly, so any list must be easy to update.

## What the APIs give
| | Polymarket | Kalshi |
|---|---|---|
| Read API | Gamma API `gamma-api.polymarket.com` (`/events`, `/markets`, filter by `tag_slug`), CLOB API for prices and order books | Trade API v2 `external-api.kalshi.com/trade-api/v2` (`/series`, `/events`, `/markets`, order books) |
| Auth for reads | None | None for market data |
| Fields we need | question, slug, outcomes, `outcomePrices` (probability), volume, liquidity, endDate, closed, resolution | ticker, title, yes price (probability), volume, close time, status, result |
| Published limits | `/events` 500 requests per 10 s, `/markets` 300 per 10 s | Tiered, not stated for public reads |
| Cost | Free | Free |

A daily or hourly fetch of 15 markets is far inside every limit.

## Terms: the real constraint
This is a reading of the terms, not legal advice.
- **Kalshi.** The Developer Agreement limits API use to "facilitating a member's own trading", and says data may not be shared with third parties "without prior written authorization from Kalshi" (sections 3, 3.1, 3.7). The agreement assumes the user is a Kalshi member and does not define "facilitating", so how it applies to unauthenticated market-data reads is unclear. Read conservatively, showing Kalshi prices on AST, or selling them through the API, needs Kalshi's written permission.
- **Polymarket.** The licence in the Terms of Use (section 5.1) is personal and non-sublicensable and covers use of Polymarket's own site and features; showing data on a third-party site is outside it, and the builder program is what the terms carve out for third parties. Section 4.2 says capital-markets clients and market data distributors may not access or use the data, or resell or redistribute it, without a written agreement. If AST sells market data through its paid API it could count as a market data distributor, and then even Phase 1 access would need that agreement. The scraper ban covers the site; reading the Gamma API is not plainly scraping. Linking to a market with its current odds is lower risk than storing price history or reselling it, but neither is cleared.
- Trading on Polymarket's international site (polymarket.com, as opposed to the separate polymarket.us) is barred in the US and some other countries. AST would never trade or take bets; it would only show and link.

So: for Polymarket, link-out display on the free site is the most that is reasonable before written permission. For Kalshi, even display needs it. Anything in the paid API, `ast_brief`, or the long-term dataset needs a written OK from the venue first.

## Where it fits
| Surface | Fit | Proposal |
|---|---|---|
| Company drawer | Best. The drawer already shows the share price from `/api/stock/[ticker]`; a "Markets" block under it is the same shape | Phase 1 |
| Signal panel | Good later. A sharp move in a tracked market (say 15 points in a day) is a signal, but that needs stored history | Phase 2, after permission |
| Feed | Weak. Markets are not news items; mixing them in adds noise | No |
| REST API, MCP, `ast_brief` | Strong for agents ("what are the odds GTA VI slips?"), and the paid layer is where it earns money, but this is redistribution | Phase 3, only with a written licence |

## Phase 1 design (free site, link-out only)
- **Curated, not automatic.** An admin attaches a market to a company on the admin Entities tab: venue, market slug or ticker, and a short label ("GTA VI 36M+ units by 2027"). Auto-matching by keyword would pull in cover athletes and esports.
- **Read on demand, cached.** A route like `/api/markets?entity=<id>` fetches the linked markets from the venue and caches them in memory for 15 minutes, using the same in-memory cache pattern as the stock route. No price history is stored.
- **Drawer block.** Under the stock chart: label, probability as a percentage, volume, close date, and a "View on <venue>" link. Closed markets show the result for 30 days, then drop off.
- **Data.** One new table, roughly `entity_markets (id, entity_id, venue, venue_ref, label, active, created_at)`. Matt runs the SQL; it is committed as the next migration (030 at the time of writing; check `main` first).
- **Sensitive paths.** The table SQL (`supabase/`) and the admin write route (`src/app/api/admin/...`) are code-owned, so that PR goes through Matt and `waltahhh-claude`. The admin tab UI (`src/app/admin/page.tsx`), the drawer and the public `/api/markets` route are not.
- **Checks.** Unit tests for parsing each venue's response (fixtures saved from a real reply), a test that a failed venue call hides the block rather than breaking the drawer, and screenshots of the drawer at desktop and phone widths.
- **Size.** About two PRs: a small code-owned one (table and admin write route) and a drawer one.

## Phase 2 and 3 (only after permission)
- Phase 2: store a daily snapshot per market; raise a signal on large moves; show a 30-day sparkline.
- Phase 3: `GET /api/v1/markets` and an `entity` field on existing responses; a `markets` section in `ast_brief` answers; history becomes part of the dataset.

## Decisions for Matt
Each has a recommended option first, a default taken if there is no answer, a deadline and an undo rating.

1. **When to build**
   - Ask: build Phase 1 now, or after the launch gate (Matt using AST regularly)?
   - Options: A after the launch gate, as `docs/context.md` says for new features / B now
   - Default: A
   - By: 2026-12-22
   - Undo: easy
   - Blocks: Phase 1 build only.

2. **Which venue**
   - Ask: which prediction market do we use first?
   - Options: A Polymarket only; Kalshi waits for written permission / B both, with Kalshi added only after its written OK / C neither until both give written permission
   - Default: A
   - By: 2026-12-22
   - Undo: easy
   - Blocks: Phase 1 build.

3. **Where it shows**
   - Ask: where do markets appear in Phase 1?
   - Options: A company drawer only, admin-curated / B drawer plus a standalone Markets page
   - Default: A
   - By: 2026-12-22
   - Undo: easy (API use is Phase 3 and waits for written permission)
   - Blocks: Phase 1 design.

4. **Ask the venues for permission**
   - Ask: should AST contact Polymarket (builder program) and Kalshi for written permission to use their data in the paid API?
   - Options: A not yet, revisit when the paid API has customers / B yes, Matt sends a short note from his account; Claude drafts it
   - Default: A
   - By: 2027-01-15
   - Undo: easy
   - Blocks: Phases 2 and 3 only. Sending it is a message outside the project, so it needs Matt.

## Sources
- Kalshi video games category, https://kalshi.com/category/culture/video-games (read 2026-12-15, page dated 2026-12-09)
- Kalshi GTA 6 markets article, https://news.kalshi.com/p/gta-6-odds-kalshi-markets (2026-09-04)
- Polymarket Gamma API, `/events?tag_slug=gaming` and `tag_slug=video-games` (read 2026-12-15)
- Polymarket rate limits, https://docs.polymarket.com/api-reference/rate-limits
- Polymarket Terms of Use, https://polymarket.com/tos
- Kalshi market data quick start, https://docs.kalshi.com/getting_started/quick_start_market_data
- Kalshi Developer Agreement, https://kalshi-public-docs.s3.amazonaws.com/Kalshi-Developer-Agreement.pdf
- Covers, GTA VI trading on Kalshi and Polymarket, 2026-11-18
