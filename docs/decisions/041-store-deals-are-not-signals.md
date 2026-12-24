# 041: Store deals are not signals

Date: 2026-12-24. Matt saw "Pikmin 4 is one of Nintendo's best Switch games, and it's $20 off" third in the day's signals: "that's bad, no one cares about sales".

## Context
- Decision 032 added the `sales` category (sales figures), and the AI put this deal in it. That made the item eligible for the daily extraction, where the model called the price a `macro` signal and scored it 0.48. On a quiet day that ranked third.
- Decision 036 drops `sales` from deals when an item is tagged. This item was tagged an hour before that change, and nothing after tagging checked for deals.

## Decision
- `isStoreDeal` (`src/lib/store-deal.ts`) recognises a deal by its title: a price or percentage off, "is on sale", seasonal sales, lowest prices, deal lists. Titles that also report sales figures, shares, fees or a legal case are news.
- A deal is scored as commentary, which caps it at 0.35, below the 0.4 a signal needs. This holds for ingest and the daily extraction. The prompt also says so, for deals the title does not give away.
- Stored signals from deals are left out wherever signals are shown: the site, REST, MCP, the company drawer and company watch. Nothing is deleted.
- The tagger uses the same rule to keep `sales` for sales figures.

## Alternatives
- Deleting the stored signal: works once, and any deal stored later would need it again.
- Removing the `sales` category: sales figures would stop becoming signals.

## Measured
356 different live titles from 17 to 24 December: 6 match. Five are store deals; one is a conference ticket offer ("save up to £150"), which is not a signal either. No news title matched.

## Consequences
- A deal whose title hides it ("our favorite on-sale gifts") depends on the prompt, which could not be tested against the live model.
- Deals stay in the news feed.
