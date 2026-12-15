# 008: Ownership as its own table, replacing parent_id

Date: 2026-12-15

## Context
`entities.parent_id` holds one parent per company. Gaming ownership is often shared or partial: Jagex is co-owned by CVC Capital Partners and Haveli Investments, and Tencent holds minority stakes in Epic, Ubisoft and others. One parent can't express that, and owners were being added as aliases, which makes the tagger read the owner's name as the company. The admin page had no way to set a parent at all.

## Decision
Matt chose this option on 2026-12-15.
- A table `entity_ownership` (migration 033): owner, owned company, role, optional stake %, optional `since` and `until` dates, optional source link.
- Roles: `controlling` (the parent, shown as "Parent"; at most one current one per company, enforced by a partial unique index), `co-owner` (shares control) and `minority` (a stake without control).
- A row with `until` set is history. Ending an ownership keeps the row; Remove deletes it, for mistakes.
- The existing `parent_id` values are copied in as controlling rows. The app reads only the new table. `parent_id` stays in the database until a later migration drops it, so the code that is live while Matt runs 033 keeps working. `/api/v1/entities` still returns `parent_id` until then.
- `admin_merge_entity` moves ownership rows to the target. It drops rows that would make the target own itself. When both have a current row with the same company it keeps the target's row with the stronger role of the two, so no parent link is lost. It refuses when both have a different current parent, or when the source is further up the target's parent chain (a loop). The loop check walks `entity_ownership`, no longer `parent_id`.
- Ownership loops through stakes (A holds B, B holds A) are allowed, since cross-holdings exist. Anything that walks ownership upward needs a depth limit.
- Until 033 runs, the drawer falls back to `parent_id` and the admin Owners section says the migration is missing.
- Holdings are edited from the owned company's row in Admin > Entities, so each fact has one place to change.

## Alternatives
- Multiple parents only, with no role, stake or dates: simpler, but can't tell a parent from a 5% stake or record past owners.
- Keep `parent_id` and note co-owners in the description: no structure for the API or the dataset.

## Consequences
- Drop `parent_id` in a later migration, and remove its fallback in `src/lib/ownership-server.ts`.
- Ownership is not yet in the list mode of `/api/v1/entities`, the MCP tools, or the OpenAPI spec. Single-entity lookups (`?alias=`) return `owners` and `holdings`.
