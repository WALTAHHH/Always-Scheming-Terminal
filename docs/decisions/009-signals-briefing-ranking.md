# 009: Signals panel is a ranked briefing

Date: 2026-12-15. Chosen by Matt (option A plus the briefing, from the terminal tabs and Signals proposal).

## Context
The Signals panel listed every signal newest first, at the same size and colour, so a minor story sat above a major one. Desktop also had a Feed / Signals / Split tab bar that mixed content with layout.

## Decision
- Desktop always shows the feed and the Signals column side by side; the column can be hidden. No tab bar.
- Signals are ranked by impact and split into a Top 3 (cards with the extractor's reasoning), up to 5 "Also notable" rows, and the rest collapsed. A Today (24 h) / This week (7 days) switch sets the window; This week is the default.
- rank = relevance × 0.5^(age in hours / 36) + 0.05 per extra report on the same story (max 0.15) + 0.10 if a company is on the user's watchlist. Code: `src/lib/signal-brief.ts`.
- `/api/v1/signals` gains `reasoning` (from the stored extractor output) and `report_count` (signals merged into the story). The API's own order stays newest first.

## Alternatives
- Two content tabs with a layout icon, or the Top 3 above the feed with no Signals view. Both shown to Matt and not picked.
- Pure relevance order: last week's big story would sit above today's.

## Consequences
The weights are judgement calls; tune them in one file. Duplicates are only merged when the existing title clustering puts them together, so two differently worded reports on one story can still both show.
