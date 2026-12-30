# 069: Big private company news is a signal

Date: 2026-12-30. Chosen by Matt from a list of the stories it would have added in the past month.

## Context
- Relevance is mostly the effect on a listed company's share price (decision 010). Confirmed news about a major private company that affects no listed one scores 0.37, and reported news 0.29, so neither reaches the 0.40 a signal needs.
- Epic, Valve, Playrix and, since it left the stock market, Electronic Arts are all in that position.

## Decision
- Such a story is raised to 0.40, the lowest score a signal can have, when all of these hold: it is news, the model rates listed impact 0, scale 2 or more and certainty 1 or more, its type is acquisition, fundraising, layoffs, leadership, regulatory or shutdown, and no company tagged on it is listed.
- Product launches stay out, as do macro, platform change and earnings stories.
- The rule is `liftPrivateNews` in `src/lib/signal-scoring.ts`, inside the one scoring function, so ingest, the daily extraction and the admin checks all follow it. The prompt, the formula and the threshold do not change.

## Measured
The 184 stories from 27 November to 30 December that had a company and a category were scored four times with the live prompt. The rule adds the same three each time: Epic's Fortnite refunds, the merger of EA and Savvy Games Group, and Playrix's staff cuts.

## Alternatives
- Launches too: also adds HoYoverse's Petit Planet, a Moon Active puzzle game, OpenAI product news and footage of a cancelled Mass Effect game. Matt chose not to.
- A lower threshold for every story: lets in minor news about listed companies as well.
- Asking the model to judge private companies in the prompt: could move every other score.

## Consequences
- These signals rank below nearly all others, and are under every email alert level (the lowest is 0.45).
- A lifted signal's score is higher than its ratings add up to. The ratings are stored and returned unchanged.
- The number may grow: many stories from before 21 December had no category and were never scored, and the tagger now gives most such stories one.
- Smaller private companies still miss (Cypher Games raising $75 million, scale 1), and so does news typed as a launch.
- Stories already scored are not scored again.
