# 059: Avatars are initials or one of a few plain icons

Date: 2026-12-27. Matt asked for a small set of basic icons people can use as their avatar.

## Decision
- Eight line icons drawn in the code (`src/components/AvatarIcon.tsx`), in the accent colour like the initials: gamepad, joystick, dice, trophy, rocket, star, bolt, chart. Initials stay the default and can be picked again.
- The pick is stored in the existing `profiles.avatar_url` column as `icon:<id>`, so there is no migration. Any other value in that column shows initials.
- It saves on click, with Undo, like the other autosave settings.
- The browser keeps the last loaded name and icon, tied to the account id, so the header draws the right avatar from the start (added 2026-12-27: it showed initials until the profile loaded). With no copy yet, the circle stays blank until the answer comes. Signing out removes the copy.

## Alternatives
- Uploaded pictures: need storage, resizing and moderation, for an avatar only its owner sees.
- An icon library: a new dependency for eight drawings.
- A new column: a clearer name, but SQL for Matt to run and no other gain.

## Consequences
- Removing an icon later turns the people who picked it back to initials.
- If uploads come one day, `avatar_url` can hold an address beside `icon:` values.
