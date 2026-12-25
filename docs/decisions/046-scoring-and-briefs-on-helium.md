# 046: Scoring and briefs run on Gemini Helium, tagging does not

Date: 2026-12-25. Matt chose it after a side-by-side test.

## Context
Scoring, tagging and briefs all ran on `gemini-2.5-flash-lite`. Google has announced no end date for it, but `gemini-2.5-flash` stopped answering AST without warning. So five models got the same work through `/api/admin/model-comparison`: 44 stories to score, 60 to tag and 8 brief questions.

| Model | Signals (0.40 or more) | What stood out |
|---|---|---|
| gemini-2.5-flash-lite (was live) | 15 | Same 6 of 44 replies unreadable both times; one trailer scored 0.13 and 0.55 for two reports of it; a wrong filing date in a brief |
| gemini-helium | 13 | No failures, the best summaries and briefs; 2 of 60 tag calls passed the 4 s limit |
| gemini-3.8-flash | 15 | Also good; price doubles on 2027-01-01 |
| gemini-3.1-flash-lite | 13 | Scores moved most between runs; ends 2027-05-07 |
| gemini-3.5-flash-lite | 6 | Too harsh; cited a source that was not there |

## Decision
- Scoring and briefs use `gemini-helium` with minimal thinking. Tagging stays on `gemini-2.5-flash-lite`: it is far cheaper, and Helium sometimes passes the 4 s limit there.
- Model names and the settings each needs live in `src/lib/gemini-models.ts`. Newer models get no `temperature: 0`, which Google advises against for them.
- A brief's model call gives up after 20 s and is reported as an error. It had no limit.
- During ingest, scoring stops after 30 s for all sources and 10 s for one, which leaves AI tagging the last 10 s of its own budget. Stories left over wait for the daily extraction.

## Alternatives
- Everything on Helium: tags that time out are left for the next sweep.
- Staying until Google sets a date: a forced switch would come without a test.

## Consequences
- Scoring a story takes about 1.4 s instead of 0.5 s (slowest 4.8 s of 88 calls, against limits of 6 s in ingest and 10 s in the daily extraction). A brief's model call takes about 2 s.
- Cost at today's volume: about $0.50 a month for scoring and 0.3 cents a brief ($1.50 in and $7.50 out per million tokens, read 2026-12-25).
- The same story can score a little differently on a second run: 32 of 44 were identical, and one crossed the 0.40 line.
- Signals made before the switch keep their old scores.
- To go back, set `SCORING_MODEL` or `BRIEF_MODEL` to `FLASH_LITE_2_5`. Briefs then also get `temperature: 0`, which they did not send before.
