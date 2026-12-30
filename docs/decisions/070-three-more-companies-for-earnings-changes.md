# 070: Earnings changes cover Sea, Sony and GDEV; big technology companies are left out

Date: 2026-12-30. Matt chose to add the three and to wait for their next reports instead of drafting the current ones.

## Context
Of AST's 50 listed companies, 20 file with the SEC and five were covered (decision 028). The latest report of each of the other 15 was read for what it says about games.

## Decision
- Sea, Sony and GDEV join the daily check. Their reports discuss their games business.
- The other 12 stay out. AppLovin, Apple, Google and Coinbase do not mention games. Nvidia names two GeForce products and Snap barely mentions games. Microsoft gives Xbox three lines. Meta, Skydance, Netflix, Disney and Amazon give games a passing mention or none.
- `FilingCompany` takes three optional settings, so one company's habits never loosen the rule for the rest:
  - `mainDocument`: Sony has no exhibit 99.1. Its report is the filing's main document, found by the words "presentation material for the earnings announcement". Sony files a financial summary the same day; the presentation is used because it gives forecasts and reasons for each segment.
  - `yearNamedByStart`: Sony's year to March 2027 is its FY2026. Take-Two calls the same year FY2027.
  - `minChars`: GDEV's reports are as short as 9,600 characters, under the usual minimum of 14,000. Its other news runs to about 7,100 and does not name a quarter near the top.
- The admin card lists waiting drafts first, the oldest report on top, apart from published ones.

## Consequences
- Eight companies cost about $1.36 a quarter. The first drafts of the three come with the reports due from February 2027.
- The quarter comes from the filing date, so a report filed over three months after its quarter ends gets the wrong label and fails the check instead of being drafted. GDEV filed its Q4 2024 report on 2025-03-31, the last day that works.
- Approval stays until those drafts are compared with what was published (decision 027).
- The 30 companies listed only abroad need another source and a way to read PDFs.
