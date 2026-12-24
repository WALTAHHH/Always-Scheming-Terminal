# 030: The company drawer puts news first and looks it up by company id

Date: 2026-12-24. Matt chose the layout from mockups ("Build both").

## Decision
- One order on every screen: price, signals, recent coverage, chart, earnings changes. Wide screens put the chart in a second column beside the news. Earnings changes are deeper reading, so they come last.
- `/api/company-news?entity_id=` returns up to 3 signals from the last 30 days and 20 stories. It needs sign-in, like the feed. The drawer shows five stories and the rest on request.
- Stories are matched on `content_tags.entity_id`, not on names. Matching names as text made the ticker "U" pull in other companies, and only searched the stories the page had loaded.
- A story shown as a signal is left out of the coverage list.
- The chart's colour and percentage follow the chosen range, not the day.
- Loading, failed, signed out and empty each have their own message.

## Alternatives
- Exact name matching on the loaded stories: fixes "U", but still misses older stories.
- The public `/api/v1/items` and `/api/v1/signals` routes: they need a key or limit how far back a visitor sees, and take two calls.

## Consequences
- A story whose company tag was never linked to a company record does not show in the drawer. The admin page's resolution queue lists those.
- Opening a company costs one more request.
