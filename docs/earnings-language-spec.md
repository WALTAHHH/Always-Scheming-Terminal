# Earnings language comparison: spec

Status: the drawer block is built for five companies (Roblox, Take-Two, Unity, Playtika, NetEase) with findings read by hand (decision 025). Newer comparisons are drafted by Gemini (`src/lib/earnings-diff.ts`) from reports a daily check finds at the SEC (decision 028), and published by an admin (decision 027). REST and MCP are not built. Source chosen by Matt: free, public documents first (`docs/owner-decisions.md`).

## What it does
For one company, compare this quarter's document with last quarter's and report the changes an investor would want to know:
- **New** or **dropped** topics.
- **Reworded** topics.
- **Measured differently**: the same metric on another basis, such as growth on the quarter instead of on the year. This gave the best findings in the samples.
- **Direction changed**: growth turned to decline, or a decline got bigger.

A model extracts topics and metrics with their source sentence and picks the changes. Code checks that every quote and number is in the source, and drops any that is not. Counting hedging words was tried and is too noisy to show.

## Sources
| Document | Coverage | Use |
|---|---|---|
| Quarterly shareholder letter (8-K exhibit, or the company's investor site) | Roblox is the only tracked company found so far | First choice where one exists |
| Quarterly earnings release (8-K exhibit 99.1) | US-listed companies | Everything else |
| Full call transcripts | Licensed | Later investigation, below |

Compare like with like only (letter with letter, release with release). Companies may hold copyright in these documents: show short quotes or a paraphrase with a link, and never return the full text. SEC EDGAR allows up to 10 requests a second and refuses clients whose User-Agent names no contact, so the check gives the contact address Matt chose. Companies listed only outside the US have not been checked.

## Samples (read by hand, 2026-12-22)
- Roblox, Q3 against Q2 2026 letter: the opening gives user growth on the quarter (+12%), and the yearly fall (-9%) is on page 11; the 20%+ long-term growth target is not repeated; monthly payers went from +15% to -16% on the year.
- Take-Two, fiscal Q2 against Q1 2027 release: the headline no longer compares bookings with guidance ($1.60B against $1.62B to $1.67B); recurrent consumer spending went from -1% to -9% on the year.

## First automatic test (2026-12-22)
Two models that had not seen the findings ran the extract and compare steps on the same Roblox and Take-Two documents, once each. They were a small and a mid-size Claude model. Gemini, which AST runs on, was tested the next day (below).

| | Mid-size model | Small model |
|---|---|---|
| Of the 8 changes Matt marked useful, found | 7 | 5 |
| Found in part | 1 | 2 |
| Missed | 0 | 1 |
| Changes returned in all | 20 | 18 |
| Quotes found in the source | 35 of 35 | 32 of 32 |

- Both models missed that Roblox now opens with user growth on the quarter; the mid-size one reported the yearly fall but not the change of basis. The small one said the letter opens with two-year growth, which is wrong, and its quotes were still genuine. So the quote check does not catch a wrong description.
- The quote check must ignore spacing and end punctuation: an exact match wrongly rejected 2 genuine quotes. The looser check still rejected all 54 copies with one digit changed.
- The models also found true changes the hand reading left out, such as Take-Two's first guidance for the Grand Theft Auto VI quarter and Roblox bookings going from +8% to -12% on the year.
- Their order differs: of the 8 useful changes, the mid-size model put only one in a company's top three. The drawer shows three, so ranking needs work.

The trial version asks for what each document opens with and which comparison period it uses, because both models missed that. It also rejects a change that gives a number found in neither document.

## Gemini test (2026-12-23)
The trial card's route ran on all five companies' documents, two runs each on `gemini-3.8-flash`. `gemini-3.5-flash-lite` ran on Roblox and Take-Two only. The target is the 20 published changes: 8 that Matt marked useful and 12 not marked yet. One person's reading scored them.

| `gemini-3.8-flash` | Run 1 | Run 2 | Either run |
|---|---|---|---|
| Roblox and Take-Two, of 8 | 5 | 5 | 6 |
| Unity, of 4 | 1 | 1 | 1 |
| Playtika, of 5 | 4 | 2 | 4 |
| NetEase, of 3 | 2 | 2 | 2 |
| All 20 | 12 | 10 | 13 |

- `gemini-3.5-flash-lite` found at most 2 of 8 in a run, so it is too weak for this.
- The larger model takes 23 to 64 seconds a run. The checks rejected none of its changes.
- It missed results against the company's own forecast, slower or faster segment growth at Unity, a game no longer named (Sea of Remnants), and metrics moved from the quarter to the year or back.
- A claim can be true of the document and still mislead: it called NetEase's dividend new because the Q2 release does not announce one, but NetEase paid one for Q2.
- Three genuine quotes from the small model were rejected because the PDF stores its quote marks as letters. The check now ignores those.

The prompt then got a direct question for each kind of miss, and the same ten runs were repeated:

| `gemini-3.8-flash`, second prompt | Run 1 | Run 2 | Either run |
|---|---|---|---|
| Roblox and Take-Two, of 8 | 4 | 5 | 5 |
| Unity, of 4 | 2 | 3 | 3 |
| Playtika, of 5 | 3 | 4 | 4 |
| NetEase, of 3 | 3 | 2 | 3 |
| All 20 | 12 | 14 | 15 |

- These counts include Take-Two missing its own bookings forecast. Gemini found it both times, but the number check rejected it for writing the table's 1,620 million as 1.62 billion. The check now accepts that. As shown on the card, the totals were 11 and 13.
- The gain is small, close to the difference between two runs, and measured on the documents the prompt was adjusted for. It gained at Unity and NetEase and lost Roblox's dropped 20%+ growth target, which both earlier runs had found.
- Many of the other changes it lists are true and new to the hand reading, such as Roblox beating its bookings forecast. Others are filler, such as a changed accounting definition.
- So it is useful for drafts and not reliable enough to publish without someone choosing from them.

## Newer Gemini models (2026-12-23)
Matt suggested the model was the limit. The same prompt ran on two Gemini 4 models, two runs per company, 20 calls. Prices are from Google's pricing page.

| | `gemini-3.8-flash` | `gemini-helium` | `gemini-4-carbon` |
|---|---|---|---|
| Found, of 20, run 1 and run 2 | 12, 14 | 17, 17 | 18, 16 |
| Of the 8 Matt marked useful | 4, 5 | 6, 7 | 7, 6 |
| Seconds per run | 23 to 68 | 48 to 74 | 60 to 159 |
| Average cost per comparison | not measured | $0.17 | $0.35 |

- Both found what the older model kept missing: Roblox opening with growth on the quarter, the dropped 20%+ target, Sea of Remnants no longer named, and results against the company's own forecast.
- 28 changes were rejected. Read one by one, none looked made up. The causes were figures rounded from tables in thousands or millions, "$0" where the table prints a dash, sums the model did itself, and one quote put together from table cells. The check now accepts the first two, and the prompt forbids sums.
- With that change, a random figure in millions passes the check 3% to 5% of the time and one in billions 9% to 18%, on the Roblox and Take-Two documents. Plain percentages already passed 9% to 24%. The quote check matters more.
- The lists are still 7 to 10 long with some filler, such as changed accounting definitions. The prompt was adjusted on these documents, so the next reports are the fair test.

`gemini-helium` is the default.

## Where it shows
1. Company drawer: a block below the news and the chart (decision 030). Three changes on desktop, one on phones, the rest behind "Show more" for Pro readers (others see one, decision 031), with links to both documents.
2. REST and MCP: the same changes as structured data, after the drawer version reads well.

## How it is checked
- Every number and quote is found in its source document, with the count reported.
- Two identical documents give no changes.
- Matt marks each change in the first five comparisons useful or noise. Under half useful means it does not ship. On 2026-12-22 he marked all 8 Roblox and Take-Two changes useful; the 12 for Unity, Playtika and NetEase are not marked yet.

Drafts are stored in `earnings_comparisons` and published from admin (decision 027). An admin's ticks, order and wording are saved with the draft (decision 056). The daily check (decision 028) was tested on real filings on 2026-12-23: for each of the five companies it found all six quarterly reports from mid-2025 to November 2026 (30 of 30), each with the right quarter.

## Later investigation: full call transcripts
They add analyst questions and unscripted answers. Before any use, AST needs a licence that covers showing derived output to paying users.
- EarningsCall (`earningscall.biz/terms`): terms appear to allow substantially transformed commercial output but not raw text. Read from excerpts only; get it confirmed in writing, with the plan it needs.
- Financial Modeling Prep: needs a separate display and licensing agreement.
- Quartr: sold by contract; redistribution terms not read.
- Transcripts on company investor sites can belong to a vendor. Check the notice in the file before collecting any.
