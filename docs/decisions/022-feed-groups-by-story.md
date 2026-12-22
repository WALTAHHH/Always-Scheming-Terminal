# 022: The feed groups by stored story, and split stories are joined

Date: 2026-12-22. Matt asked for the feed to group by meaning and for one story to stop showing as two groups. Extends decision 021.

## Context
- The feed grouped items in the browser by title word overlap (`clusterItems`), while signals already used the links that ingest stores from embeddings (`content.origin_cluster_id`). The feed therefore split retellings and joined separate items with similar titles, such as GTA 6 vehicle guides.
- Ingest compares each item only with a story's first report. When the first two reports of a story sit just under the threshold, each becomes a story and collects its own repeats. The EA and Savvy merger did this: its first two reports are 0.7996 alike, and the story showed as two groups of three.

## Decision
- The feed and its story count group by `origin_cluster_id` (`groupByStory` in `src/lib/cluster.ts`). There is no title fallback: an item with no link is its own story.
- After linking items, ingest joins two stories when the average similarity between their items is at least 0.785 and together they span at most 72 hours. Pairs from one source count 0.175 less, so a series still needs 0.96. The most alike pair is joined first, and averages are taken again after each join.
- Stories from before the 7-day recheck window keep their origin: new reports can join one, but two of them are never joined.

## Measured
On the 1,800 newest live items (2026-11-18 to 2026-12-22), run in the browser with the same code:
- Joining added 26 links to the 210 that item matching makes. Read by hand, about 23 are the same story. The others are two VR showcases, two posts on layoffs in 2026, and two reports on play falling after the GTA 6 launch.
- At 0.76 it would add 46, with many wrong (a Steam Next Fest cancellation joined to a newsletter about it and other news). At 0.80 the EA and Savvy story stays split.
- On the 313 items the next ingest rechecks, title grouping gives 283 stories and this gives 272. It drops wrong groups (three GTA 6 vehicle guides, four PocketGamer trend posts) and has 21 groups that title grouping lacked or had only in part, two of them wrong. It loses two right ones: a repost by one source under a slightly different title, and the full set of 007 First Light sequel reports.

## Alternatives
- Lowering the item threshold: joins the same pairs, but every item then matches on one comparison, with no average to hold back a chance match.
- Joining on any one alike pair: chains different stories together.
- Clustering from scratch by average similarity: similar results, but it drops some correct links that item matching makes.

## Consequences
- No migration, and no extra reads: the join uses embeddings the run already loads, and took 0.1 s on 465 items.
- Because a lone item is a story of one, the join also links two single items between 0.785 and 0.80.
- Feed grouping follows the daily ingest. Items added by fetching one source stay ungrouped until the next full run.
- Links older than 7 days are not redone. Those from before decision 021 came from titles, so older days in the feed keep some wrong groups.
- Signals pick up the joined stories through the same links.
- Some stories still split: one of the four 007 First Light sequel reports is linked to a sales story instead.
