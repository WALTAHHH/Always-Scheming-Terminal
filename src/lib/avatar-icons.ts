/**
 * The icons a person can pick as their avatar on /profile (decision 059).
 *
 * The choice is stored in `profiles.avatar_url` as `icon:<id>`; null means
 * initials. Anything else in that column reads as null, so a value written
 * outside the app shows initials and is never used as an image address.
 *
 * Shared by the PATCH route (which refuses unknown ids) and the browser. The
 * drawings are in `components/AvatarIcon.tsx`.
 */
export const AVATAR_ICONS = [
  { id: "gamepad", label: "Gamepad" },
  { id: "joystick", label: "Joystick" },
  { id: "dice", label: "Dice" },
  { id: "trophy", label: "Trophy" },
  { id: "rocket", label: "Rocket" },
  { id: "star", label: "Star" },
  { id: "bolt", label: "Lightning bolt" },
  { id: "chart", label: "Chart" },
] as const;

export type AvatarIconId = (typeof AVATAR_ICONS)[number]["id"];

const PREFIX = "icon:";

export function isAvatarIconId(value: unknown): value is AvatarIconId {
  return AVATAR_ICONS.some((icon) => icon.id === value);
}

/** The picked icon in a stored `avatar_url`, or null for initials. */
export function avatarIconFromStored(stored: unknown): AvatarIconId | null {
  if (typeof stored !== "string" || !stored.startsWith(PREFIX)) return null;
  const id = stored.slice(PREFIX.length);
  return isAvatarIconId(id) ? id : null;
}

/** What `avatar_url` holds for a pick. */
export function avatarIconToStored(id: AvatarIconId | null): string | null {
  return id === null ? null : `${PREFIX}${id}`;
}
