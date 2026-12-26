# 058: The company drawer puts the chart first

Date: 2026-12-26. Matt: "let's have the chart come first before signals and coverage and such". This replaces the news-first order of 030. The rest of 030 and the full-width layout of 056 stay.

## Decision
- One order on every screen: price, chart, signals, recent coverage, earnings changes.
- Phones show the chart at the top. From 1024px it takes the left column (40%), with the signals to its right.
- Companies with no chart are unchanged.

## Alternatives
- Chart first on phones only: wide screens already show both at once, but the two would then read in different orders, and Matt named no screen.
- A full-width chart above everything on wide screens: pushes the news below the fold and undoes the use of space in 056.

## Consequences
- On phones the first signal starts about a chart's height lower.
- Nothing sits above the chart in the scroller any more, so a story's pop-up opens below its dot in the upper half of the chart and stays within the chart's sides.
