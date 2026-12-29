import { normalizeSlug, isCustomTagDimension, type CustomTagDimension, MEANING_MAX } from "./custom-tags-shared";
import { AI_CATEGORY_MEANINGS, AI_THEMES, BUILTIN_THEME_MEANINGS, liveMeanings, type CustomTaxonomy } from "./tagger";

/**
 * "Suggest tags" in Admin > Tags (decision 040): one Gemini call reads recent
 * items that have no tags, plus a sample of tagged ones, and proposes new
 * themes or categories. Nothing is saved here; an admin accepts, renames or
 * dismisses each proposal.
 */

export const SUGGEST_MODEL = "gemini-3.8-flash";
export const MAX_UNTAGGED = 200;
export const MAX_TAGGED_SAMPLE = 100;
export const MAX_SUGGESTIONS = 8;
export const MIN_ITEMS_PER_SUGGESTION = 3;
const EXCERPT_CHARS = 160;

export interface SuggestInputItem {
  id: string;
  title: string;
  body: string | null;
  /** Theme and category values the item already has (empty for untagged items). */
  tags: string[];
}

export interface TagSuggestion {
  dimension: CustomTagDimension;
  slug: string;
  meaning: string;
  /** "untagged": catches items with no tags. "loose-fit": narrower than a tag items have now. */
  kind: "untagged" | "loose-fit";
  /** For loose fits, the existing tag the items carry now. */
  narrows: string | null;
  items: { id: string; title: string }[];
}

/** Every theme and category the tagger can assign now, with meanings where they exist. */
export function currentTaxonomyLines(custom: CustomTaxonomy): string {
  // As an admin renamed, reworded, turned off or folded them, so the names match the tags on the items.
  const aiThemes = Object.fromEntries(AI_THEMES.map((t) => [t, BUILTIN_THEME_MEANINGS[t]]));
  const lines = (m: Record<string, string>) => Object.entries(m).map(([s, meaning]) => `${s} (${meaning})`).join("; ");
  return `Themes: ${lines({ ...liveMeanings("theme", aiThemes, custom), ...custom.themes })}\nCategories: ${lines({ ...liveMeanings("category", AI_CATEGORY_MEANINGS, custom), ...custom.categories })}`;
}

function line(ref: string, item: SuggestInputItem): string {
  const excerpt = (item.body ?? "").replace(/\s+/g, " ").trim().slice(0, EXCERPT_CHARS);
  const tags = item.tags.length ? ` [tags: ${item.tags.join(", ")}]` : "";
  return `${ref}: ${item.title.replace(/\s+/g, " ").trim()}${excerpt ? ` — ${excerpt}` : ""}${tags}`;
}

export function buildSuggestPrompt(
  untagged: SuggestInputItem[],
  tagged: SuggestInputItem[],
  custom: CustomTaxonomy,
  dismissed: string[]
): string {
  return `You maintain the tag taxonomy of a news feed for gaming-industry investors and for a newsletter on where games meet frontier tech (AI, XR, world models).

Current taxonomy:
${currentTaxonomyLines(custom)}
${dismissed.length ? `Already rejected by the editor, do not propose again: ${dismissed.join(", ")}\n` : ""}
Below are recent items with no tags (U refs) and a sample of tagged items (T refs, with their current tags).
Propose up to ${MAX_SUGGESTIONS} new tags that would help an investor or the newsletter find stories:
- kind "untagged": a theme or category that several U items share and nothing in the taxonomy covers.
- kind "loose-fit": a narrower tag for T items whose current tag fits only loosely; set "narrows" to that current tag.
Each tag needs at least ${MIN_ITEMS_PER_SUGGESTION} items. A theme is what a story is about (a technology, market or business model); a category is the kind of story (an event type or format).
Skip items that are fluff for that reader (obituaries, personal "what we're playing" columns, deals and sales) rather than inventing a tag for them.
Slugs are lowercase words joined by dashes, 2 to 4 words. The meaning is one plain sentence the tagger will read.
List every matching ref for each tag, not only examples.

Untagged items:
${untagged.map((it, i) => line(`U${i + 1}`, it)).join("\n") || "(none)"}

Tagged sample:
${tagged.map((it, i) => line(`T${i + 1}`, it)).join("\n") || "(none)"}`;
}

export const SUGGEST_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    suggestions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          dimension: { type: "string", enum: ["theme", "category"] },
          slug: { type: "string" },
          meaning: { type: "string" },
          kind: { type: "string", enum: ["untagged", "loose-fit"] },
          narrows: { type: "string" },
          refs: { type: "array", items: { type: "string" } },
        },
        required: ["dimension", "slug", "meaning", "kind", "refs"],
      },
    },
  },
  required: ["suggestions"],
};

