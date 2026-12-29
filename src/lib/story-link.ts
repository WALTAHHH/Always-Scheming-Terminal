import { htmlToText, truncateExcerpt } from "./feed-text";

/**
 * Pure helpers for adding one story by its link (Admin > Pipeline, decision
 * 064): cleaning and comparing links, and reading a page's own title, summary
 * and date from its HTML.
 */

/**
 * Marks what was added by hand. A story's `external_id` is this plus its link
 * key. A source made for such stories has this plus the site's host as its
 * `feed_url`: it has no feed, so ingest and the health checks leave it out.
 */
export const HAND_PREFIX = "manual:";

export function isHandSource(feedUrl: string | null | undefined): boolean {
  return !!feedUrl?.startsWith(HAND_PREFIX);
}

const TRACKING_PARAM = /^(utm_\w+|fbclid|gclid|dclid|msclkid|igshid|mc_cid|mc_eid|cmpid|_hsenc|_hsmi|ref_src|si)$/i;

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** The link as stored: no tracking parameters, no fragment. Null when it is not a web link. */
export function cleanStoryUrl(raw: string): string | null {
  const text = raw.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname.includes(".") || url.username || url.password) return null;
  for (const name of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(name)) url.searchParams.delete(name);
  }
  url.hash = "";
  return url.toString();
}

/** Equal for two links to one page: ignores http/https, www, tracking, parameter order and a final slash. */
export function storyUrlKey(raw: string): string | null {
  const clean = cleanStoryUrl(raw);
  if (!clean) return null;
  const url = new URL(clean);
  url.searchParams.sort();
  return `${hostOf(clean)}${url.pathname.replace(/\/+$/, "")}${url.search}`;
}

/** A site's front page, which is not a story. */
export function isFrontPage(url: string): boolean {
  const u = new URL(url);
  return u.pathname.replace(/\/+$/, "") === "" && !u.search;
}

export interface PageDetails {
  title: string | null;
  body: string | null;
  publishedAt: string | null;
  siteName: string | null;
  author: string | null;
  /** The page's own address for itself, when it gives one on the same site. */
  canonicalUrl: string | null;
}

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-z][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
}

/** Every object in the page's JSON-LD blocks, including those inside @graph. */
function jsonLd(html: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const visit = (node: unknown, depth: number) => {
    if (depth > 4 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach((n) => visit(n, depth + 1));
    const obj = node as Record<string, unknown>;
    found.push(obj);
    visit(obj["@graph"], depth + 1);
  };
  for (const m of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script/gi)) {
    try {
      visit(JSON.parse(m[1]), 0);
    } catch {
      // A broken block tells us nothing; the meta tags may still.
    }
  }
  return found;
}

const ARTICLE_TYPE = /(Article|Posting|Report|VideoObject|PodcastEpisode)$/;

/** ISO time, or null when it is missing, unreadable, before 1995 or more than a day ahead. */
export function readDate(raw: unknown, now = Date.now()): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const t = Date.parse(raw.trim());
  if (Number.isNaN(t) || t < Date.UTC(1995, 0, 1) || t > now + 86_400_000) return null;
  return new Date(Math.min(t, now)).toISOString();
}

