import { AI_CATEGORY_MEANINGS, ALL_CATEGORIES, KNOWN_THEMES, tagItemWithAIDetailed, type CustomTaxonomy, type AITagResult } from "./tagger";
import {
  MEANING_MAX,
  MEANING_MIN,
  normalizeSlug,
  type CustomTag,
  type CustomTagDimension,
} from "./custom-tags-shared";

export * from "./custom-tags-shared";

/**
 * Tags an admin added from the Admin > Tags suggestions (decision 030).
 * Built-in tags stay in code (tagger.ts); these live in the custom_tags table
 * (migration 043) so an admin can add, rename or remove one without a deploy.
 * Only themes and categories can be added: platforms are a fixed list.
 */

/** Built-in values per dimension. A custom tag may not reuse one. */
export const BUILTIN_TAGS: Record<CustomTagDimension, readonly string[]> = {
  theme: KNOWN_THEMES,
  category: [...new Set([...ALL_CATEGORIES, ...Object.keys(AI_CATEGORY_MEANINGS)])],
};

/**
 * Why a tag cannot be saved under this name, or null when it can. `existing`
 * is every custom_tags row; `ignoreId` is the row being renamed. A dismissed
 * row with the same name does not block: accepting reuses it.
 */
export function tagNameProblem(
  dimension: CustomTagDimension,
  slug: string,
  existing: Pick<CustomTag, "id" | "dimension" | "slug" | "status">[],
  ignoreId?: string
): string | null {
  if (slug.length < 2) return "Name needs at least 2 letters or digits";
  if (slug !== normalizeSlug(slug)) return "Use lowercase letters, digits and single dashes";
  if (BUILTIN_TAGS[dimension].includes(slug)) return `"${slug}" is already a built-in ${dimension}`;
  const clash = existing.find(
    (t) => t.dimension === dimension && t.slug === slug && t.status === "active" && t.id !== ignoreId
  );
  if (clash) return `"${slug}" is already an added ${dimension}`;
  return null;
}

export function meaningProblem(meaning: unknown): string | null {
  if (typeof meaning !== "string") return "Add a one-line meaning";
  const m = meaning.trim();
  if (m.length < MEANING_MIN) return "Add a one-line meaning";
  if (m.length > MEANING_MAX) return `Keep the meaning under ${MEANING_MAX} characters`;
  return null;
}

/** The active tags as the tagger reads them: slug -> meaning per dimension. */
export function toTaxonomy(tags: CustomTag[]): CustomTaxonomy {
  const out: CustomTaxonomy = { themes: {}, categories: {} };
  for (const t of tags) {
    if (t.status !== "active") continue;
    if (t.dimension === "theme") out.themes[t.slug] = t.meaning;
    else out.categories[t.slug] = t.meaning;
  }
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/** True for PostgREST's "table not found" errors, i.e. migration 043 has not run. */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /custom_tags/.test(error.message ?? "") && /does not exist|schema cache/.test(error.message ?? "");
}

/** Every custom_tags row, oldest first. `missing` is true before migration 043 runs. */
export async function loadCustomTags(db: Db): Promise<{ tags: CustomTag[]; missing: boolean; error?: string }> {
  const { data, error } = await db
    .from("custom_tags")
    .select("id, dimension, slug, meaning, status, created_at")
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
