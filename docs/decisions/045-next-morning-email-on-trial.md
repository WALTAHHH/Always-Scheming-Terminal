# 045: The next-morning email goes to one person first

Date: 2026-12-25. Matt asked for notifications when a followed company changes, and said yes to a trial sent only to them.

## Decision
- Serious news about a followed company is emailed the next morning, at most one email a day. Serious means material (decision 034) and scoring 0.65 or more. A day without serious news sends nothing.
- `/api/admin/watch-email` runs daily at 13:00 UTC, after the night's collection and scoring. It sends only to the admin whose address is in the `WATCH_EMAIL_TO` variable in Vercel. Removing the variable stops the email.
- Each run covers a fixed 24 hours ending at 13:00 UTC, by when AST first held a serious report of the story. A late run neither repeats nor skips news, and a later report of the same story is not sent again within 7 days. Resend also refuses a second email for the same day.
- If no news was collected, the run fails instead of staying silent.
- The page has a button that sends the signed-in admin a test, built from their last 7 days.

## Alternatives
- Sending right after scoring: scoring runs in up to three batches, so the first would miss later news, and it would arrive around midnight Pacific.
- A record of what was sent, and a setting per reader: both need a database change. They come with the step that offers this to users.

## Consequences
- A day whose run fails is not caught up. The page still shows its news.
- There is no unsubscribe link, because the only reader set it up. Offering it to users needs one, plus opt-in, and Matt's yes.
- Shutdowns often score under 0.65 and then show on the page only. The trial should tell whether they belong in the email.
