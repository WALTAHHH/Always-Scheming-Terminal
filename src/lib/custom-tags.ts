import {
  AI_CATEGORY_MEANINGS,
  ALL_CATEGORIES,
  BUILTIN_THEME_MEANINGS,
  KNOWN_THEMES,
  SIGNAL_CATEGORIES,
  tagItemWithAIDetailed,
  type AITagResult,
  type BuiltinTagChange,
  type CustomTaxonomy,
} from "./tagger";
import {
  MEANING_MAX,
  MEANING_MIN,
  foldTarget,
  normalizeSlug,
  type BuiltinTagView,
  type CustomTag,
  type CustomTagDimension,
} from "./custom-tags-shared";

export * from "./custom-tags-shared";

/**
 * Tags an admin added from the Admin > Tags suggestions (decision 040).
 * Built-in tags stay in code (tagger.ts); these live in the custom_tags table
 * (migration 044) so an admin can add, rename or remove one without a deploy.
 * Only themes and categories can be added: platforms are a fixed list.
 */

/** Built-in values per dimension, by code name. A custom tag may not reuse one. */
export const BUILTIN_TAGS: Record<CustomTagDimension, readonly string[]> = {
  theme: KNOWN_THEMES,
  category: [...new Set([...ALL_CATEGORIES, ...Object.keys(AI_CATEGORY_MEANINGS)])],
};

/**
 * Built-in tags that can be reworded but not renamed or turned off: code reads
 * their names. Signal extraction reads the signal categories; importance
 * scoring (importance.ts CATEGORY_WEIGHTS) also weighs opinion and podcast.
 */
export const LOCKED_BUILTINS: Record<CustomTagDimension, readonly string[]> = {
  theme: [],
  category: [...SIGNAL_CATEGORIES, "opinion", "podcast"],
};

/** The built-in wording of a built-in tag, "" when it has none. */
export function builtinMeaning(dimension: CustomTagDimension, code: string): string {
  return (dimension === "theme" ? BUILTIN_THEME_MEANINGS[code] : AI_CATEGORY_MEANINGS[code]) ?? "";
}

/**
 * Every built-in tag with an admin's changes applied: name now, meaning,
 * on or off, and the custom_tags row (if any) that holds the changes.
 */
export function builtinViews(rows: CustomTag[]): Omit<BuiltinTagView, "items">[] {
  const out: Omit<BuiltinTagView, "items">[] = [];
  for (const dimension of ["theme", "category"] as const) {
    for (const code of BUILTIN_TAGS[dimension]) {
      const row = rows.find((r) => r.dimension === dimension && r.builtin === code);
      out.push({
        dimension,
        builtin: code,
        slug: row?.slug ?? code,
        meaning: row?.meaning ?? builtinMeaning(dimension, code),
        status: row?.status === "off" ? "off" : "active",
        locked: LOCKED_BUILTINS[dimension].includes(code),
        id: row?.id ?? null,
        foldedInto: row ? foldTarget(row, rows) : null,
      });
    }
  }
  return out;
}

/**
 * Why a tag cannot be saved under this name, or null when it can. `existing`
 * is every custom_tags row; `ignoreId` is the row being renamed. A dismissed
 * row with the same name does not block: accepting reuses it.
 */
export function tagNameProblem(
  dimension: CustomTagDimension,
  slug: string,
  existing: Pick<CustomTag, "id" | "dimension" | "slug" | "status" | "builtin">[],
  ignoreId?: string,
  /** The code name when the tag being named is a built-in one: it may keep or go back to that name. */
  ownBuiltin?: string
): string | null {
  if (slug.length < 2) return "Name needs at least 2 letters or digits";
  if (slug !== normalizeSlug(slug)) return "Use lowercase letters, digits and single dashes";
  // Code names stay reserved even after a rename, because the keyword rules still produce them.
  if (BUILTIN_TAGS[dimension].includes(slug) && slug !== ownBuiltin) return `"${slug}" is already a built-in ${dimension}`;
  const clash = existing.find(
    (t) =>
      t.dimension === dimension &&
      t.slug === slug &&
      (t.status === "active" || t.status === "off") &&
      t.id !== ignoreId &&
      !(ownBuiltin && t.builtin === ownBuiltin)
  );
  if (clash) return clash.builtin ? `"${slug}" is already a built-in ${dimension}` : `"${slug}" is already an added ${dimension}`;
  return null;
}

export function meaningProblem(meaning: unknown): string | null {
  if (typeof meaning !== "string") return "Add a one-line meaning";
  const m = meaning.trim();
  if (m.length < MEANING_MIN) return "Add a one-line meaning";
  if (m.length > MEANING_MAX) return `Keep the meaning under ${MEANING_MAX} characters`;
  return null;
}

/**
 * The tags as the tagger reads them: added tags as slug -> meaning per
 * dimension, and changes to built-in ones keyed by code name. A built-in row
 * keeps the built-in wording unless the admin changed it. A tag folded into
 * another (decision 062) points at that tag's name.
 */
export function toTaxonomy(tags: CustomTag[]): CustomTaxonomy {
  const out: CustomTaxonomy = { themes: {}, categories: {} };
  for (const t of tags) {
    const into = foldTarget(t, tags);
    if (into && t.builtin) {
      out.builtins ??= {};
      (out.builtins[t.dimension] ??= {})[t.builtin] = { slug: into, meaning: null, off: false, folded: true };
      // A built-in tag renamed before it was folded: its last name works too.
      if (t.slug === t.builtin) continue;
    }
    if (into) {
      out.folded ??= {};
      (out.folded[t.dimension] ??= {})[t.slug] = into;
      continue;
    }
    if (t.builtin) {
      const change: BuiltinTagChange = {
        slug: t.slug,
        meaning: t.meaning !== builtinMeaning(t.dimension, t.builtin) ? t.meaning : null,
        off: t.status === "off",
      };
      out.builtins ??= {};
      (out.builtins[t.dimension] ??= {})[t.builtin] = change;
      continue;
    }
    if (t.status !== "active") continue;
    if (t.dimension === "theme") out.themes[t.slug] = t.meaning;
    else out.categories[t.slug] = t.meaning;
  }
  return out;
}

