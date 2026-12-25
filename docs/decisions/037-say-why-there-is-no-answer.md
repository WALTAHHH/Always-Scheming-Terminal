# 037: Say why there is no answer

Date: 2026-12-24. Matt asked for better feedback than "no match": close stories, stories outside the date range, stories the caller has no access to.

## Context
Since decision 024 a brief with no close sources gave one message for every case. An agent had to read the text to learn that nothing was found, and could not tell "not covered" from "covered, but before your date_from". The demo key's 7-day notice never said whether anything older matched.

## Decision
- Every brief carries a `status`: `answered`, `not_answered`, `outside_dates`, `outside_company` or `no_match`. `brief` stays plain text a person can read.
- With no close sources, the search runs again without `date_from`, then without `entity`. Up to 3 stories it finds go in `closest`, with titles and dates in the text. No model call is made.
- When sources are close but do not answer the question, the model says so on its first line, which becomes `not_answered`. The text says what the sources do cover.
- Callers without their own key are told how many older stories or signals match, not which. Signals say "at least", because only the rows read are counted.
- A `date_from` that is not a date is an error, not an empty answer.

## Alternatives
- Writing the brief from the older stories anyway: the caller asked for a period, and the answer would look current.
- Listing near misses below the cutoff: for a question AST does not cover they are noise (decision 024).
- Naming a paid plan: none is on sale (decision 026). The notice can name one once limits follow the plan.

## Consequences
- An empty brief costs one or two more searches, no more model calls. It still counts toward the 50 a day.
- `not_answered` depends on the model following the instruction. If it does not, the status is `answered` and the text still says what is missing.
- When the question cannot be embedded, the brief is an error (since 2026-12-25, below).

## After the first live test (2026-12-24)
Ten questions on the live site got the expected status, with two weak spots, both changed:
- A question with two parts, one of them answered, came back `not_answered`. The model now always opens with one of three words, and `partly_answered` is a status of its own.
- A question about Ubisoft filtered to Nintendo said only that it was not answered. For `not_answered` with a filter, the search now runs once more without the filters, and stories closer to the question than any source go in `closest`.

## A failed search is not an empty one (2026-12-25)
In a test of eight brief questions, five that AST covers came back as `no_match` in one run and were answered in the next. A failed search fell back to the newest items, the similarity cutoff then dropped them all, and the brief said AST had nothing. A failed search is now tried once more and then reported as an error (REST 503). So is a question that cannot be embedded, and nothing falls back to the newest items any more. The likely cause is a database timeout when several searches run at once; that part is not fixed.
