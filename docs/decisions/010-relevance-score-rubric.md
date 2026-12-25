# 010: Relevance score comes from a rubric of ratings

Date: 2026-12-16. Chosen by Matt after comparing old and new scores side by side in the admin preview.

## Context
Two code paths scored signals with different prompts (ingest: "0 = noise, 1 = market-moving"; the daily extraction route: "0.0-1.0" with nothing else), and neither said what a score meant. Scores bunched on a few round values (0.7, 0.75, 0.8), so the Signals briefing ranking was flat, and roundups and podcasts scored as high as the news they discussed.

## Decision
- One prompt for both paths: `src/lib/signal-prompt.ts`; the Gemini call, company context and threshold are in `src/lib/signal-scoring.ts`.
- The model rates the story, it doesn't pick the score: listed impact 0-3 (how much it could move a listed company's share price), scale 0-3 (who is involved), certainty 0-2 (rumour, reported, confirmed), and format (news, roundup, commentary).
- score = 0.05 + 0.55 × impact/3 + 0.25 × scale/3 + 0.15 × certainty/2, rounded to two decimals. Roundups and commentary (podcasts, interviews, opinion, analysis, reviews) are capped at 0.35. A title check backs up the model's format label; a commentary-style title doesn't override news the model rated as confirmed.
- The model gets company context from resolved company tags: listed or private, market cap, segment.
- Signals under 0.40 are not stored, on both paths (the daily route used 0.65 on the old scale; ingest stored everything).
- `raw_llm_output` carries the ratings and `scoring_version: "rubric-v2"`.
- Ingest stamps `signals_extracted_at` once it has scored an item, stored or not, so the daily route doesn't pay for a second Gemini call on it. (Since 042, an item whose signal could not be stored is left unstamped.)

- Email alert levels are rescaled to match (Matt, 2026-12-16): Top signals only 0.90 (unchanged), Balanced 0.75 to 0.65 (the default), Broad 0.50 to 0.45. Migration 034 moves stored values and the column default; rollback in `supabase/ops/034_rollback.sql`.

## Alternatives
- A written 0-1 rubric with bands: tried first in the preview. Scores still bunched at 0.75.
- Keeping two prompts: the two paths would keep disagreeing.

## Consequences
- News that only involves private companies tops out at 0.45, so it ranks below most listed-company news. That is intended for an investor audience.
- Signals stored before the switch keep their old scores, which ran higher (average 62 against about 40 in the preview). They age out of the 7-day briefing within a week; re-scoring them would be a database write that needs Matt's yes.
- Relevance now spans roughly 0.4 to 0.9, so the briefing's coverage (+0.05 per report) and watchlist (+0.10) boosts weigh a little more than before.
- The weights, cap and threshold are judgement calls; tune them in `signal-prompt.ts` and `signal-scoring.ts`. The admin "Preview new relevance scoring" button shows the effect of a change before it ships.
