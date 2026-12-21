# 018: The untagged sweep runs as its own daily cron

Date: 2026-12-21. Field Notes handoff card C2 follow-up.

## Context
Card C2 asked for fewer than 3% of items older than 24 hours to be untagged. On 2026-12-21 Matt's check query found 351 of the last 30 days untagged (22.8%), against 365 on 2026-12-18. The sweep added in December ran at the end of `ingestAll`: at most 40 items, only if ingest had finished within 30 seconds, and only until 50 seconds. One run a day at 40 items cannot clear 351, and new gaps arrive daily (67 untagged items came from the first fetch of the frontier sources on 2026-12-20). Its result was only in the cron's HTTP response, which nobody reads, so `ingestion_logs` had nothing on it. The ingest route also started a second, older fire-and-forget sweep (20 items, judged by the company tag) after answering, which Vercel cuts off.

## Decision
- `/api/admin/sweep-untagged` runs `sweepUntaggedItems` on its own Vercel cron at 08:30 UTC, after ingest (08:00) and signal extraction (08:15). It has a 300-second function limit, stops starting AI calls after 240 seconds, retries up to 400 items with 8 calls at a time, and accepts the `CRON_SECRET` bearer (GET or POST) or an admin session (POST).
- Each run writes one `ingestion_logs` row with no source: untagged, retried, now tagged, no tag found, failed, and up to 5 distinct error messages.
- `/api/health` and the admin health tab count only rows with a source, so the sweep row does not hide a failed ingest as the latest run.
- The sweep counts items where the AI answered and neither it nor the rules found a tag (`noTagsFound`), apart from failed calls.
- Ingest no longer runs either sweep.

## Alternatives
- Raise the limit inside ingest: ingest has 60 seconds for every source, the AI tagging of new items and origin clusters, so the sweep would still get the leftovers.
- Mark items that can never be tagged with a placeholder tag so they stop counting: a fake tag would show in filters and the theme counts. Wait for the first runs' "no tag found" count to show whether such items are common.
- Run the old `/api/admin/retag-untagged` route on a cron: it reads only the newest 500 rows and treats "no company tag" as untagged, which is a different question.

## Consequences
- The 351-item backlog should clear in one or two runs, costing one Gemini call per retried item. Items with no tag found are retried every day while they are in the 30-day window.
- If "no tag found" stays high, C2's 3% target is out of reach for those sources without a tagger change; the log shows which.
- `vercel.json` changes, so the PR needs Matt's review.
