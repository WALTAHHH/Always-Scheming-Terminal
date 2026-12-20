/**
 * Turns the text a feed gives us into what we store, and fills the body of
 * stored rows that have none.
 *
 * Only the feed's own text is used. Nothing here fetches the article page,
 * so a paywalled source stores its title and teaser and nothing more.
 */

/** Longest body excerpt we store, in characters. */
export const BODY_EXCERPT_MAX = 1000;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  copy: "©",
  reg: "®",
  trade: "™",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return match;
      try {
        return String.fromCodePoint(n);
      } catch {
        return match;
      }
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? match;
  });
}

/** Strips tags, decodes entities and collapses whitespace. */
export function htmlToText(html: string): string {
  const noBlocks = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|iframe)\b[\s\S]*?<\/\1\s*>/gi, " ");
  // Block-level tags become spaces so words either side do not run together.
  const noTags = noBlocks.replace(/<[^>]*>/g, " ");
  return decodeEntities(noTags).replace(/\s+/g, " ").trim();
}

/** Cuts text to at most `max` characters, at a word break where there is one. */
export function truncateExcerpt(text: string, max = BODY_EXCERPT_MAX): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[\s.,;:–—-]+$/, "")}…`;
}

/** The fields rss-parser fills that can hold an item's text. */
export interface FeedItemText {
  contentSnippet?: string;
  content?: string;
  summary?: string;
  "content:encoded"?: string;
}

/**
 * The body excerpt for one parsed feed item, or null when the feed gave no text.
 *
 * rss-parser puts an RSS `<description>` and an Atom `<content>` in `content`
 * (plain text in `contentSnippet`), an Atom `<summary>` in `summary`, and
 * `<content:encoded>` in `content:encoded`. The teaser fields come first, the
 * full article text after them. (Until Dec 2026 ingest read `bodySnippet` and `body`,
 * which rss-parser never sets, so every body was null from June 2026.)
 */
export function feedItemExcerpt(item: FeedItemText, max = BODY_EXCERPT_MAX): string | null {
  // The raw HTML fields, not rss-parser's snippets: its snippets keep the
  // text of <script> and <style> blocks, which htmlToText drops.
  const candidates = [item.content, item.summary, item["content:encoded"], item.contentSnippet];
  for (const raw of candidates) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const text = htmlToText(raw);
    if (text) return truncateExcerpt(text, max);
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BodyFillClient = { from: (table: string) => any };

const FILL_CHUNK = 25;

/**
 * Sets `body` on rows of this source that are stored with a null body, using
 * the excerpt the feed gives now. Never overwrites a body that is set.
 * Returns how many rows were filled.
 */
export async function fillMissingBodies(
  supabase: BodyFillClient,
  sourceId: string,
  rows: { external_id: string; body: string | null }[]
): Promise<number> {
  const withBody = rows.filter((r) => r.body && r.external_id);
  let filled = 0;
  for (let i = 0; i < withBody.length; i += FILL_CHUNK) {
    const chunk = withBody.slice(i, i + FILL_CHUNK);
    const { data: missing, error } = await supabase
      .from("content")
      .select("id, external_id")
      .eq("source_id", sourceId)
      .is("body", null)
      .in("external_id", chunk.map((r) => r.external_id));
    if (error) {
      console.error("[ingest] Failed to look up rows missing a body:", { error });
      continue;
    }
    for (const row of (missing ?? []) as { id: string; external_id: string }[]) {
      const body = chunk.find((r) => r.external_id === row.external_id)?.body;
      if (!body) continue;
      const { error: updateError } = await supabase
        .from("content")
        .update({ body })
        .eq("id", row.id)
        .is("body", null);
      if (updateError) {
        console.error(`[ingest] Failed to fill body for ${row.id}:`, { error: updateError });
      } else {
        filled++;
      }
    }
  }
  return filled;
}
