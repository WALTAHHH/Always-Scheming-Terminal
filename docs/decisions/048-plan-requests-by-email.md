# 048: Plan requests are emailed by AST, with a receipt

Date: 2026-12-25. Matt asked for the plan request email to match AST's other emails, chose to send the person a receipt too, and ruled out paying Formspree for styling.

## Decision
- "Get Pro" and "Get API" call `/api/plan-request`, which sends two emails through Resend in the digest's look: the request to the owner, and a receipt to the person. A reply to either goes to the other person.
- The route needs a signed-in account. The receipt goes only to that account's address, and the plan, billing period and page must be ones the buttons send.
- The owner's address is the `PLAN_REQUEST_TO` variable in Vercel. There is no default, so a request never goes to an inbox nobody reads.
- Resend sends each email once in 24 hours for the same person, plan and billing period, so pressing again sends nothing new.
- If the variable is not set or the owner's email is refused, the button sends the request through the Formspree feedback form, as before, without a receipt. A failed receipt does not fail the request.

## Alternatives
- Restyling Formspree's email: custom templates need a paid plan.
- An automatic reply from Formspree: also paid.

## Consequences
- This is for while AST is invite only. Matt wants people to be able to pay on their own, without waiting for an email, by the time it opens up.
- The feedback button and "Did we miss something?" still send plain Formspree emails, which only the owner sees.
