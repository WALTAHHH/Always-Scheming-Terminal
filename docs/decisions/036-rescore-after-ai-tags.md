# 036: Importance is scored again after AI tagging

Date: 2026-12-24. Follows 032 and 035, part of making signals trustworthy (Matt's "Fix signals first").

## Context
The first run with the new categories (24 December, 08:00 UTC) made two signals: the FTC's lawsuit against Roblox (0.73) and the closing of League of Legends Esports Manager (0.55). It also showed three faults among its 51 items:
- Ingest scores importance from the rule tags, before the AI tags an item. "The top grossing mobile games of 2026" got `sales` from the AI and kept a score of 0.12. An agent that asks for `min_importance` never sees such stories.
- The AI called a store discount ("Pikmin 4 ... $20 off") `sales`, though its instructions say not to.
- A trademark dispute between two companies got no category. The instructions could be read as government action only.

## Decision
- Saving AI tags also saves a new importance score, from all the item's tags and its own source type.
- `sales` from the AI is dropped when the title offers a discount ("$20 off", "63% off", "discount").
- `regulatory` names legal disputes between companies.

## Alternatives
- Scoring importance only after AI tagging: an item whose AI call fails or is skipped would have no score.

## Consequences
- More items pass `min_importance` filters in the API and MCP, and saved-filter results show the new score. The site's feed works out its own scores from tags and does not change.
- Signals do not change through the new score: during ingest they are decided before AI tagging, and the daily job does not read importance.
- Items stored before this change keep their scores.
- Watchlist alerts stay as they are: Matt chose on 2026-12-24 not to alert on signals made during ingest.
