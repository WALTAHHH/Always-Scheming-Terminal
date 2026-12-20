# 015: Readers arrange the desktop feed and signals

Date: 2026-12-20. Requested by Matt ("give users the option of having signals on right and feed on left or vice versa... there's a hide button for signals but not for feed").

## Context
The desktop home page had the feed fixed on the left and signals on the right. Signals had a Hide button; the feed had none, so a reader could not see signals alone.

## Decision
- Two separate choices, both kept in the browser's localStorage like the theme and ticker speed, so they apply at once with no account write:
  - `ast.layout`: `split` (default), `feed` (signals hidden) or `signals` (feed hidden, new).
  - `ast.layout.side`: `feed-left` (default) or `signals-left` (new), set by a Swap button in the signals header.
- Each column has a Hide button while both show. A hidden column leaves a slim tab on its own side that brings it back. Both columns can never be hidden at once.
- Columns swap with CSS `order`, so the feed is not remounted: scroll and loaded pages stay. The saved split width is the left column's share, whichever column that is.
- When the feed is on the right, the filter drawer's left-edge pull tab is not shown, because it would cover the signals column. The feed toolbar's Filter button still opens the drawer.
- Phones are unchanged: the Signals, Feed and Markets swipe tabs.
- The digest deep link (`?view=signals`) still opens the split view.

## Alternatives
- Store the choice on the account (`user_preferences`): follows the reader across devices, but needs a migration and a write on every click. Can be added later.
- A layout picker on the profile page: less discoverable than buttons on the columns themselves.

## Consequences
Old saved `ast.layout` values keep working (`signal` from the removed tab bar still opens the split). A reader who swaps sides on one browser sees the default on another.
