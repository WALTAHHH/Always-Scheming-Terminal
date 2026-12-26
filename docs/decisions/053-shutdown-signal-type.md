# 053: Shutdowns are their own signal type

Date: 2026-12-26. Matt asked for it. Follows 035, which left it out because it needs a migration.

## Context
A game or service that closes down was a `platform_change` signal, the type also used for store and platform rules. Readers saw "PLATFORM", and an agent could not ask for closures alone.

## Decision
- `shutdown` joins the signal types: in the scoring prompt, the chips on the site and in emails, and the `signal_type` values of the API and MCP server.
- It is for a game, service or online store closing down for good. A studio closing stays `layoffs`.
- Migration 046 allows the value. Stored closures are retyped by id from a list its check prints, because words alone also match "shuts down rumours".

## Alternatives
- Showing a different label without a new type: agents would still get `platform_change`.

## Consequences
- 046 must run before this goes live. Without it the database refuses `shutdown` signals; the daily extraction then tries them again for 3 days (decision 042).
- A caller that filters on `platform_change` no longer gets closures.
- Alerts already stored keep the type they were sent with.
- Company watch keeps its word check, for a closure the model types as product news.
