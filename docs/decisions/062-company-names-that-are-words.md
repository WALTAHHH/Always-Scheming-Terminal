# 062: Company names that are ordinary words

Date: 2026-12-28. Matt asked for this after the Coinbase fix (decision 061).

## Context
Names matched in any case and in any setting. "King's Field" and "King of Meat" linked to Activision Blizzard (King makes Candy Crush), the DICE Awards to EA (DICE makes Battlefield), "best meta build" to Meta, and Marvel Snap to Snap. Checked against all 13,387 stories in the feed on 2026-12-28: 67 links came only from such words, and 64 of those were wrong.

## Decision
- Names that are also words (King, DICE, Epic, Snap, Unity, Meta, Apple, Marvel, Discord, Riot, Rockstar, Valve, Voodoo) match only as written, capitals included.
- King, DICE, Epic, Snap and Unity also skip known other uses, such as "the King", "King of", "King's Field", "DICE Awards" and "an Epic". The list is `WORD_NAMES` in `src/lib/entity-alias-match.ts`, which now also holds the NC rule.
- This replaces the 2026-12-15 choice to leave "meta" linking to Meta.

## Alternatives
- Ask the AI tagger to decide: it reads only the first 500 characters, and costs a longer prompt on every story.
- Drop "King" and "DICE" as names: loses about 60 right stories.

## Consequences
- The list of other uses is kept by hand. A new game called "King Something" links to Activision Blizzard until it is added.
- "Dice" for the studio no longer matches (one story of the 67); two stories about Vince Zampella at the DICE Summit would not link to EA today unless EA is named.
- Only new stories follow the rule. The 64 wrong stored links are removed with SQL that Matt runs.
