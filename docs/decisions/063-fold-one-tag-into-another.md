# 063: One tag can be folded into another in Admin > Tags

Date: 2026-12-28. Matt asked to combine `ai-dev-tools` and `ai-game-creation`, and expects to combine tags again.

## Context
Admin > Tags could rename, reword, turn off or remove a tag, but a rename onto a name in use was refused, so two tags could not become one without SQL. A rename or a turned-off tag also made the old name an error in the API, which breaks a saved query such as the Field Notes newsletter's.

## Decision
- "Fold into…" on a tag moves all its items to another tag of the same type, in one database function (migration 049). The form shows the target's meaning, so it can be widened to cover both.
- The folded tag's row stays, turned off (built-in) or dismissed (added), with `merged_into` naming the target's row. Keyword rules that still produce the old name give the target, the AI tagger no longer sees the old name, and the suggester does not propose it.
- Dismissed suggestions can be folded too. They have no items; it records which tag covers them and is a chance to widen that tag's meaning.
- The `theme` filter of `/items`, `/new-stories` and MCP accepts the old name of a renamed or folded theme and gives the current one. A theme that was only turned off is still an error.
- Saved filters that name a folded tag are changed with it.
- The eight signal categories, opinion and podcast can receive a fold but not be folded away: code reads their names.

## Alternatives
- A one-off SQL script for the two AI tags: quicker once, and needed again each time.
- Letting a rename land on a name in use: easy to merge two tags by a typo.
- Folding a theme into a platform or category: they answer different questions, and an item can carry one of each.

## Consequences
- Undoing a fold makes the old tag usable again, but its items stay with the target.
- A plain rename still does not change saved filters.
