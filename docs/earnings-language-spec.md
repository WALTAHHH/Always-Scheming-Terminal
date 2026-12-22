# Earnings language comparison: spec

Status: the drawer block is built for five companies (Roblox, Take-Two, Unity, Playtika, NetEase) with findings read by hand (decision 025). Automatic extraction, storage, REST and MCP are not built. Source chosen by Matt: free, public documents first (`docs/owner-decisions.md`).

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

Compare like with like only (letter with letter, release with release). Companies may hold copyright in these documents: show short quotes or a paraphrase with a link, and never return the full text. SEC EDGAR allows up to 10 requests a second and refuses clients whose User-Agent names no contact, so the fetcher needs a contact address that Matt chooses. Companies listed only outside the US have not been checked.

## Samples (read by hand, 2026-12-22)
- Roblox, Q3 against Q2 2026 letter: the opening gives user growth on the quarter (+12%), and the yearly fall (-9%) is on page 11; the 20%+ long-term growth target is not repeated; monthly payers went from +15% to -16% on the year.
- Take-Two, fiscal Q2 against Q1 2027 release: the headline no longer compares bookings with guidance ($1.60B against $1.62B to $1.67B); recurrent consumer spending went from -1% to -9% on the year.

No automatic version has been tested.

## Where it shows
1. Company drawer: a "What changed" block above Recent Coverage. Three changes on desktop, one on phones, the rest behind "Show more", with links to both documents.
2. REST and MCP: the same changes as structured data, after the drawer version reads well.

## How it is checked
- Every number and quote is found in its source document, with the count reported.
- Two identical documents give no changes.
- Matt marks each change in the first five comparisons useful or noise. Under half useful means it does not ship. On 2026-12-22 he marked all 8 Roblox and Take-Two changes useful; the 12 for Unity, Playtika and NetEase are not marked yet.

Storing comparisons needs a table (`supabase/`) and a scheduled or admin route, so those PRs wait for Matt.

## Later investigation: full call transcripts
They add analyst questions and unscripted answers. Before any use, AST needs a licence that covers showing derived output to paying users.
- EarningsCall (`earningscall.biz/terms`): terms appear to allow substantially transformed commercial output but not raw text. Read from excerpts only; get it confirmed in writing, with the plan it needs.
- Financial Modeling Prep: needs a separate display and licensing agreement.
- Quartr: sold by contract; redistribution terms not read.
- Transcripts on company investor sites can belong to a vendor. Check the notice in the file before collecting any.
