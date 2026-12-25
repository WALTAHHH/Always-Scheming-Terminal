# 043: Built-in tags can be renamed, reworded or turned off in Admin > Tags

Date: 2026-12-25. Matt asked for the Tags page to show the existing tags too, so he can edit them freely.

## Context
Admin > Tags (decision 040) listed only tags an admin added. The built-in themes and categories live in code (`src/lib/tagger.ts`), with keyword rules that give them by code name, and some code reads category names: the daily signal extraction acts only on earnings, m-and-a, fundraising, layoffs, leadership, shutdown, regulatory and sales.

## Decision
- "All tags" lists every theme and category, built-in and added, with how many items carry each. Turned-off tags are listed last.
- A built-in tag can be renamed (every item follows), reworded (the AI tagger reads the new meaning) or turned off (taken off every item; no rule or AI call gives it again). It can be turned back on and renamed back to its code name.
- An admin's change to a built-in tag is a `custom_tags` row whose new `builtin` column holds the code name (migration 045). The row is made on the first change, with the code name and built-in wording. `admin_remove_custom_tag` turns such a row off instead of deleting it.
- The keyword rules still match by code name; their output is mapped to the new name, or dropped when off, in `tagItem` (`applyBuiltinChanges`). The AI prompt and the list of answers it may give use the new names and wording. The items API and MCP theme checks accept new names and refuse old ones.
- Categories that code reads by name can be reworded but not renamed or turned off: the eight signal categories (`SIGNAL_CATEGORIES` in `tagger.ts`, which the extraction now reads), and opinion and podcast, which importance scoring weighs (`LOCKED_BUILTINS` in `custom-tags.ts`).
- Code names stay reserved after a rename: no other tag may take one, because the keyword rules still produce them.
- Plain built-in themes (ai, esports and the like) go into the prompt by name only, as before. Each now has a starting meaning (`BUILTIN_THEME_MEANINGS`) shown when editing; once an admin rewords one, the prompt carries that meaning.

## Alternatives
- Move every built-in tag into the table: one list, but the keyword rules and the signal code would need rewriting first. That belongs to the taxonomy redesign.
- Show built-in tags read-only: does not do what Matt asked.

## Consequences
- Before migration 045 runs, built-in tags show but cannot be edited; added tags work as before.
- The feed's filter leaves out built-in names that were renamed or turned off (the home page reads them) and lists the new name once items carry it.
- Keyword rules cannot be edited here yet.
- A change takes up to 5 minutes to reach every server, like added tags.
