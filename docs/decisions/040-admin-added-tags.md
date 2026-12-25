# 040: Admins add tags from AI suggestions, stored in a table

Date: 2026-12-24. Matt asked for a way to suggest new tags from untagged items and loose fits, and for the next step to be covered: accepting a suggestion, or accepting it under another name.

## Context
About 6% of items have no tags (2026-12-23), because the tagger may only pick from fixed lists in `src/lib/tagger.ts`: about 75 tracked companies, the themes, 5 platforms and 8 categories (14 since decisions 032 and 035 added regulatory, sales, leadership and shutdown). Matt accepted 6% for the Jan 1 Field Notes run. The lists themselves need work, so the first step is a way to see what the feed is missing.

## Decision
- Admin > Tags has a "Suggest tags" button (`POST /api/admin/tag-suggestions`). One call to `gemini-3.8-flash` (`gemini-2.5-flash` at first; Google answered 404 for it on 2026-12-24) reads the last 30 days: up to 200 untagged items and a random 100 tagged ones with their themes and categories. It proposes up to 8 themes or categories, each with at least 3 items: "untagged" (nothing covers them) or "loose-fit" (narrower than a tag the items carry). It skips names that are built in, already added, or dismissed. It writes nothing.
- Each proposal can be renamed, reworded, or switched between theme and category, then added or dismissed. Adding re-tags the proposal's items (up to 60) with the new taxonomy, so they can get the tag at once; the AI decides each one, and the card says how many did.
- Added tags live in `custom_tags` (migration 044), service role only. Only themes and categories can be added; platforms stay fixed. Built-in tags stay in code and cannot be renamed here.
- Renaming an added tag renames it on every item, and removing one takes it off every item, each in one transaction (`admin_rename_custom_tag`, `admin_remove_custom_tag`). Remove asks for a second click.
- The tagger reads active added tags with their meanings (cached 5 minutes) in ingest and in the daily untagged retry. `/api/v1/items` and MCP `ast_get_items` accept added themes. The feed's filter lists any theme or category an item carries, so frontier themes now show there too.

## Alternatives
- The tagger stores a suggested tag on every item as it goes: better data over time, but a column on `content` and more output per call. Revisit if the button proves useful.
- Accepting a suggestion opens a code change to the lists in `tagger.ts`: no table, but Matt would wait on a PR for every tag.
- Let the AI tag companies that are not tracked: rejected, it fills the company list with one-offs.

## Consequences
- Before migration 044 runs, Admin > Tags says the table is missing and ingest tags as before.
- Items ingested before a tag was added only get it if they were in the proposal; the daily retry also picks it up for items that are still untagged.
- The suggestions are input for a later redesign of the taxonomy itself.
