# 049: Agent limits follow the plan

Date: 2026-12-25. Matt put off choosing a payment provider and agreed that the limits for each plan come first. Extends decisions 020 and 026.

## Decision
- `src/lib/plan-limits.ts` holds each plan's limits. The API and the MCP server enforce them, and the plans page prints the same numbers.

| | Free | Pro | API |
|---|---|---|---|
| Requests a minute, per key | 20 | 60 | 300 |
| Requests a day, per account | 100 | no cap | no cap |
| Briefs a day, per account | 3 | 50 | 250 |
| How far back | 7 days | all | all |
| Saved filters for agents | no | yes | yes |

- The plan is `profiles.subscription_tier`, read on every call, so a change applies at once. Admins have at least Pro.
- `FREE_LIMITS_ON` is off: Free accounts keep Pro's limits, which is what every account had before. Turning it on cuts what people have today, so it needs Matt's yes.
- A requests-a-minute number set by hand on a key (anything but the default 60 in `api_keys.rate_limit_rpm`) wins over the plan. Keys an admin made have no account and keep their limits.
- If the plan can't be read, Pro's limits apply: a database fault must not cut off someone who pays, or remove the limits.

## Alternatives
- Writing the plan's number into each key when the plan changes: every place that changes a plan would have to remember to do it.
- Limits in a database table: they change rarely, and the plans page would need a query to print them.

## Consequences
- One more small database read on each call with a key.
- Each MCP message counts as a request, including the few an app sends when it connects, so 100 a day is less than 100 questions.
- `llms.txt`, the OpenAPI spec and the developer page state the limits every account has today. When the switch is turned on they must state Free's as well; a test fails until the first two do. The API explorer's line about using your own key for older stories changes then too.
