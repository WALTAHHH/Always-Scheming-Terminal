# 024: Briefs leave out loosely related items

Date: 2026-12-22. Matt asked for briefs to stop pulling in loosely related stories.

## Context
`match_content` returns the nearest items however far away they are. 15 questions were run on the live site on 2026-12-22 with 20 sources each:
- 5 questions AST has no news on (pasta, the Federal Reserve, football transfers, vaccines, chess): the closest item scored 0.49 to 0.56, and each still got 20 sources and a model call.
- "Take-Two earnings guidance" since 15 December: 20 sources, the closest at 0.56, none about guidance.
- Questions AST does cover: the items that answered them scored about 0.60 to 0.88. For the GTA 6 question, none of the 14 sources below 0.57 helped answer it.

"Recent layoffs" since 15 December got only 7 items, none about layoffs. That is a second fault: the search uses an approximate index that checks about 1 of its 100 lists, then drops items outside the dates. On 5,000 made-up vectors with a 7-day filter it found 72 of the 300 best items.

## Decision
- A source needs a cosine similarity of at least 0.57 to the question (0.58 since 2026-12-23, see the update below; `MIN_BRIEF_SIMILARITY` in `src/lib/brief.ts`). With none left, the brief says AST has nothing that matches, and no model call is made.
- An item without an embedding is left out. If embeddings cannot be read, nothing is dropped.
- The cutoff is in the app, so it can change without a migration.

## Alternatives
- A cutoff inside `match_content`: every change would need Matt to run SQL.
- A cutoff relative to the best item: helps the EA and Savvy question (best 0.88, side stories near 0.61), but rests on one example.

## Consequences
- Weak matches still pass when they share a company or topic: the Unity pricing question keeps Unity stories at 0.58 to 0.66 that do not mention pricing.
- The approximate index still needs a migration. Until then a brief with `date_from` can miss good items, and now says so instead of using poor ones.
- The number fits `gemini-embedding-001` at 1,536 dimensions. A new embedding model needs a new measurement.

## Update 2026-12-23: search fixed, cutoff 0.58
Migration 040 is live and 12 questions were run again on the live site:
- "Recent layoffs" since 1 December went from no sources to 20, among them GameMaker, Moon Active, Playrix and Playtika. "GTA 6 sales and launch" now gets launch sales reports at 0.70 to 0.74; the old search's best was 0.67 and none gave sales.
- The better search also finds slightly closer items for questions AST has no news on. Three passed 0.57 for the chess question (0.577 at most) and one for Take-Two guidance since 15 December (0.571). None helped.
- The cutoff is now 0.58, which drops those four. For the other questions it drops only the last four items on layoffs since 15 December (0.575 to 0.579), none of which report layoffs at a studio.
