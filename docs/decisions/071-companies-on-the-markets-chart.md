# 071: Companies on the Markets chart

2026-12-31

## Context
The chart beside the Markets table compared My list, two indexes and five gaming ETFs. Matt asked to add companies from the table to it.

## Decision
- Each table row ends with a + button that draws the company on the chart. The button then takes the colour of the line, and pressing it again removes it. The company also gets a card above the benchmarks; tapping that card removes it.
- At most four companies at once. Four colours pass a check for being told apart from each other, on the light and dark backgrounds and by colour-blind readers. The two sets of five we tried failed it.
- A line keeps its colour until it is removed, and stays when the reader changes list or range. Added companies are not saved: like the benchmark picks, they reset on reload.
- Lines start at 100 and follow the same rules as the benchmarks, including the previous close on 1D.

## Alternatives
- The trend line itself as the button: nothing shows it can be pressed.
- A button in the phone list too: the row has no room for a third control, and the chart is off screen above it.

## Consequences
The table has one more column, so its cells are closer together below 1400px.
