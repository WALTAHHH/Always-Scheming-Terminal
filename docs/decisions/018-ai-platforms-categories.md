# 018: The AI tagger also picks platforms and categories

Date: 2026-12-21. Field Notes card C2 ("fewer than 3% of items older than 24 hours are untagged"). Matt chose this option.

## Context
On 2026-12-21, 351 items from the last 30 days (22.8%) had no `content_tags`. The ingest logs showed no AI errors. A manual run of the untagged retry sent 40 of them to Gemini with no failures, and only 7 got a tag. The AI returned only companies and themes. Platforms and categories came only from keyword rules, so an article about a console game that never says "console", or a review that is not titled as one, got nothing. Examples: an 80 Level Blender tool post, an actor's obituary, a "what we've been playing" column.

## Decision
- The AI prompt lists the rule platforms (mobile, console, pc, vr, web) and categories (earnings, m-and-a, fundraising, layoffs, release, interview, podcast, opinion), each with what it means. The AI returns the ones the article is about, and any value not on the lists is dropped (`AI_PLATFORM_MEANINGS`, `AI_CATEGORY_MEANINGS` in `src/lib/tagger.ts`; a test keeps them equal to the feed filter lists).
- AI platforms and categories are added to the rule tags, for new items at ingest and in the untagged retry; nothing is removed. The answer has four lists now, so the output limit went from 200 to 400 tokens, so a long answer is not cut off mid-JSON.
- The untagged retry takes up to 80 items a run, 8 at once (was 40 and 4), inside the ingest's 60 s budget.

## Alternatives
- A `content.tags_checked_at` column to mark items whose tagging ran, so items with nothing to tag stop counting as untagged: an honest metric, but no better tags for Hermes, and a migration.
- New broad categories (culture, tools): every item would get a tag, but the feed's filters would grow; not asked for.

## Consequences
- Some items still have nothing to tag (an obituary, a conference announcement), so C2's 3% may not be reached; the retry keeps picking them at random.
- Items tagged before this change keep their old tags. The retry only reaches items with no tags at all.
- The admin retag routes and the ingest route's own retag pass still use `tagItemWithAI`, which returns only companies and themes.
