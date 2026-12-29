import type { createServerClient } from "./supabase";
import { fetchPage, PageError } from "./fetch-page";
import { processNewItems, type IngestResult } from "./ingest";
import { asItemTags, type ItemTags } from "./ai-tagging";
import { extractSignal } from "./signal-extractor";
import { cleanTitle } from "./title-clean";
import { truncateExcerpt } from "./feed-text";
import {
  cleanStoryUrl,
  HAND_PREFIX,
  hostOf,
  isFrontPage,
  matchSource,
  readDate,
  readPage,
  storyUrlKey,
  type SourceForMatch,
} from "./story-link";

/**
 * Adds one story to AST by its link (Admin > Pipeline, decision 064). The
 * page is read for its own title, summary and date; whatever it does not give
 * is asked for. From there the story takes the same path as one from a feed.
 */

type Db = ReturnType<typeof createServerClient>;

export interface StoryInput {
  url: string;
  title?: string;
  body?: string;
  published_at?: string;
  source_name?: string;
}

export interface StoryDraft {
  url: string;
  title: string;
  body: string;
  /** ISO time, or empty when the page gives none. */
  published_at: string;
  source_name: string;
}

export interface AddedStory {
  id: string;
  title: string;
  url: string;
  source: string;
  published_at: string | null;
  tags: ItemTags;
  signal: string | null;
}

export type AddStoryResult =
  | { status: "added"; story: AddedStory; newSource: boolean; notes: string[] }
  | { status: "exists"; story: { title: string; url: string; source: string } }
  /** The page did not say enough: the form asks for the rest. */
  | { status: "needs_details"; reason: string; draft: StoryDraft }
  | { status: "invalid"; error: string };

/** The route may run 60 s. Tagging and scoring stop starting new AI calls here. */
const AI_BUDGET_MS = 25_000;

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** A story already in AST under this link, whichever source it came from. */
async function findByLink(db: Db, url: string) {
  const key = storyUrlKey(url)!;
  const { pathname, search } = new URL(url);
  const literal = (s: string) => s.replace(/[\\%_]/g, "\\$&");
  let inUrl = literal(`${hostOf(url)}${pathname.replace(/\/+$/, "")}`);
  // A link such as /?p=123 or /watch?v=x is told apart by its query, so the
  // database must look for that too, or a busy site has too many matches.
  const longest = search.slice(1).split("&").sort((a, b) => b.length - a.length)[0];
  if (longest) inUrl += `%${literal(longest)}`;
  // Loose match in the database (feeds store links with tracking parameters),
  // exact match on the link key here.
  const { data, error } = await db
    .from("content")
    .select("title, url, sources(name)")
    .ilike("url", `%${inUrl}%`)
    .order("ingested_at", { ascending: false })
    .limit(1000);
  if (error) throw new Error(`Could not check for this story: ${error.message}`);
  const rows = (data ?? []) as unknown as { title: string; url: string; sources: { name: string } | null }[];
  const hit = rows.find((r) => storyUrlKey(r.url) === key);
  return hit ? { title: hit.title, url: hit.url, source: hit.sources?.name ?? "" } : null;
}

/** The publisher's source, made without a feed when AST does not follow the site. */
async function sourceFor(db: Db, url: string, name: string): Promise<{ source: SourceForMatch; made: boolean }> {
  const { data, error } = await db.from("sources").select("id, name, url, feed_url, source_type, active");
  if (error) throw new Error(`Could not load sources: ${error.message}`);
  const match = matchSource(url, (data ?? []) as SourceForMatch[]);
  if (match) return { source: match, made: false };

  const host = hostOf(url)!;
  const feedUrl = HAND_PREFIX + host;
  const off = (data ?? []).find((s) => s.feed_url === feedUrl);
  // Stories from a source that is off are hidden everywhere.
  if (off) throw new InputError(`${off.name} is turned off in Admin > Sources. Enable it there, then add the story.`);
  const { data: made, error: insertError } = await db
    .from("sources")
    .insert({ name: name || host, url: new URL(url).origin, feed_url: feedUrl, source_type: "news", active: true })
    .select("id, name, url, feed_url, source_type, active")
    .single();
  if (insertError || !made) throw new Error(`Could not save the source: ${insertError?.message ?? "no answer"}`);
  return { source: made as SourceForMatch, made: true };
}

class InputError extends Error {}