/** A date in the link itself, such as /2026/12/28/ or /2026-12-28-. */
function dateInUrl(url: string, now: number): string | null {
  const m = new URL(url).pathname.match(/\/(20\d\d)[/-](0[1-9]|1[0-2])[/-](0[1-9]|[12]\d|3[01])(?=[/-]|$)/);
  return m ? readDate(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`, now) : null;
}

/** Pages that stand in for the story: bot checks, sign-in walls, errors. */
const NOT_THE_STORY =
  /^(just a moment|attention required|access (to this page has been )?denied|are you (a )?(human|robot)|robot check|verify(ing)? you are|please (verify|enable)|log ?in|sign ?in|subscribe|403|404|error|page not found|not found|untitled|before you continue)\b/i;

/** Reads what the page says about itself. The article text is never read. */
export function readPage(html: string, pageUrl: string, now = Date.now()): PageDetails {
  const meta = new Map<string, string>();
  for (const m of html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const a = attributes(m[0]);
    const name = (a.property || a.name || a.itemprop || "").toLowerCase();
    if (name && a.content?.trim() && !meta.has(name)) meta.set(name, htmlToText(a.content));
  }
  const first = (...names: string[]) => names.map((n) => meta.get(n)).find(Boolean) ?? null;
  const article = jsonLd(html).find((o) =>
    [o["@type"]].flat().some((t) => typeof t === "string" && ARTICLE_TYPE.test(t))
  );
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? htmlToText(v) : null);

  const siteName = first("og:site_name");
  let title =
    first("og:title", "twitter:title") ??
    text(article?.headline) ??
    text(html.match(/<title\b[^>]*>([\s\S]*?)<\/title/i)?.[1]);
  // "Story | Site" and "Story - Site": the site is shown beside the title anyway.
  if (title && siteName && title.toLowerCase().endsWith(siteName.toLowerCase())) {
    const cut = title.slice(0, -siteName.length).replace(/\s+[|–—·:-]\s*$/, "");
    if (cut.length < title.length - siteName.length && cut.length >= 3) title = cut.trim();
  }
  if (title && NOT_THE_STORY.test(title)) title = null;

  const body = first("og:description", "description", "twitter:description") ?? text(article?.description);
  const publishedAt =
    [
      meta.get("article:published_time"),
      article?.datePublished,
      article?.uploadDate,
      meta.get("datepublished"),
      meta.get("parsely-pub-date"),
      meta.get("date"),
      meta.get("dc.date.issued"),
    ]
      .map((d) => readDate(d, now))
      .find(Boolean) ?? dateInUrl(pageUrl, now);

  const authorNode = [article?.author].flat()[0] as { name?: unknown } | string | undefined;
  const author = text(typeof authorNode === "string" ? authorNode : authorNode?.name) ?? first("author");

  let canonicalUrl: string | null = null;
  const link = [...html.matchAll(/<link\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)]
    .map((m) => attributes(m[0]))
    .find((a) => a.rel?.toLowerCase() === "canonical" && a.href);
  for (const raw of [link?.href && htmlToText(link.href), meta.get("og:url")]) {
    if (!raw || canonicalUrl) continue;
    try {
      const clean = cleanStoryUrl(new URL(raw, pageUrl).toString());
      if (clean && hostOf(clean) === hostOf(pageUrl) && !isFrontPage(clean)) canonicalUrl = clean;
    } catch {
      // Not a link.
    }
  }

  return {
    title,
    body: title && body ? truncateExcerpt(body) : null,
    publishedAt,
    siteName,
    author: author && !/^https?:/i.test(author) ? author.slice(0, 200) : null,
    canonicalUrl,
  };
}

export interface SourceForMatch {
  id: string;
  name: string;
  url: string;
  feed_url: string;
  source_type: string;
  active: boolean | null;
}

/** Hosts that carry many publishers, where the host alone does not say whose story it is. */
const SHARED_HOSTS = new Set([
  "youtube.com", "medium.com", "x.com", "twitter.com", "reddit.com", "linkedin.com", "github.com",
  "facebook.com", "substack.com", "sites.google.com", "podcasts.apple.com", "open.spotify.com",
]);

/**
 * The source already in AST that publishes this link, if any. A source whose
 * address has a path (example.com/games) is preferred when the link is under it.
 */
export function matchSource<T extends SourceForMatch>(storyUrl: string, sources: T[]): T | null {
  const host = hostOf(storyUrl);
  if (!host) return null;
  const path = `${new URL(storyUrl).pathname}/`;
  let best: { source: T; score: number } | null = null;
  for (const source of sources) {
    if (!source.active) continue;
    const hand = isHandSource(source.feed_url);
    if (hand ? source.feed_url !== HAND_PREFIX + host : hostOf(source.url) !== host) continue;
    const base = hand ? "" : new URL(source.url).pathname.replace(/\/+$/, "");
    const under = base !== "" && path.startsWith(`${base}/`);
    if (!hand && !under && SHARED_HOSTS.has(host)) continue;
    const score = hand ? 0 : under ? 1 + base.length : 1;
    if (!best || score > best.score) best = { source, score };
  }
  return best?.source ?? null;
}
