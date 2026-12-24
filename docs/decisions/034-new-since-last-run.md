# 034: Scheduled agents get only what is new, by a cursor they keep

Date: 2026-12-24. From Matt's request to turn the simulated customer review into work: "my scheduled agent gets only what is new since its last run, one entry per story".

## Context
An agent that ran daily had to ask for a date range and remove what it had seen. Dates do not work for that: an article can reach AST days after it was published, and one story arrives as several reports.

## Decision
- A new MCP tool, `ast_get_new_stories`, and `GET /api/v1/new-stories`. Each answer carries a `cursor`; sending it back returns what arrived after it.
- The cursor is a place in arrival order (`ingested_at`, then id), not a publish date.
- One entry per story, by `origin_cluster_id` (decision 021). New reports of a story that arrived before the cursor are counted in `repeats_left_out`, not returned.
- Items are held back 30 minutes, because tags, story grouping and signals are added after an item is stored and the cursor never returns to it.
- The demo key can use it, within its 7 days.

## Alternatives
- AST remembers each key's last run: needs a table, and an answer lost on the way would be marked as read.
- Returning repeats with a flag: agents would have to filter again, which is the job this removes.

## Consequences
- No database change.
- A later report that adds a real development to an old story is left out. `repeats_left_out` shows that there was one.
- A tag or signal added more than 30 minutes after arrival can be missed when filtering by company or theme.
- Linking each story to its original filing or announcement is separate work.
