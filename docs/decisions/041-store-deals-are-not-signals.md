# 041: Store deals are not signals

Date: 2026-12-24. Matt saw "Pikmin 4 is one of Nintendo's best Switch games, and it's $20 off" third in the day's signals: "that's bad, no one cares about sales".

## Context
- Decision 032 added the `sales` category (sales figures), and the AI put this deal in it. That made the item eligible for the daily extraction, where the model called the price a `macro` signal and scored it 0.48. On a quiet day that ranked third.
- Decision 036 drops `sales` from deals when an item is tagged. This item was tagged an hour before that change, and nothing after tagging checked for deals.

## Decision
- `isStoreDeal` (`src/lib/store-deal.ts`) recognises a clear offer by its title: a price or percentage off, "save $50 on", a lowest price, a list of best deals. Titles that also use words of business news (revenue, costs, shares, layoffs, fees, a price cut, a lawsuit) are news. A wrong match would hide a real story, so launches ("goes on sale for $799") and vague deals ("is on sale") are left to the prompt.
- A deal is scored as commentary, which caps it at 0.35, below the 0.4 a signal needs. This holds for ingest and the daily extraction. The prompt also says so, for deals the title does not give away.
- Stored signals from deals are left out of the signals list on the site, REST and MCP, the company drawer, company watch and the new-stories feed for agents. Nothing is deleted.
- The tagger uses the same rule to keep `sales` for sales figures.

## Alternatives
- Deleting the stored signal: works once, and any deal stored later would need it again.
- Removing the `sales` category: sales figures would stop becoming signals.

## Measured
356 different live titles from 17 to 24 December: 3 match, all store deals. Three other deals are left to the prompt. No news title matched, nor did 36 news headlines written to look like deals, many of them wrongly caught by a first, broader version.

## Consequences
- A deal whose title hides it ("our favorite on-sale gifts") depends on the prompt, which could not be tested against the live model.
- An item that already has such a signal still carries it where items are read with their signals attached: `/api/v1/items`, brief sources, alerts and the RSS feed.
- Deals stay in the news feed.
