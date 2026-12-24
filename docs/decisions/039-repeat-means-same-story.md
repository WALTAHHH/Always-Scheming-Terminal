# 039: A repeat signal means the same story, not just the same company

Date: 2026-12-24. Follows 032, 035 and 036, part of making signals trustworthy (Matt's "Fix signals first").

## Context
The daily extraction skipped an item when any signal of the same type about any of its companies was made in the last 7 days. That stopped repeat reports, but also hid a second, different story: another lawsuit against one company, or its second acquisition in a week. Nothing recorded what was hidden.

## Decision
- An item is a repeat when a signal of the same type about one of its companies in the last 7 days reports the same story (`src/lib/signal-dedup.ts`):
  - ingest linked both to one first report (`origin_cluster_id`), or
  - their stored embeddings are at least 0.785 alike, the average at which decision 022 joins two stories. This also covers retellings after the 72 hours in which ingest links reports, and follow-ups from one source. Without an embedding, title overlap decides.
- `earnings` and `product_launch` keep one signal per company in 7 days. A company reports results once a quarter, and launches are frequent.
- An item tagged `earnings` is scored before the check, no longer skipped on its tag. A layoff story that mentions a loss carries that tag, and an earnings signal that week hid it.
- If the lookup fails, the item is kept.
- The check on alike summaries is unchanged.

## Alternatives
- Dropping the company check: the signals views already merge linked stories, but retellings that ingest did not link would show twice.
- Asking Gemini whether two items match: one more call per pair, for something embeddings mostly answer.
- A shorter window: hides fewer stories, but still hides them for the wrong reason.

## Consequences
- 0.785 was measured on pairs of any two stories, not on pairs that share a company and a type, and there was no way to read live embeddings from the cloud. Watch the first week of signals for repeats.
- Two similar cases in similar words ("Texas sues Roblox over child safety" after the FTC did) can still count as one, through the embeddings or the summary check.
- The alert rule is unchanged, but each new signal the daily job stores can alert people who watch the company, so they may get a few more alerts.
- Some items that were skipped before now cost one Gemini scoring call each.
- Still open: an item whose scoring call fails is marked as processed and not tried again, so that story is lost.
- No migration.
