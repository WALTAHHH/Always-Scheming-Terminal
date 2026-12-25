# 042: A story whose scoring fails is tried again

Date: 2026-12-24. Matt approved it. Follows 039, part of making signals trustworthy.

## Context
The daily extraction marked every item it handled as processed, including those whose Gemini call failed or whose signal could not be stored. Those stories never became signals, and only that run's response said so. During a Gemini outage it would have lost the day's stories.

## Decision
- A failed item is left unmarked and stays in the queue while it is less than 3 days past ingest (`src/lib/signal-retry.ts`). After that it is marked, as before.
- Only marked items count as progress when a batch decides whether to start the next one. So failed items are retried at once while other items move, and a batch where everything fails stops.
- A batch stops taking items after 220 s and leaves the rest queued, so a slow model cannot use up the 300 s limit before alerts are sent.
- Ingest marks an item only once its signal is stored or its score is too low. Before, a failed insert there lost the story too.
- The run's response says how many items were left (`leftForRetry`).

## Alternatives
- Retrying the call inside the loop: a Gemini outage would double the time of each item and could pass the 300 s limit before alerts are sent.
- Counting attempts per item: exact, but needs a migration.

## Consequences
- A signal made on a retry sends its alerts then, up to 3 days late.
- An item that can never be scored costs a few extra calls over 3 days (at most 3 per daily run).
- Each run reads the 100 newest unmarked items, and items without a company or category also stay unmarked. A failed item older than those 100 is not retried.
- No migration.
