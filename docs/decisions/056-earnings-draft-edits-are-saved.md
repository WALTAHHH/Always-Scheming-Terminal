# 056: Edits to an earnings draft are saved before publishing

Date: 2026-12-26. Matt asked for a save button for hand edits, and found the quotations under each change confusing.

## Context
Ticks, order and wording lived only in the open page. A reload lost them, and unpublishing went back to the model's wording. The quotations are the lines the model copied from the two reports as evidence, but nothing on the card said so.

## Decision
- `earnings_comparisons.picks` (migration 048) holds the admin's ticks, order and wording. `found` still never changes, so it can be compared with what was published (decision 027).
- "Edit" opens one change with "Save edits" and "Cancel". Ticks and moves save at once. Publishing waits while an edit is open.
- Publishing stores the picks too, so unpublishing keeps the edits.
- Each quotation sits under the before or after it supports, names its report, and the card says readers never see it.

## Alternatives
- Saving in the browser: no migration, but edits would stay on one device.
- One save button for the whole draft: easy to miss in a list of ten, and it would not say which edit it confirms.

## Consequences
- Migration 048 has to run before this goes live. Without it nothing can be saved or published from the card, and the card says so.
- A comparison published before this has no saved edits, so unpublishing it goes back to the model's wording. The card says that too.
- A save replaces the whole draft's picks. With the same draft open in two tabs or devices, the last save wins. That is accepted while one person picks.
