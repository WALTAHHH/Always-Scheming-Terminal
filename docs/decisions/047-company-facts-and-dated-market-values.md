# 047: Market values are refreshed daily and carry a date

Date: 2026-12-25.

## Context
`entities.market_cap_b` was typed in by hand when companies were added and never updated: Ubisoft said 2.5B when it was worth 0.65B, Unity 8B when it was 23B. REST and MCP handed it out with no date, and signal scoring judged a story's size against it. Several tickers were wrong or dead too: four Korean companies had the KOSDAQ suffix instead of KOSPI's, for which Yahoo still answers with a wrong price.

## Decision
- A cron at 08:10 UTC, before signal extraction, reads every listed company's market cap from Yahoo in one call, converts it to USD and stores it with the time in `market_cap_as_of`. It accepts only the cron secret.
- A company Yahoo gives no value for keeps its last value and its old date, and is named in the run's log.
- Migration `043` cleared the hand-typed values and corrected the facts found on 2026-12-24. Stakes in `entity_ownership` carry a source link.
- NCSoft keeps its name in AST, with "NC" (its name since March 2026) as an abbreviation, because more readers and older stories use NCSoft.

## Alternatives
- Asking Yahoo when an agent calls: always current, but every agent call would depend on Yahoo, and scoring would still read the old column.
- Dropping the field: agents and scoring both use it.

## Consequences
- A wrong ticker shows as an old date or a name in the log, unless Yahoo answers for the wrong symbol, as it did for the Korean ones.
- Ownership stakes are not refreshed. They are as good as their source and its date.
