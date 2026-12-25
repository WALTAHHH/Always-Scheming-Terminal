# 051: Briefs search the period a question names

Date: 2026-12-25. Matt said yes after a live test: asked which studios announced layoffs this month, a brief found only stories from September and earlier.

## Context
The story search matches on subject. "This month" in a question changed nothing about which stories it found, so the closest layoffs won, whatever their date. The model then rightly said they did not answer. `date_from` fixes it, but a caller has to know to send it.

## Decision
- Without a `date_from`, the period in the question sets one: today, yesterday, this or last week, month or year, "last 30 days", "since October", "in September", "in 2025" (`src/lib/question-period.ts`).
- For a period that is over ("last month"), stories published in it come first and later ones fill the rest, because sales figures and results are often reported afterwards. The prompt allows such later reports too.
- The answer's `period` gives the words and the dates, so a caller can see what was searched. With no stories in the period the status is `outside_dates`, with the closest earlier ones.
- `date_from` always wins.

## What it leaves alone
- Quarters: a company's quarter is reported in the next one, and fiscal years differ.
- Questions that look ahead ("releasing this month", "expected in 2026"): the news came before the period.
- "Before last month" and words like "recently". The prompt already prefers recent stories.
- Two periods, or "compared with last year": the search starts at the earlier one and has no end.

## Alternatives
- Asking the model for the dates: handles more wording, but adds a call and about 1 to 2 seconds to every brief, and can differ between runs.
- An end date in `match_content`: exact, but needs a migration. The 100 closest stories since the start are read instead.

## Consequences
- Weeks start on Monday, and days are UTC.
- In a long past period, a story in it can be missed when 100 later ones are closer to the question.
- A phrase the rules do not know works as before.
