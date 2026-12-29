# 066: A three-step guided tour on the first visit

Date: 2026-12-29. New people set a password and landed on the full feed with no explanation. Claude proposed one quiet "follow a few companies" strip; Matt chose a guided tour that greys out the page and lights up one part at a time, with a way to skip it.

## Decision
- Three steps: the feed, the signals, then the ticker with the Markets link (`src/components/GuidedTour.tsx`, words in `src/lib/tour.ts`).
- Phones have no ticker and show one tab at a time, so each step opens its tab, and the last one is the Markets tab.
- It opens on the first plain visit to the home page. A link that carries something (a company, a filter) opens as asked, and the tour waits.
- "Seen" is kept in the browser, so there is no migration. Everyone sees it once, people who already have an account included, and once more on a new device.
- "Take the tour" in the account menu runs it again.
- While it is open nothing behind it can be clicked and page shortcuts are off. Escape skips; the arrow keys move between steps.
- PostHog counts how it ended and at which step (`tour_closed`).

## Alternatives
- The follow strip: lighter, but does not say what each part is.
- A tour library: a new dependency for one overlay and a card.
- "Seen" on the account: right across devices, but needs SQL.

## Consequences
- The steps find their parts by `data-tour` names. A part that is renamed or hidden is not lit, and the card then sits in the middle.
- A tour of the Markets page may follow later (Matt, 2026-12-29).
