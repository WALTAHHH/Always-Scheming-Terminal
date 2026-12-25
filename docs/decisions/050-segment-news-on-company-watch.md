# 050: Company watch also shows news from followed segments

Date: 2026-12-25. Matt saw a Roblox story in the bell that company watch did not show. The bell alerts on followed companies and followed segments; the page covered only companies. Matt chose "Yes, in its own section".

## Decision
- A section below the companies lists news about companies in the reader's segments that they do not follow, newest first, ten at once.
- It uses the bell's rule: the reader's own alert setting, or 0.65 without one. So a segment alert can be found on the page.
- Companies the reader follows, and studios those control, stay out of it: their news is already above.
- The headline count and the "nothing material" verdict stay about followed companies only. So does the morning email.
- Each alert in the bell says whether it came from a followed company or a segment, and which segment.

## Alternatives
- Only explaining it in the bell: the page the bell links to would still lack the story.
- Treating every company in a segment as followed: dozens of quiet companies would bury the followed ones.

## Consequences
- The section can hold more than the bell: signals made while news is collected send no alert (decision 036), and the bell keeps at most 10 segment alerts from each run.