/** Built-in code names no item carries any more (renamed or turned off), per dimension. */
export function hiddenBuiltins(custom: CustomTaxonomy): { theme: string[]; category: string[] } {
  const pick = (m: Record<string, BuiltinTagChange> = {}) =>
    Object.entries(m).filter(([code, c]) => c.off || c.slug !== code).map(([code]) => code);
  return { theme: pick(custom.builtins?.theme), category: pick(custom.builtins?.category) };
}

/** A theme name no item carries any more, and what it is called now (null when turned off). */
export interface HiddenTheme {
  name: string;
  now: string | null;
}

/**
 * Theme names for the API theme check: `extra` are names to accept beyond the
 * built-in list (added themes, built-ins under a new name), `hidden` are
 * names no item carries any more (renamed, turned off or folded).
 */
export function themeNames(custom: CustomTaxonomy): { extra: string[]; hidden: HiddenTheme[] } {
  const extra = Object.keys(custom.themes);
  const hidden: HiddenTheme[] = Object.entries(custom.folded?.theme ?? {}).map(([name, now]) => ({ name, now }));
  for (const [code, change] of Object.entries(custom.builtins?.theme ?? {})) {
    if (change.off || change.slug !== code) hidden.push({ name: code, now: change.off ? null : change.slug });
    if (!change.off && change.slug !== code) extra.push(change.slug);
  }
  return { extra: [...new Set(extra)], hidden };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/** True for PostgREST's "table not found" errors, i.e. migration 044 has not run. */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /custom_tags/.test(error.message ?? "") && /does not exist|schema cache/.test(error.message ?? "");
}

/** Every custom_tags row, oldest first. `missing` is true before migration 044 runs. */
export async function loadCustomTags(db: Db): Promise<{ tags: CustomTag[]; missing: boolean; error?: string }> {
  const { data, error } = await db
    .from("custom_tags")
    .select("*")
    .order("created_at", { ascending: true });
  if (error) {
    if (isMissingTable(error)) return { tags: [], missing: true };
    return { tags: [], missing: false, error: error.message };
  }
  return { tags: (data ?? []) as CustomTag[], missing: false };
}

const CACHE_MS = 5 * 60_000;
let cached: { at: number; taxonomy: CustomTaxonomy } | null = null;

/**
 * Active custom tags for the tagger, kept 5 minutes so one ingest run reads
 * the table once. Any failure (including a missing table) means no custom
 * tags: tagging must never stop because of this table.
 */
export async function getActiveTaxonomy(db: Db, now = Date.now()): Promise<CustomTaxonomy> {
  if (cached && now - cached.at < CACHE_MS) return cached.taxonomy;
  let taxonomy: CustomTaxonomy = { themes: {}, categories: {} };
  try {
    const { tags } = await loadCustomTags(db);
    taxonomy = toTaxonomy(tags);
  } catch {
    // keep the empty taxonomy
  }
  cached = { at: now, taxonomy };
  return taxonomy;
}

/** Drops the cached taxonomy, after an admin changes a tag. */
export function clearTaxonomyCache() {
  cached = null;
}

export const MAX_APPLY_ITEMS = 60;

/**
 * Re-tags the given items with the current taxonomy (custom tags included)
 * and counts how many now carry `slug`. Used right after an admin accepts a
 * suggestion, so the items it was suggested for get the new tag without
 * waiting for new ingests. The AI decides per item, so some may not get it.
 */
export async function applyTaxonomyToItems(
  db: Db,
  ids: string[],
  dimension: CustomTagDimension,
  slug: string,
  custom: CustomTaxonomy,
  opts: { deadline?: number; tagger?: (title: string, body: string | null, custom?: CustomTaxonomy) => Promise<AITagResult> } = {}
): Promise<{ attempted: number; tagged: number; failed: number }> {
  const unique = [...new Set(ids)].slice(0, MAX_APPLY_ITEMS);
  if (unique.length === 0) return { attempted: 0, tagged: 0, failed: 0 };
  // Loaded here, not at the top: ai-tagging pulls in the entity resolver,
  // which opens a database client as soon as it is imported, and the items
  // API and MCP import this file only for getActiveTaxonomy.
  const { aiTagItems, asItemTags } = await import("./ai-tagging");
  const { data, error } = await db.from("content").select("id, title, body, tags").in("id", unique);
  if (error) throw new Error(`item lookup failed: ${error.message}`);
  const items = ((data ?? []) as { id: string; title: string; body: string | null; tags: unknown }[]).map((r) => ({
    id: r.id,
    title: r.title,
    body: r.body,
    tags: asItemTags(r.tags),
  }));
  const tag = opts.tagger ?? tagItemWithAIDetailed;
  const run = await aiTagItems(db, items, {
    concurrency: 8,
    deadline: opts.deadline,
    tagger: (title, body) => tag(title, body, custom),
  });
  const { count } = await db
    .from("content_tags")
    .select("content_id", { count: "exact", head: true })
    .eq("dimension", dimension)
    .eq("value", slug)
    .in("content_id", unique);
  return { attempted: run.attempted, tagged: count ?? 0, failed: run.failed };
}
