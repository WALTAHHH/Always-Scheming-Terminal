/**
 * Custom tag types and name rules shared by the server and Admin > Tags
 * (decision 040). No server imports, so client components can use it.
 */

export const CUSTOM_TAG_DIMENSIONS = ["theme", "category"] as const;
export type CustomTagDimension = (typeof CUSTOM_TAG_DIMENSIONS)[number];

export interface CustomTag {
  id: string;
  dimension: CustomTagDimension;
  slug: string;
  meaning: string;
  /** active: in use. dismissed: a turned-down suggestion. off: a built-in tag turned off. */
  status: "active" | "dismissed" | "off";
  /** The code name of the built-in tag this row changes (migration 045), or null for an added tag. */
  builtin?: string | null;
  /** The row this tag was folded into (migration 049), or null. */
  merged_into?: string | null;
  created_at?: string;
}

/** One built-in tag as Admin > Tags shows it. */
export interface BuiltinTagView {
  dimension: CustomTagDimension;
  /** Its name in code. */
  builtin: string;
  /** The name items carry now. */
  slug: string;
  meaning: string;
  status: "active" | "off";
  /** Signal categories: can be reworded, not renamed or turned off. */
  locked: boolean;
  /** The custom_tags row holding the admin's changes, if any. */
  id: string | null;
  /** The name of the tag it was folded into, if any. */
  foldedInto: string | null;
  items: number;
}

/** The name of the tag this one was folded into, or null when it was not or that tag is gone or off. */
export function foldTarget(tag: CustomTag, all: CustomTag[]): string | null {
  if (!tag.merged_into || tag.status === "active") return null;
  const into = all.find((t) => t.id === tag.merged_into);
  return into?.status === "active" ? into.slug : null;
}

export const SLUG_MAX = 40;
export const MEANING_MIN = 5;
export const MEANING_MAX = 300;

/** "Dev Tools & Plugins" -> "dev-tools-and-plugins". Empty when nothing usable is left. */
export function normalizeSlug(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
}

export function isCustomTagDimension(v: unknown): v is CustomTagDimension {
  return typeof v === "string" && (CUSTOM_TAG_DIMENSIONS as readonly string[]).includes(v);
}