/**
 * Turns Gemini's JSON into suggestions: names normalized, refs mapped back to
 * items, and anything that clashes with an existing or rejected tag, or that
 * has too few items, dropped.
 */
export function parseSuggestions(
  text: string,
  untagged: SuggestInputItem[],
  tagged: SuggestInputItem[],
  taken: Record<CustomTagDimension, Set<string>>
): TagSuggestion[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim());
  } catch {
    return null;
  }
  const list = (parsed as { suggestions?: unknown })?.suggestions;
  if (!Array.isArray(list)) return null;

  const byRef = (ref: unknown): SuggestInputItem | undefined => {
    if (typeof ref !== "string") return undefined;
    const m = /^([UT])(\d+)$/.exec(ref.trim().toUpperCase());
    if (!m) return undefined;
    return (m[1] === "U" ? untagged : tagged)[Number(m[2]) - 1];
  };

  const out: TagSuggestion[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const s = raw as Record<string, unknown>;
    if (!isCustomTagDimension(s.dimension)) continue;
    const slug = normalizeSlug(s.slug);
    if (slug.length < 2 || taken[s.dimension].has(slug)) continue;
    const key = `${s.dimension}:${slug}`;
    if (seen.has(key)) continue;
    const meaning = typeof s.meaning === "string" ? s.meaning.trim().slice(0, MEANING_MAX) : "";
    if (!meaning) continue;
    const items = new Map<string, { id: string; title: string }>();
    for (const ref of Array.isArray(s.refs) ? s.refs : []) {
      const it = byRef(ref);
      if (it) items.set(it.id, { id: it.id, title: it.title });
    }
    if (items.size < MIN_ITEMS_PER_SUGGESTION) continue;
    const kind = s.kind === "loose-fit" ? "loose-fit" : "untagged";
    const narrows = kind === "loose-fit" && typeof s.narrows === "string" && s.narrows.trim() ? s.narrows.trim() : null;
    seen.add(key);
    out.push({ dimension: s.dimension, slug, meaning, kind, narrows, items: [...items.values()] });
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out.sort((a, b) => b.items.length - a.items.length);
}

/** Ask Gemini for suggestions. Never throws; errors come back as short strings. */
export async function requestSuggestions(
  prompt: string,
  apiKey: string,
  { timeoutMs = 120_000, fetchImpl = fetch }: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<{ text: string } | { error: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${SUGGEST_MODEL}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, responseMimeType: "application/json", responseJsonSchema: SUGGEST_RESPONSE_SCHEMA },
        }),
        signal: controller.signal,
      }
    );
    if (!res.ok) return { error: `Gemini ${res.status}` };
    const data = await res.json();
    const parts: Array<{ text?: string; thought?: boolean }> = data?.candidates?.[0]?.content?.parts ?? [];
    return { text: parts.filter((p) => !p.thought).map((p) => p.text ?? "").join("") };
  } catch (err) {
    return { error: (err as Error).name === "AbortError" ? "Timed out" : "Request failed" };
  } finally {
    clearTimeout(timer);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/**
 * Items from the last 30 days: the newest untagged ones and a random sample of
 * tagged ones. Untagged means no content_tags row at all, as in the daily sweep.
 */
export async function loadSuggestInput(
  db: Db,
  { now = Date.now(), random = Math.random }: { now?: number; random?: () => number } = {}
): Promise<{ untagged: SuggestInputItem[]; tagged: SuggestInputItem[] }> {
  const since = new Date(now - 30 * 86_400_000).toISOString();
  type Row = { id: string; title: string; body: string | null; content_tags: { dimension: string; value: string }[] | null };
  const rows: Row[] = [];
  for (let from = 0; from < 5000; from += 1000) {
    const { data, error } = await db
      .from("content")
      .select("id, title, body, content_tags(dimension, value)")
      .gte("published_at", since)
      .order("published_at", { ascending: false })
      .range(from, from + 999);
    if (error) throw new Error(`item lookup failed: ${error.message}`);
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) break;
  }
  const toItem = (r: Row): SuggestInputItem => ({
    id: r.id,
    title: r.title,
    body: r.body,
    tags: (r.content_tags ?? []).filter((t) => t.dimension === "theme" || t.dimension === "category").map((t) => t.value),
  });
  const untagged = rows.filter((r) => !r.content_tags || r.content_tags.length === 0).slice(0, MAX_UNTAGGED).map(toItem);
  const taggedAll = rows.filter((r) => r.content_tags && r.content_tags.length > 0);
  for (let i = taggedAll.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [taggedAll[i], taggedAll[j]] = [taggedAll[j], taggedAll[i]];
  }
  return { untagged, tagged: taggedAll.slice(0, MAX_TAGGED_SAMPLE).map(toItem) };
}
