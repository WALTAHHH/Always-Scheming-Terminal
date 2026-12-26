# 056: The company drawer uses its full width below the chart

Date: 2026-12-26. Matt saw wasted space under the chart and chose this layout from mockups ("Build it, with the game stocks line"). It changes where 030 puts things on wide screens. The reading order and the phone layout stay.

## Decision
- From 1024px, signals sit beside the chart, and the chart grows to match their height. Recent coverage then runs across the full width in two columns (six headlines, five on phones), and earnings changes put each change on one row: what changed, then the two quarters.
- With fewer than two signals, coverage stays beside the chart, or the left side would be the empty one. Space that is still left over stays empty.
- Companies with no chart use the full width for coverage and set their signals side by side.
- One line under the chart, on phones too, gives the change of ESPO (a gaming ETF) over the same days as the company's own chart, so a reader can tell a company's move from the sector's. The line is left out when the fund or the company's own chart does not load, when the fund has no price near either end of that chart or no known change for the day, and on 1D for listings outside US dollars, whose sessions are at other hours.

## Alternatives
- Key financials under the chart: Yahoo's figures come without a period or a reporting currency, and a wrong figure costs more trust than an empty space.
- Companies in the same segment: Roblox's would be Apple, Google and Amazon.
- Earnings changes under the chart: only five companies have them, and two quarters side by side are cramped there.
- A chart that stays in view while scrolling: the space is still empty when the drawer opens.

## Consequences
- Opening a listed company or changing the range asks for one more quote, kept by the browser for 5 minutes (2 for 1D) and shared with the Markets list (`src/lib/stock-client.ts`).
- Opening all headlines beside the chart (fewer than two signals) still leaves space under it.
- The fund's return is in dollars and a foreign share's is in its own currency, so the two are a rough guide, not a measured difference.
