# 072: Fewer background requests

2026-12-31

## Context
Vercel's free plan gives the whole account 4 hours of processing time in 30 days. AST used 4 h 3 min in December, and every site on the account was paused. In the last 12 hours on record, about 2,600 of AST's 2,800 requests were single stock prices. The header ticker asked for each of about 45 companies on its own, every 5 minutes, and kept doing so in tabs nobody was looking at.

## Decision
- The header ticker asks for all prices in one request, `GET /api/stock?tickers=A,B`, which mostly makes one call to Yahoo. It returns price, currency and day change only.
- The ticker (every 5 minutes) and the feed's check for new stories (every minute) run only while the tab is on screen. Coming back after a full interval refreshes at once (`src/lib/every-while-visible.ts`).
- The Markets list and the company drawer keep `/api/stock/<ticker>`, because they draw each company's price history.

## Alternatives
- A longer interval alone: hidden tabs would still use time all day.
- Price history in the batch answer: Yahoo has no batch call for it, so it would cost what it does now.

## Consequences
- An open tab makes 1 price request every 5 minutes instead of about 45, and a hidden one makes none.
- Markets on the 1D range no longer reuses the ticker's answers, so it asks for its own.
- The saving in processing time is not measured yet. Compare Vercel's usage page a week after this goes live.
