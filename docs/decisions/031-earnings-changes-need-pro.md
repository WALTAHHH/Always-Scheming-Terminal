# 031: Earnings changes need Pro, and the server decides

Date: 2026-12-24. Matt's call ("it should be behind the paywall"; "Build both").

## Decision
- `/api/earnings-changes` answers by reader. Admins and accounts whose `profiles.subscription_tier` is `pro` or `api` get every change. Everyone else, signed in or not, gets one change in full plus the number and kinds of the rest, never their titles or text.
- The free change is the first one marked "Dropped", otherwise the first in the list.
- The check is `readerHasPro()` in `src/lib/entitlements.ts`. It reads the profile on every call. If that read fails the route answers 503 rather than guessing. A failed sign-in check counts as signed out, as on the other account routes. Answers are `private, no-store`.
- The five hand-written comparisons moved to `src/lib/earnings-written.ts`, which only the route imports. Before, every browser received all of them. A test fails if anything else imports it.
- Locked readers see "I want Pro", the same button as `/pricing`. Nothing is on sale (decision 026), so Matt sets the tier by hand.

## Alternatives
- Hiding the text in the page: anyone could read it in the page's code.
- Moving the hand-written five to the database: they are already public in this repository and its history, so it would protect little. New comparisons only ever live in the database.
- Locking the whole block: nobody could tell what Pro adds.

## Consequences
- Testers who read every change before now see one, unless Matt sets their tier.
- `src/lib/entitlements.ts` belongs in `.github/CODEOWNERS`; that file needs its own PR.
- This is the first thing that follows the plan. Agent limits are still the same for every account (decision 020).
