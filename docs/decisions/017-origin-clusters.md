# 017: Origin clusters for near-duplicate stories

Date: 2026-12-20. Field Notes handoff card C9; Matt asked for it on 2026-12-20.

## Context
Several feeds run the same story (the dry run found 8 exact duplicate titles in 30 days and a 15+ item "Steam Next Fest" echo). Hermes needs to count independent origins, not echoes. The signals feed already merges same-story reports at read time (`clusterItems` in `src/lib/cluster.ts`), but items carried nothing an agent could group on.

## Decision
- New nullable column `content.origin_cluster_id` (migration 037), a foreign key to `content(id)` with `on delete set null`, with a partial index. An item that repeats an earlier story points at that story's first item; the first item, and any item with no match, keeps null. The API and MCP return `coalesce(origin_cluster_id, id)`, so every item has a value and distinct values count origins.
- Match rule is the signals feed's: title word overlap (Jaccard over `extractWords`, stop words dropped, company aliases folded) of at least 0.3 against the story's first item, published at most 72 hours before. Clusters are flat: an echo always points at the first item, never at another echo.
- `ingestAll` reassigns the last 30 days after the sources and before the untagged sweep (`src/lib/origin-clusters.ts`). It reads ids and titles only and writes only rows whose origin changed, grouped into one update per origin, so the first run after the migration is the backfill and later runs write a handful of rows.

## Alternatives
- Embedding similarity in SQL (the embeddings exist on every row): no threshold has been tuned for "same story", `match_content` has no similarity floor yet, and it would need a database function. The title rule is already in use and testable without a database; embeddings can replace it later behind the same column.
- Computing clusters at read time in the API: no migration, but a page of items cannot see the earlier stories it repeats on other pages, so counts would be wrong.
- Storing the root's own id on the root: one write per item instead of per echo, with no gain, since the API fills it in.

## Consequences
- Title overlap misses stories retold with different words and can join two stories that share most title words. The 0.3 threshold is the signals feed's, so both views agree.
- Items older than 30 days keep whatever they had; before this change that is null (each its own origin).
