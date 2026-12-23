# 028: A daily check finds earnings reports at the SEC and drafts the comparison

Date: 2026-12-23. Matt chose the contact address AST gives the SEC.

## Context
Drafts (decision 027) needed someone to paste two documents. US companies file their earnings report with the SEC the day it comes out, as exhibit 99.1 of an 8-K marked "item 2.02". Foreign companies file it on a 6-K, mixed with share notices and with no marker.

## Decision
- `/api/admin/check-earnings` runs daily at 08:30 UTC, for the companies in `src/lib/filing-companies.ts`. It accepts only the cron secret. It drafts and never publishes.
- It reads each company's filing list on www.sec.gov, takes exhibit 99.1 of the newest report filed in the last 5 days, and compares it with the report of the quarter before. If that one is missing, or a US filing marked as results holds no readable report, it reports a failure. It never compares across a gap.
- The quarter comes from the filing date and the month the fiscal year ends, not from headlines, which each company writes its own way. A 6-K counts as the report when it is over 14,000 characters and mentions a quarter near the top.
- Nothing is spent when a comparison for that quarter exists, the table is missing, or under 100 seconds are left. What does not fit waits for the next day. The starting company moves on each day, so one slow company cannot hold back the rest.
- An admin can draft a covered company's latest report, whatever its age, from the "Earnings comparisons" card (POST on the same route).

## Alternatives
- `data.sec.gov` has the same lists as JSON. www.sec.gov also serves the documents, so one host is enough.
- Watching each company's investor site: a parser per site, and several block automated readers.

## Consequences
- Adding a company is one line, after checking that its last two reports are found. Companies that do not file with the SEC still need pasting.
- A report costs about $0.17, and a failing one at most five times that.
- A draft deleted within 5 days of its report is drafted again.
- Nobody is told when a draft arrives. It waits in admin.
