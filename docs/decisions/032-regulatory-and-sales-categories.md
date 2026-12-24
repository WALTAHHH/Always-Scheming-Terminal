# 032: Lawsuits, regulators and sales figures get a category

Date: 2026-12-24. Matt chose "Fix signals first" after a simulated customer review.

## Context
A story becomes a signal only when it has a company and a category (`shouldExtractSignal` and the daily extraction). No category covered lawsuits, regulators or sales figures, so the two reports that the FTC sued Roblox (2026-12-22) were stored, scored 0.12 and never rated. In the 100 newest items that day, 77 had no category. The gate already listed `regulatory`, but nothing produced it. Two keyword lists also had gaps: "to acquire" and "lays off" were missing, and "raises $" never matched, because its `$` was escaped twice.

## Decision
- Two new categories, `regulatory` and `sales`, from keyword rules and from the AI tagger. They also show in the feed's category filter.
- Rules that would be noisy in body text read the title only. Plain "sale" and "sales" are not keywords: store discounts would match.
- Importance weights: `regulatory` 0.30, like earnings and M&A; `sales` 0.20.
- No new signal type. The scoring prompt says lawsuits are `regulatory`, and sales or player numbers are `macro`. They are not `earnings`: the daily extraction skips a company's second signal of one type within 7 days, so a sales story could have hidden real results.
- Regulators the AI tagger returns as companies (FTC, CMA and others) are dropped, so one FTC case does not hide the next one in that same check.
- The keyword gaps are fixed. "to acquire" and "raises $" read the title only.

## Alternatives
- Dropping the category requirement: every story naming a company would cost a model call, including reviews and game guides.
- A `sales` signal type: needs a chip, filters and API values for something `earnings` and `macro` can hold.

## Consequences
- On the 308 items of the last 7 days, this makes 16 more eligible for rating (7 regulatory, 7 sales, 2 M&A; about 2 more model calls a day). The rubric still decides whether each becomes a signal.
- Items stored before this change keep their tags, so older stories do not become signals by themselves.
- Importance is scored from rule tags at ingest, so a story only the AI tagger recognises can become a signal but keeps a low importance score.
- The 7-day repeat check still matches on any shared company name, so data firms tagged as companies (Newzoo, Sensor Tower) can make two market stories look alike. Changing that check is a separate, code-owned change.
- Watchlist alerts still go out only for signals the daily job makes, not for those made during ingest.
- Leadership changes and game shutdowns still have no category.
