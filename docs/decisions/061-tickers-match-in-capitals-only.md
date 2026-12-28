# 061: Tickers match in capitals only

Date: 2026-12-28. Matt found a Moon Active story listed under Coinbase.

## Context
A story is linked to a company when its text contains one of the company's names or its ticker. Since PR 240, a ticker of four or more letters also matched in title case, because Sony then had no name of its own, only the ticker "SONY". Coinbase's ticker is COIN, so "Coin Master" linked stories to Coinbase. All 10 stories under Coinbase on 2026-12-28 got there this way; none is about it.

## Decision
A ticker matches only when written in capitals, whatever its length (`src/lib/entity-alias-match.ts`). A company whose ticker reads like its name needs that name as an alias. Sony, Meta and Snap, the only ones on the list today, all have it.

## Alternatives
- Remove the COIN ticker alias: fixes Coinbase only, and the next ticker that is a word brings the fault back.
- A list of words to skip: has to be kept up by hand.

## Consequences
- A headline written wholly in capitals ("COIN MASTER") would still match.
- The rule applies to new stories. Links already stored are removed with SQL that Matt runs.
- Names still match in any case, so "meta" in a weapon guide links to Meta and "King" in a game title links to Activision Blizzard.
