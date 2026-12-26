# 034: Company watch gives each followed company a verdict, for admins first

Date: 2026-12-24. Matt chose "Build the page, just for me" from the design: a two-week trial, no email, no database change.

## Decision
- `/watch` splits the companies a person follows into "Changed" and "Nothing material", over 7 or 30 days. Anyone who is not an admin gets a 404. Admins reach it from the bell.
- The kind of event decides what is material, not the relevance score alone: a film trailer scored 0.55 in the week a game shutdown scored 0.47. Deals, funding, results, layoffs, leadership, regulators and market or sales figures always count. Product and platform news needs 0.65.
- Before 054 a shutdown had no signal type, so product news whose title or summary says a game or service is shutting down counts as one. Signals got the type in 054, which keeps the rule as a backstop.
- News about a company that a followed one controls counts for the owner, unless that company is followed too.
- "Nothing material" has to be earned. Quiet companies list the stories behind the verdict. If no source has been read for 28 hours they say "Not checked". If any read fails, the page says it could not load.
- "Did we miss something?" sends the story through the feedback form.
- The report is worked out from stored stories and signals on each visit (`src/lib/company-watch.ts`). Nothing new is stored.
- Both periods are worked out with the page and sent as each is ready, so switching is instant (2026-12-25). Each visit reads twice as much for it, which is fine while only admins visit; look again before opening the page to everyone.

## Alternatives
- Reading `alert_events`: it skips signals made during ingest and applies each person's score setting, so it would miss material events.
- Turning the bell into a link to the page: alerts from followed segments would have nowhere to show.

## Consequences
- The page is only as complete as the signals. A story that never became a signal shows under its company's other stories, which is where the trial will find misses.
- Stories collected before decision 032 keep their old tags, so lawsuits and sales figures from before 2026-12-24 do not show as changes.
- Later steps (the Monday email, an agent tool, a next-morning email) each need Matt's yes.
