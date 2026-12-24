# 035: Leadership and shutdown categories; deals and layoffs read the title

Date: 2026-12-24. Follows 032, part of making signals trustworthy (Matt's "Fix signals first").

## Context
On the 308 items of 17 to 23 December 2026:
- Head changes at Halo Studios and Cyan had no category, so they could not become signals. Tencent's $487M into Ubisoft had none either.
- The closing of Destiny: Rising was a `layoffs` story by rule and a `product_launch` signal.
- Words in the article text gave wrong categories: a conference speaker's biography mentioned an old acquisition, so that notice scored 0.44, as high as an FTC lawsuit scores under 032. Of the six items that matched a deal or layoff word only in the text, one was a deal, and its title says so too.

## Decision
- New categories `leadership` and `shutdown`, from title rules and the AI tagger, with importance weights 0.15 and 0.20.
- `m-and-a` and `layoffs` rules read the title only. "User acquisition" and "acquisition, retention" do not count as deals. The AI tagger still adds what a title omits.
- Buying a stake counts as `m-and-a`; "is investing $" in the text counts as `fundraising`.
- The scoring prompt types a closing game or service as `platform_change`, never `product_launch`.

## Alternatives
- A `shutdown` signal type: clearer for readers, but `signals.signal_type` has a check constraint, so it needs a migration, a chip and API values.
- Requiring two deal words in the text, as earnings does: a biography can hold two.

## Consequences
- A deal or layoff named only in the article text now depends on the AI tagger, which runs after ingest scores importance, so its importance score stays low.
- Signals that rely on the AI tagger are made by the daily job, which skips a second signal of one type for a company within 7 days. A closing game and a store change are both `platform_change`, so one can hide the other there. Changing that check is a separate, code-owned change.
- This replaces the last line of 032, which said these two had no category.
- Items stored before this change keep their tags and scores.
- Signals made during ingest still send no watchlist alert (see 032).
