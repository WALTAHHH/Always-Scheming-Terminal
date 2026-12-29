# 065: No hand-written company descriptions

Date: 2026-12-29. Matt asked what "Final Fantasy, Dragon Quest, sold western studios" was in Square Enix's drawer, then asked for the line to go and the segment to stay.

## Context
- The lines came from notes in `docs/company-list-v1.md` (January 2026), loaded by migration `011`. They had no sources or dates, and only SQL changed them.
- 77 of 86 entities had one. A read of them on 2026-12-29 found five that were out of date or had no support, such as Sony listing Firewalk, which closed in 2024.

## Decision
- The drawer shows only the segment under the company's name.
- REST (`/api/v1/entities`), MCP (`ast_get_company`) and the OpenAPI file no longer carry the entity `description`. Agents would repeat a wrong line with nothing to warn them.
- The column and its text stay in the database, unused, so no migration is needed.

## Alternatives
- Correct and rewrite the lines: they go stale again with nothing keeping them up to date.
- Hide them in the drawer only: agents would still get the wrong ones.

## Consequences
- An API client that read `description` on an entity no longer finds it.
- To undo, put the field back in the two queries, the OpenAPI file and the drawer.
