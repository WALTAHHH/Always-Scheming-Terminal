/**
 * Keyword allowlists for broad feeds, and the age limit for stored items.
 *
 * Some frontier sources (The Verge, Android Central, Simon Willison, arXiv) publish
 * far more than a games-and-frontier-tech feed wants. For a source listed
 * here, ingest keeps an item only when its title or body excerpt matches the
 * source's pattern. Sources not listed keep everything.
 *
 * Matched by the feed URL's host, so the rule follows the source however it
 * is named in Admin > Sources. A config list rather than a
 * `sources.include_keywords` column, so no migration.
 */

/** Games, XR and frontier-AI words shared by the broad feeds. */
const FRONTIER_AND_GAMES = [
  String.raw`(smart |ar |ai )?glasses`,
  String.raw`xr`,
  String.raw`android xr`,
  String.raw`(vr|ar|mixed reality) headsets?`,
  String.raw`headsets?`,
  String.raw`vision pro`,
  String.raw`meta quest`,
  String.raw`quest \d`,
  String.raw`ray-ban`,
  String.raw`world models?`,
  String.raw`voice (ai|assistant|mode|agent|model)s?`,
  String.raw`games?`,
  String.raw`gaming`,
  String.raw`gamers?`,
  String.raw`npcs?`,
  String.raw`wearables?`,
  String.raw`playstation`,
  String.raw`xbox`,
  String.raw`nintendo`,
  String.raw`steam deck`,
  String.raw`switch 2`,
  String.raw`unity`,
  String.raw`unreal engine`,
  String.raw`roblox`,
];

/**
 * Stricter words for arXiv (cs.HC, cs.GR): research abstracts say "game" for
 * game theory, so only video-game, XR and world-model terms count.
 */
const ARXIV_GAMES_AND_XR = [
  String.raw`video games?`,
  String.raw`(digital|computer|mobile|online|multiplayer|serious) games?`,
  String.raw`gameplay`,
  String.raw`game (engines?|design|development|levels?|worlds?|agents?|characters?)`,
  String.raw`players?`,
  String.raw`npcs?`,
  String.raw`non-player characters?`,
  String.raw`world models?`,
  String.raw`(virtual|augmented|mixed|extended) reality`,
  String.raw`vr`,
  String.raw`xr`,
  String.raw`(smart |ar )glasses`,
  String.raw`head-mounted displays?`,
  String.raw`headsets?`,
  String.raw`procedural (content )?generation`,
  String.raw`3d (assets?|scenes?|avatars?)`,
  String.raw`avatars?`,
  String.raw`unity`,
  String.raw`unreal engine`,
];

const wordPattern = (words: string[]) => new RegExp(String.raw`\b(?:${words.join("|")})\b`, "i");

export const SOURCE_KEYWORD_FILTERS: { host: string; pattern: RegExp }[] = [
  { host: "theverge.com", pattern: wordPattern(FRONTIER_AND_GAMES) },
  { host: "androidcentral.com", pattern: wordPattern(FRONTIER_AND_GAMES) },
  { host: "simonwillison.net", pattern: wordPattern(FRONTIER_AND_GAMES) },
  // export.arxiv.org and rss.arxiv.org both serve category feeds.
  { host: "arxiv.org", pattern: wordPattern(ARXIV_GAMES_AND_XR) },
];

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** The allowlist for a feed, or null when the source keeps every item. */
export function keywordFilterFor(feedUrl: string): RegExp | null {
  const host = hostOf(feedUrl);
  if (!host) return null;
  const rule = SOURCE_KEYWORD_FILTERS.find((r) => host === r.host || host.endsWith(`.${r.host}`));
  return rule?.pattern ?? null;
}

/** Whether ingest keeps an item from this feed. */
export function keepForSource(feedUrl: string, title: string, body: string | null): boolean {
  const pattern = keywordFilterFor(feedUrl);
  if (!pattern) return true;
  return pattern.test(`${title} ${body ?? ""}`);
}

/** Items published longer ago than this are not stored. */
export const MAX_ITEM_AGE_DAYS = 30;

/**
 * Whether an item is recent enough to store. Items with no date are kept,
 * since a missing date says nothing about age.
 */
export function isRecentEnough(publishedAt: string | null, now: Date, maxAgeDays = MAX_ITEM_AGE_DAYS): boolean {
  if (!publishedAt) return true;
  const t = Date.parse(publishedAt);
  if (Number.isNaN(t)) return true;
  return t >= now.getTime() - maxAgeDays * 86_400_000;
}
