# 052: Public privacy, terms and refund pages

Date: 2026-12-25. AST collects email addresses and will take payments, so it needs a posted privacy policy, terms and a refund policy.

## Decision
- `/privacy`, `/terms` and `/refunds` are public, because people read them before they have an account. Each path is spelled out in `src/middleware.ts`, like `/developers` (decision 019). Search engines are told not to list them.
- Linked from the sign-in and set-password pages, the account menu, the plans page, the developer page and `llms.txt`.
- The privacy policy says what the code does, checked on 2026-12-25. A new outside service that sees people's data goes in `HANDLERS` in `src/app/privacy/page.tsx`.
- The pages do not name a payment company, because none is chosen. It may need its own wording on the terms and refund pages.
- One contact address, in `src/lib/contact.ts`, used by these pages, the sign-in page, the developer page and the SEC requests. `ai-plugin.json` repeats it.

## Consequences
- The pages promise an email to account holders before a change that matters, an answer to data requests within 30 days, and a full refund within 30 days of a payment. All three are done by hand.
- There is no button to delete an account. A request also covers API keys, access requests, invitations, analytics and form messages, which are stored apart from the account and have to be deleted too.
