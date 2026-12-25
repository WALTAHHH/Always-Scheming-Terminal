# 033: The API refuses input it cannot use

Date: 2026-12-24.

## Context
Four simulated readers tried the live API (a developer, an agent, an editor and a buyer). A misspelled filter, a date such as `lastweek` or a company the API did not know returned 200 with normal-looking, unfiltered results. An agent cannot tell that from a real answer. The OpenAPI file also gave ids as whole numbers, where the API sends UUIDs.

## Decision
- `/signals`, `/items` and `/brief` answer 400 for a name they do not know, and say what they accept. `/items` already did.
- Dates must be ISO 8601 and exist. The demo key gets the same 400, not a silent last 7 days.
- `company` works on `/signals` and `/items`, and means one tracked company by exact name, alias or ticker (`resolveCompany`, as in the MCP tools). It used to match letters inside a name on `/signals`, so `EA` found NetEase. A name AST does not track gets a 400, not an empty list.
- With a company or date filter `/signals` reads the newest 500 signals before filtering, as MCP does. It used to filter one page, so older matches were lost.
- `/signals/{id}` returns the same fields as the list. An unknown `/api/v1` path answers in JSON.
- `spec.test.ts` compares the OpenAPI file with answers saved from the live API (`live-sample.json`), in both directions: a wrong type, a missing field and an undocumented field all fail.

## Consequences
- A caller that sent an extra or misspelled parameter to `/signals` or `/brief` now gets a 400. The message names it.
- Partial company names no longer match. `/entity-aliases` lists the accepted names without a key.
- The MCP tools follow the same rules: an unknown input name or a bad date is a tool error that lists the accepted names, `ast_get_items` takes `company` (and still `entity`, its older name), and a segment or type that matches nothing lists the real ones. `ast_get_saved_filters` takes no input and still ignores extras, because some clients send a filler argument.
- Briefs still take `entity` as the raw tag text, because their search matches on it. Matching by company needs a change to the `match_content` database function.
- The saved answers are a snapshot. After changing a response, save new ones.
