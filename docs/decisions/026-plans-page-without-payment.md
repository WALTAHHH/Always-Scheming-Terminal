# 026: A plans page that records interest and takes no payment

Date: 2026-12-23. Matt approved the plans, the prices and building the page without payment.

## Decision
- `/pricing` shows Free, Pro ($29 a month, $290 a year) and API ($149 a month, $1,490 a year). It needs sign-in, like every page not named in `src/middleware.ts`, and is linked from the Plan card on `/profile`.
- The page reads as final (Matt, 2026-12-24); it first said that paid plans were not on sale. The buttons promise an email to set the plan up, which is what happens. Pro's numbers are read from the enforced limits (decision 020). Free's and API's are planned, kept in `src/app/pricing/plans.ts`.
- "Get Pro" and "Get API" send the account email, the plan and the billing period through the feedback form's Formspree address. No table, no migration.
- Only features that exist are listed. Stock quotes and article text are not sold as features.

## Alternatives
- Checkout first: needs limits per plan, terms and a payment account before anyone can say they want it.
- A database table for interest: a migration for what one inbox can hold for now.

## Consequences
- Interest arrives as feedback messages, so counting it means reading them. Pressing again after a reload sends another message.
- Before a plan is sold, limits have to follow the plan. Until then Free accounts get more than the page lists, and API's higher limits do not exist.
