# 007: Self-serve API keys on the profile page

Date: 2026-12-15

## Context
API keys were made by hand in the `api_keys` table. A self-serve form unblocks the paid API and lets Matt and testers use `ast_brief` and the MCP server without asking.

## Decision
- Signed-in users can make keys on `/profile` (Plan & API section). The create route checks on the server that the user's email is on the invite allowlist (`allowed_emails`) or that their profile role is admin, so it does not rely on the sign-in page's invite check.
- Up to 3 active keys per user. Each key is `ast_` + 48 hex characters. Only its sha256 hash is stored, the same form `requireApiKey` checks. The raw key is shown once.
- `owner` is `user:<auth user id>`, so self-serve keys never collide with hand-made keys, whose owners are free-text names.
- `label` is the user's name for the key plus its last 4 characters, so lists can tell keys apart without storing more of the key.
- Scope `items:read` and 60 requests a minute, the table defaults. Scopes are not enforced yet; the rate limit is since decision 020.
- The 3-key limit is a count then an insert, so two requests at the same moment can pass it. Acceptable for now; a Postgres function would make it exact.
- Revoking sets `revoked_at`; rows are never deleted.
- The routes (`/api/user/api-keys`) verify the user with `auth.getUser()`, not the session cookie alone, and filter every query by owner.

## Alternatives
- An admin-approval queue: rejected for now, since sign-in is already invite-gated.
- A new column for user id: not needed; `owner` is free text.

## Consequences
- When the paid tier exists, key creation or the rate limit should follow the user's plan.
- Usage per key is visible only as `last_used_at`.
