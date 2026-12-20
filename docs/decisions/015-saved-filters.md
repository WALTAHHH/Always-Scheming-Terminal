# 015: Saved feed filters, shared with the user's agent

Date: 2026-12-20. Matt asked for saved filter sets for repeatable searches, visible to the user's agent too.

## Context
The feed's filters (source, category, platform, theme, company, segment, search text, any/all) live in the URL and in React state. A search someone repeats had to be rebuilt each time, and an agent with the person's API key had no way to know which searches they care about.

## Decision
- New table `saved_filters` (migration 036): one row per named set, the feed's `FilterState` as JSON, one name per person ignoring case, at most 20 sets each (checked in code). Service-role only with RLS on and no policy, like `api_keys` (030); routes check who the caller is and filter on `user_id`.
- The web app saves, applies and deletes sets from a Saved block at the top of the Filter drawer, through `/api/user/saved-filters` (session verified with `getUser`). Applying a set replaces the feed's filters, so it ends the profile-default chips like any manual change.
- Agents read sets and never write them: REST `GET /api/v1/saved-filters` and `GET /api/v1/saved-filters/{id or name}/items`; MCP `ast_get_saved_filters` and `ast_run_saved_filter`. The owner comes from the key: only a key a user made (`user:<uuid>`) has an account; the demo key and admin-made keys see none.
- Matching is one function, `matchesFilter` in `src/lib/feed-filters.ts`, used by the feed and by the server, so an agent gets the same items the person sees. The feed matches in the browser over loaded items; the server reads items newest first (active sources only, 500 a page, at most 2,000 a call) and says how far back it read (`scanned`, `scanned_back_to`, `scan_complete`).

## Alternatives
- Storing sets in `user_preferences` as a JSON array: no migration, but one shared row makes concurrent saves overwrite each other and gives sets no stable id for agents.
- Translating a set into SQL: the feed's any/all rule across tag dimensions, segments through company aliases, and search over title and body do not map onto PostgREST filters without a database function; matching in code keeps one rule.
- Letting agents create sets: left out to keep every MCP tool read-only; easy to add later.

## Consequences
- A run reads up to 2,000 rows; a rare filter over a long date range can come back incomplete, which the answer says.
- Until Matt runs 036, the Saved block shows "Could not load saved filters" and the agent tools return errors.