export async function addStory(
  db: Db,
  input: StoryInput,
  { fetcher = fetchPage, now = Date.now() }: { fetcher?: typeof fetchPage; now?: number } = {}
): Promise<AddStoryResult> {
  const cleaned = typeof input.url === "string" && input.url.length <= 2000 ? cleanStoryUrl(input.url) : null;
  if (!cleaned) return { status: "invalid", error: "That is not a web link." };
  if (isFrontPage(cleaned)) return { status: "invalid", error: "That is a site's front page. Paste the link to one story." };

  const already = await findByLink(db, cleaned);
  if (already) return { status: "exists", story: already };

  let draft: StoryDraft = {
    url: cleaned,
    title: text(input.title, 300),
    body: truncateExcerpt(text(input.body, 5000)),
    published_at: readDate(input.published_at, now) ?? "",
    source_name: text(input.source_name, 80),
  };
  let author: string | null = null;

  // With a title given, the person has filled in the form: use what they wrote.
  if (!draft.title) {
    let reason = "";
    try {
      const page = await fetcher(cleaned);
      const seen = readPage(page.html, page.url, now);
      // A redirect to a front page or a sign-in page loses the story's address.
      const landed = cleanStoryUrl(page.url);
      const url = seen.canonicalUrl ?? (seen.title && landed && !isFrontPage(landed) ? landed : cleaned);
      if (storyUrlKey(url) !== storyUrlKey(cleaned)) {
        const known = await findByLink(db, url);
        if (known) return { status: "exists", story: known };
      }
      author = seen.author;
      draft = {
        url,
        title: seen.title?.slice(0, 300) ?? "",
        body: seen.body ?? "",
        published_at: seen.publishedAt ?? "",
        source_name: seen.siteName?.slice(0, 80) ?? "",
      };
      if (!draft.title) reason = "The page did not give a title.";
      else if (!draft.published_at) reason = "The page did not give a date.";
    } catch (err) {
      if (!(err instanceof PageError)) throw err;
      reason = `AST could not read the page: ${err.message}.`;
    }
    if (reason) return { status: "needs_details", reason, draft };
  }
  if (!draft.published_at) return { status: "needs_details", reason: "The story needs a date that is not in the future.", draft };

  let source: SourceForMatch;
  let made: boolean;
  try {
    ({ source, made } = await sourceFor(db, draft.url, draft.source_name));
  } catch (err) {
    if (err instanceof InputError) return { status: "invalid", error: err.message };
    throw err;
  }

  const externalId = HAND_PREFIX + storyUrlKey(draft.url);
  const { data: row, error } = await db
    .from("content")
    // content_type has a default in the database, as for stories from feeds.
    .insert({
      source_id: source.id,
      external_id: externalId,
      title: cleanTitle(draft.title),
      body: draft.body || null,
      url: draft.url,
      author,
      published_at: draft.published_at,
      tags: {},
    } as never)
    .select("id, title, body, external_id")
    .single();
  if (error?.code === "23505") {
    return { status: "exists", story: { title: draft.title, url: draft.url, source: source.name } };
  }
  if (error || !row) throw new Error(`Could not save the story: ${error?.message ?? "no answer"}`);
  const item = row as unknown as { id: string; title: string; body: string | null; external_id: string };

  // The story is stored: from here on, trouble is a note and not a failure.
  const run: IngestResult = { source: source.name, fetched: 1, inserted: 1, filtered: 0, errors: [], notes: [] };
  const deadline = now + AI_BUDGET_MS;
  const read = async () => {
    const { data } = await db
      .from("content")
      .select("tags, signals_extracted_at, signals(signal_type), content_tags(entity_id)")
      .eq("id", item.id)
      .single();
    return data as unknown as {
      tags: unknown;
      signals_extracted_at: string | null;
      signals: { signal_type: string }[] | null;
      content_tags: { entity_id: string | null }[] | null;
    } | null;
  };
  let stored: Awaited<ReturnType<typeof read>> = null;
  try {
    await processNewItems(db, source, [item], new Map([[externalId, draft.title]]), deadline, run);
    stored = await read();
    // Scoring ran before the AI tags. The scheduled run takes the newest
    // stories first and may never reach an older one, so try again now.
    if (stored && !stored.signals_extracted_at) {
      const tags = asItemTags(stored.tags);
      await extractSignal({
        supabase: db,
        item: { ...item, tags: { ...tags }, sources: { source_type: source.source_type } },
        hasResolvedEntity: !!stored.content_tags?.some((t) => t.entity_id),
        deadline,
      });
      stored = await read();
    }
  } catch (err) {
    console.error(`[add-story] Processing failed for ${item.id}:`, err);
    run.notes!.push("Tagging did not finish.");
  }

  return {
    status: "added",
    story: {
      id: item.id,
      title: item.title,
      url: draft.url,
      source: source.name,
      published_at: draft.published_at,
      tags: asItemTags(stored?.tags),
      signal: stored?.signals?.[0]?.signal_type ?? null,
    },
    newSource: made,
    notes: run.notes ?? [],
  };
}

/** Takes back a story that was added by link. Never touches one from a feed. */
export async function removeStory(db: Db, id: string): Promise<boolean> {
  const { data, error } = await db
    .from("content")
    .delete()
    .eq("id", id)
    .like("external_id", `${HAND_PREFIX}%`)
    .select("id");
  if (error) throw new Error(`Could not remove the story: ${error.message}`);
  return (data ?? []).length > 0;
}
