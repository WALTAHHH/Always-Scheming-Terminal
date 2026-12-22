# 021: Same-story matching uses embeddings

Date: 2026-12-22. Matt asked for differently worded reports of one story to be merged in signals. Replaces the match rule in decision 017; the column and its meaning stay.

## Context
Signals merged reports by title word overlap, and `origin_cluster_id` used the same rule. Measured on the 1,600 newest live items (30 days to 2026-12-21):
- Title overlap (0.3) linked 185 items. At least 52 of those links were wrong (embedding similarity under 0.78), mostly guides with similar titles such as "GTA 6 ... walkthrough". It also missed retellings such as "GameMaker lays off staff" and "GameMaker announces layoffs to provide a more sustainable future".
- Reports were undercounted for another reason: extraction skips a signal of the same type and company within 7 days, so most repeat reports never become signals. 8 of the 18 signals in that period had another report in the feed; only 1 showed it. The ranking's coverage boost (decision 009) therefore almost never applied.

## Decision
- Two items are the same story when the cosine similarity of their stored embeddings (title and body) is at least 0.80, or 0.96 when both come from one source. The 72-hour window and "compare with the first item" are unchanged. Title overlap is used only when an embedding is missing.
- 0.80 was chosen by reading the borderline links by hand: of about 50 between 0.80 and 0.845, roughly four in five were the same story. The wrong ones were mostly Game Awards round-ups, which rarely become signals. A cutoff of 0.84 would have split the EA and Savvy merger.
- Each ingest reassigns the last 7 days instead of 30, because each item's embedding is about 20 KB. Older items keep their links.
- `shapeSignals` merges signals that share a first report, as well as alike titles. `/api/v1/signals` counts every stored report of the story in `report_count`, so the coverage boost works.

## Alternatives
- Matching in SQL with pgvector: no embeddings to download, but needs a migration Matt runs. Worth doing if volume grows.
- Asking Gemini whether two items match: cost and latency for something the embeddings already answer.
- Lowering the title threshold: more wrong links, and still blind to retellings.

## Consequences
- No migration. Each ingest reads about 11 MB of embeddings (10 days at about 55 items a day).
- If embeddings can't be read, the run writes nothing and says so in the "Origin clusters" row.
- `ast_get_signals` over MCP merges by the same links, but its `report_count` still counts only merged signals: its route is code-owned and unchanged here.
- The news feed's own grouping (`clusterItems` in `Feed.tsx` and `LiveFeed.tsx`) still uses titles. (Changed by decision 022.)
- An item more than 7 days old when it is first stored is never linked.
