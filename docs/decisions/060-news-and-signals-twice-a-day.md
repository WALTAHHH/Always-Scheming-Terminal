# 060: News and signals refresh twice a day

Date: 2026-12-28. Matt asked whether to refresh more often, and said yes to twice a day.

## Context
Both jobs ran once, around midnight Pacific. News from the US business day, including earnings after the 1 PM Pacific close, was not read until that night. Vercel's free plan runs each cron at most once a day and starts it at any time within its hour, but several crons may share one path.

## Decision
- Ingest at 10:00 and 22:00 UTC, signal extraction at 11:00 and 23:00 UTC. In Pacific time that is 2 to 4 AM and 2 to 4 PM in winter, an hour later in summer.
- The two jobs sit in separate hours, so extraction never starts before its ingest. The morning pair ends before the company email at 13:00 UTC (decision 045).
- `/api/v1/new-stories` and `ast_get_new_stories` hold items for 2 hours 15 minutes, up from 30 minutes (decision 038). Extraction can now begin almost two hours after an item is stored, and the cursor never returns to an item it has passed.
- Company watch says "not checked" after 14 hours without collection, down from 28, so one missed run still shows.
- The market value refresh, earnings check and company email stay once a day.

## Alternatives
- Both jobs in one hour, as before: extraction could run first, and its stories would wait half a day.
- Hourly: needs Vercel's newer Schedules or a paid plan, for little gain while most sources post a few times a day.
- Ingest starting extraction itself: no gap, but a run that hits its time limit would start nothing.

## Consequences
- Alerts can arrive twice a day. The weekly digest still goes out at most once per person: it needs six days since the last one.
- Scoring cost follows the number of new stories. The retry of untagged stories (up to 80 a run) happens twice as often.
- An item whose scoring fails is tried about six times in three days instead of three.
