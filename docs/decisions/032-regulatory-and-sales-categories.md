# 032: Lawsuits, regulators and sales figures get a category

Date: 2026-12-24. Matt chose "Fix signals first" after a simulated customer review.

## Context
A story becomes a signal only when it has a company and a category (`shouldExtractSignal` and the daily extraction). No category covered lawsuits, regulators or sales figures, so the two reports that the FTC sued Roblox (2026-12-22) were stored, scored 0.12 and never rated. In the 100 newest items that day, 77 had no category. The gate already listed `regulatory`, but nothing produced it. Two keyword lists also had gaps: "to acquire" and "lays off" were missing, and "raises $" never matched, because its `$` was escaped twice.

## Decision
- Two new categories, `regulatory` and `sales`, from keyword rules and from the AI tagger. They also show in the feed's category filter.
- Rules that would be noisy in body text read the title only. Plain "sale" and "sales" are not keywords: store discounts would match.
- Importance weights: `regulatory` 0.30, like earnings and M&A; `sales` 0.20.
- No new signal type. The scoring prompt says lawsuits are `regulatory`, one company's sales are `earnings`, and market figures are `macro`.
- The keyword gaps are fixed.

## Alternatives
- Dropping the category requirement: every story naming a company would cost a model call, including reviews and game guides.
- A `sales` signal type: needs a chip, filters and API values for something `earnings` and `macro` can hold.

## Consequences
- On the 308 items of the last 7 days, the rules alone make 21 more items eligible for rating (about 3 more model calls a day). Three or four are weak, such as an interview that mentions a past funding round; the rubric still decides whether each becomes a signal.
- Items stored before this change keep their tags, so older stories do not become signals by themselves.
- Importance is scored from rule tags at ingest, so a story only the AI tagger recognises can become a signal but keeps a low importance score.
- Leadership changes and game shutdowns still have no category.
