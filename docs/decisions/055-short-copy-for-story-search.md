# 055: Story search compares a short copy first

Date: 2026-12-26. Matt asked how to fix the slow search behind briefs.

## Context
- `match_content` compared a question with every story's full 1,536-number embedding (migration 040), because the approximate index missed stories in short date ranges.
- On the live database on 2026-12-26: 13,372 stories, 97 searches at 1.9 s on average, 7.7 s at worst, and almost no reads from disk. The database ends a search at 8 s, which briefs reach when several run at once.
- `gemini-embedding-001` embeddings are made to be cut short. Tested on the live stories with 10 of them as questions: how far down a short copy puts the 30 truly closest.

| Numbers kept | in the first 100 | 200 | 400 | worst place |
|---|---|---|---|---|
| 256 | 242 of 300 | 268 | 283 | 1,971 |
| 512 | 291 of 300 | 299 | 300 | 273 |

## Decision
- Migration 047 keeps the first 512 numbers of each embedding in `content_search`, stored inside the row (about 2 KB a story, 35 MB now). A trigger on `content` keeps it in step.
- `match_content` compares every story's short copy, then ranks the closest 500 (or ten times the number asked for) with the full embedding. Dates and company still filter first. Name, arguments and columns are unchanged, so the app is too.

## Alternatives
- 256 numbers: misses too many.
- Half precision (`halfvec`): 15 MB instead of 35 MB, but took twice as long in a local test.
- An HNSW index: faster still, but approximate, and it needs care to stay right with date and company filters.
- A larger database: a monthly cost for the same slow comparison.

## Consequences
- On 13,372 made-up stories locally, a search went from 72 ms to 15 ms, and live the check measured 34 ms a search on 2026-12-26, with all 300 of the closest stories found. Searches from the app had averaged 1.9 s, partly from several running at once, so the two are not a like-for-like comparison.
- Only the app's server role can run the search now: `content_search` is closed to signed-in and signed-out visitors, and neither used it.
- The time still grows with the archive. If it gets slow again, the next step is an index on the short copies.
- A story can be missed if its short copy ranks below 500. The test used stories as questions, not typed questions, which can behave differently. `supabase/ops/047_check.sql` repeats it.
- A new embedding model needs the short copies rebuilt and this test run again.
