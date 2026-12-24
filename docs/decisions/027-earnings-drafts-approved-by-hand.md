# 027: Automatic earnings comparisons are drafts until an admin publishes them

Date: 2026-12-23. Matt chose drafts with approval, as a temporary step until automatic publishing is reliable.

## Context
Gemini 3.8 Flash found 12 and 14 of 20 hand-picked changes in two runs. Newer models found 16 to 18 (`docs/earnings-language-spec.md`). They still add filler, and the prompt was adjusted on the same documents.

## Decision
- `earnings_comparisons` (migration 041) holds one row per company and quarter. `found` is the model's list and never changes. `changes` is what an admin picked, null until published.
- The "Earnings comparisons" card in admin runs a comparison, saves it as a draft, and publishes the ticked changes, which can be reworded and reordered first. Publishing can be undone.
- `/api/earnings-changes?ticker=` returns the newest published comparison to anyone, never a draft, the model's list or its quotes. The drawer shows it when it is as new as the one in code, or newer.
- `gemini-helium` is the default model: as good as `gemini-4-carbon` in the test at half the cost.

## Alternatives
- Publish automatically, marked as AI: rejected for now because of filler and an unfair test.
- Keep writing by hand: does not scale past a few companies.

## Consequences
- Comparing `found` with `changes` after the reports due around February 2027 shows whether approval can be dropped.
- Until the scheduled check exists, someone pastes the two documents in.
- The hand-written comparisons stay in `src/lib/earnings-changes.ts` until newer ones replace them.
