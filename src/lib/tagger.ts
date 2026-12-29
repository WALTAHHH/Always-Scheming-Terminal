import { FLASH_LITE_2_5, generationConfig } from "./gemini-models";
import { isStoreDeal } from './store-deal';
import { createWordBoundaryRegex } from './utils';

/**
 * Hybrid tagging system
 * - Category: rule-based (derived from source type + keyword detection)
 * - Platform: rule-based (keyword matching with word boundaries)
 * - Theme: rule-based (keyword matching with word boundaries)
 * - Company: rule-based (name/alias matching) + AI fallback (OpenAI gpt-4o-mini)
 */

// ── Helpers ────────────────────────────────────────────────────────

/**
 * Check if ANY keyword matches in the text using word boundaries.
 * This prevents "ar" matching inside "year" or "vr" inside "every".
 */
function matchesAny(text: string, keywords: string[]): boolean {
  return keywords.some((kw) => {
    const re = createWordBoundaryRegex(kw);
    return re.test(text);
  });
}

/**
 * Count how many keywords match in the text using word boundaries.
 * Used for categories that require multiple signals to reduce false positives.
 */
function countMatches(text: string, keywords: string[]): number {
  return keywords.filter((kw) => {
    const re = createWordBoundaryRegex(kw);
    return re.test(text);
  }).length;
}

// ── Rule-based: Platform keywords ──────────────────────────────────
const PLATFORM_RULES: Record<string, string[]> = {
  mobile: [
    "mobile", "mobile game", "mobile gaming", "ios", "android",
    "iphone", "ipad", "app store", "google play", "smartphone",
    "mobile-first",
  ],
  console: [
    "console", "playstation", "ps5", "ps4", "ps3",
    "xbox", "xbox series", "nintendo", "switch", "switch 2",
    "game boy", "handheld",
  ],
  pc: [
    "pc gaming", "pc game", "steam", "epic games store",
    "gog", "windows gaming", "pc and console",
    // standalone "pc" is tricky — use word boundary but it's only 2 chars
    // we rely on the regex word boundary to handle this
    "pc",
  ],
  vr: [
    "virtual reality", "meta quest", "quest 2", "quest 3",
    "quest pro", "psvr", "vision pro", "mixed reality headset",
    // standalone "VR" — word boundary protects against "every", "over" etc.
    "vr",
  ],
  web: [
    "browser game", "browser-based", "html5", "webgl",
    "web game", "web gaming",
  ],
};

// ── Rule-based: Theme keywords ─────────────────────────────────────
const THEME_RULES: Record<string, string[]> = {
  ai: [
    "artificial intelligence", "machine learning", "generative ai",
    "llm", "chatgpt", "copilot", "ai-powered", "ai-first",
    "ai agent", "ai tool", "ai model",
    // standalone "AI" — word boundary handles it (won't match "said", "fair")
    "ai",
  ],
  ugc: [
    "ugc", "user-generated content", "user generated content",
    "roblox", "fortnite creative", "modding community",
    "mod support", "creator economy", "user-generated",
  ],
  "live-services": [
    "live service", "live-service", "live services", "live ops",
    "games as a service", "gaas", "battle pass", "season pass",
    "live game", "recurring revenue",
  ],
  "cloud-gaming": [
    "cloud gaming", "game streaming", "geforce now",
    "xbox cloud gaming", "luna", "cloud-based gaming",
  ],
  "vr-ar": [
    "virtual reality", "augmented reality", "mixed reality",
    "metaverse", "spatial computing", "xr",
    // Only match standalone VR/AR with word boundaries
    "vr", "ar",
  ],
  blockchain: [
    "blockchain", "nft", "web3", "crypto gaming",
    "play-to-earn", "play to earn", "p2e", "token",
    "on-chain",
  ],
  esports: [
    "esports", "e-sports", "esport", "competitive gaming",
    "tournament", "pro league", "competitive scene",
  ],
  indie: [
    "indie game", "indie developer", "indie studio",
    "independent developer", "solo dev", "small studio",
    "indie hit", "indie dev",
  ],
};

// ── Rule-based: Theme keywords ─────────────────────────────────────
const SOURCE_TYPE_TO_CATEGORY: Record<string, string> = {
  newsletter: "analysis",
  news: "article",
  analysis: "analysis",
  podcast: "podcast",
};

// ── Content category keywords (supplements source-based) ───────────
// These check BOTH title and content
const CATEGORY_RULES_FULL: Record<string, string[]> = {
  earnings: [
    "earnings", "revenue report", "quarterly results", "quarterly report",
    "fiscal year", "financial results", "operating profit",
    "operating income", "operating loss", "net income",
    "year-on-year", "year-over-year", "yoy",
  ],
  fundraising: [
    "funding round", "fundraising", "series a", "series b",
    "series c", "series d", "seed round", "seed funding",
    "investment round", "venture capital",
    // matchesAny escapes these, so the $ must not be escaped here.
    "is investing $", "to invest $", "will invest $",
  ],
  regulatory: [
    "federal trade commission", "competition authority", "antitrust",
    "competition and markets authority", "filed a lawsuit",
    "files a lawsuit", "class action", "class-action",
  ],
  release: [
    "launches", "now available", "out now", "release date",
    "coming to", "arrives on", "releasing", "announced for",
    "launches on", "hits stores", "available now",
  ],
  interview: [
    "interview", "speaks to", "talks to", "sits down with",
    "in conversation", "q&a", "talks about", "discusses",
  ],
};

// These check TITLE ONLY (too noisy in body text — cross-promos, etc.)
const CATEGORY_RULES_TITLE_ONLY: Record<string, string[]> = {
  podcast: [
    "podcast", "on the pod",
  ],
  opinion: [
    "opinion", "editorial", "| opinion",
  ],
  regulatory: [
    "sues", "sued", "lawsuit", "lawsuits", "ftc", "regulator", "regulators",
    "judge rules", "court rules",
  ],
  // Deals and layoffs read the title only: articles about something else often
  // mention an old one in passing. The AI tagger covers what a title omits.
  "m-and-a": [
    "acquisition", "acquisitions", "acquired", "acquires", "to acquire", "merger",
    "buyout", "takeover", "purchase agreement", "stake sale", "goes private", "go private", "take-private",
    "minority stake", "majority stake",
  ],
  layoffs: [
    "layoffs", "laid off", "laying off", "lays off", "lay off", "job cuts", "job losses",
    "workforce reduction", "downsizing", "restructuring",
    "lets go", "let go of", "cutting jobs", "cutting staff",
    "studio closure", "studio closures",
  ],
  leadership: [
    "appoints", "appointed", "new ceo", "named ceo", "steps down", "stepping down",
    "to step down", "departs", "departing", "resigns", "ousted",
  ],
  shutdown: [
    "shutting down", "to shut down", "end of service",
    "ceases operations", "to cease operations", "servers to close",
  ],
  // matchesAny escapes these, so the $ must not be escaped here.
  fundraising: ["raised $", "raises $", "secures $"],
  // Never plain "sales" or "sale": store discounts would match.
  sales: [
    "copies sold", "million copies", "units sold", "million units",
    "sales record", "sales records", "retail sales", "video game spending",
    "circana", "newzoo", "sensor tower", "appmagic",
  ],
};

/** Title wordings a fixed keyword cannot catch, such as "cut 1,900 jobs". */
const CATEGORY_TITLE_PATTERNS: Record<string, RegExp> = {
  "m-and-a":
    // A price guide also says "to buy" and "$50", so the amount must be in millions or more.
    /^(?!.*\b(how|where|best|deals)\b).*\b(buys|to buy|buying)\b.*(\b(studio|studios|publisher|developer|maker|stake|company)\b|[$£€]\d[\d.,]*\s?(m|bn|b|million|billion)\b)|(?<!\b(have|has|having) a )\bstake in\b/i,
  layoffs: /\b(cuts?|cutting|axes|slash(es)?|eliminates?)\b.{0,25}\b(jobs|roles|staff|positions|workforce|employees)\b/i,
  shutdown: /\bshuts down\b(?! (rumou?rs?|talk|speculation|claims|reports|suggestions)\b)/i,
};

/** Marketing sense of "acquisition": getting players, not buying companies. */
const USER_ACQUISITION = /\b(user|player|customer) acquisition\b|\bacquisition(,| and| &) (retention|moneti[sz]ation)\b/gi;

// ── Negative patterns for earnings headlines (exclude analysis/opinion pieces) ──
const EARNINGS_NEGATIVE_PATTERNS: string[] = [
  // Analysis/opinion indicators
  "analysis", "opinion", "editorial", "commentary", "perspective",
  "what it means", "what this means", "implications",
  "my take", "our take", "deep dive", "breakdown",
  // Future predictions (not actual earnings)
  "will dominate", "could dominate", "may dominate",
  "predictions", "forecast", "outlook", "trends to watch",
  // General industry pieces
  "state of the industry", "industry trends", "market overview",
];

// All possible categories (for UI to show even when count is 0)
export const ALL_CATEGORIES = [
  "earnings",
  "m-and-a",
  "fundraising",
  "layoffs",
  "leadership",
  "shutdown",
  "regulatory",
  "sales",
  "release",
  "interview",
  "podcast",
  "opinion",
];

// All possible platforms (for UI to show even when count is 0)
export const ALL_PLATFORMS = Object.keys(PLATFORM_RULES);

// All possible themes (for UI to show even when count is 0)
export const ALL_THEMES = Object.keys(THEME_RULES);

/**
 * Categories the daily signal extraction acts on (signal-extractor.ts). Admin
 * > Tags can reword them but not rename or turn them off, because code reads
 * these names (decision 043).
 */
export const SIGNAL_CATEGORIES = ["earnings", "m-and-a", "fundraising", "layoffs", "leadership", "shutdown", "regulatory", "sales"];

/**
 * Frontier themes where games meet emerging tech, for the Field Notes
 * newsletter. Only the AI tagger assigns them, from what the article is about,
 * never from a keyword match: "world model" in a procedural-art piece is not
 * about world models. Each has a one-line meaning the model reads.
 */
export const FRONTIER_THEMES: Record<string, string> = {
  "world-models": "AI models that generate or simulate interactive 3D worlds or game environments (e.g. Genie)",
  "voice-ai": "speech recognition, voice synthesis or real-time voice AI agents",
  "smart-glasses": "smart glasses and AR glasses as consumer devices",
  "xr-input": "input for VR/AR/XR: hand tracking, eye tracking, controllers, neural or wrist interfaces",
  "ai-dev-tools": "AI tools for building games or software: coding assistants, AI asset or animation pipelines",
  "ai-game-creation": "making or playing games generated by AI from prompts; AI-native game creation platforms",
  "generative-npcs": "characters or companions driven by language models or other generative AI",
  patents: "a patent filing, grant or patent dispute",
};

/** Themes the AI tagger may return. Anything else it says is dropped. */
export const AI_THEMES = [
  "ai",
  "ugc",
  "live-services",
  "cloud-gaming",
  "vr-ar",
  "blockchain",
  "esports",
  "indie",
  "mobile-first",
  "free-to-play",
  "premium",
  "subscription",
  ...Object.keys(FRONTIER_THEMES),
];

/** Every theme value an item can carry, from rules or the AI tagger. */
export const KNOWN_THEMES = [...new Set([...ALL_THEMES, ...AI_THEMES])];

export interface TagResult {
  category: string[];
  platform: string[];
  theme: string[];
  company: string[];
}

/**
 * Extract tags from an item using rule-based matching with word boundaries.
 */
export function tagItem(
  title: string,
  content: string | null,
  sourceType: string,
  custom?: CustomTaxonomy
): TagResult {
  const text = `${title} ${content || ""}`;

  // Category: only tag specific content types (not generic "analysis"/"article")
  const categories = new Set<string>();

  // Full text matching (title + content) for specific categories
  for (const [cat, keywords] of Object.entries(CATEGORY_RULES_FULL)) {
    if (cat === "earnings") {
      // Earnings requires 2+ keyword matches to reduce false positives
      const matchCount = countMatches(text, keywords);
      if (matchCount >= 2) {
        // Exclude analysis/opinion pieces by their headline only. Real earnings
        // reports routinely say "outlook", "forecast" or "analysis" in the body
        // (guidance, analyst notes), so checking the body tagged almost nothing.
        if (!matchesAny(title, EARNINGS_NEGATIVE_PATTERNS)) {
          categories.add(cat);
        }
      }
    } else if (matchesAny(text, keywords)) {
      categories.add(cat);
    }
  }

  // Title-only matching for categories prone to false positives in body text
  for (const [cat, keywords] of Object.entries(CATEGORY_RULES_TITLE_ONLY)) {
    const words = cat === "m-and-a" ? title.replace(USER_ACQUISITION, " ") : title;
    if (matchesAny(words, keywords) || CATEGORY_TITLE_PATTERNS[cat]?.test(words)) {
      categories.add(cat);
    }
  }

  // Platform: keyword matching with word boundaries
  const platforms = new Set<string>();
  for (const [platform, keywords] of Object.entries(PLATFORM_RULES)) {
    if (matchesAny(text, keywords)) {
      platforms.add(platform);
    }
  }

  // Theme: keyword matching with word boundaries
  const themes = new Set<string>();
  for (const [theme, keywords] of Object.entries(THEME_RULES)) {
    if (matchesAny(text, keywords)) {
      themes.add(theme);
    }
  }

  // Company: no longer tagged here; entity resolution now happens in ingest.ts
  // after items are inserted, via entity-resolver.ts

  // Built-in tags an admin renamed or turned off (Admin > Tags, decision 043).
  return applyBuiltinChanges({
    category: [...categories],
    platform: [...platforms],
    theme: [...themes],
    company: [], // Empty - entity resolution now happens async in ingest pipeline
  }, custom);
}


export const TAG_MODEL = FLASH_LITE_2_5;
const AI_TIMEOUT_MS = 4000;

/**
 * Wraps a promise with a hard timeout. Resolves with fallback value if exceeded.
 */
function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

/**
 * What each platform and category means to the AI tagger. The rules match
 * keywords; the AI reads what the article is about, so an article about a
 * console game gets "console" even when it never says the word.
 */
export const AI_PLATFORM_MEANINGS: Record<string, string> = {
  mobile: "games or business on phones and tablets",
  console: "games or business on PlayStation, Xbox, Nintendo or other consoles",
  pc: "games or tools on Windows, Mac, Linux or Steam",
  vr: "virtual, augmented or mixed reality headsets and glasses",
  web: "browser and web-based games",
};

export const AI_CATEGORY_MEANINGS: Record<string, string> = {
  earnings: "a company's financial results or guidance",
  "m-and-a": "an acquisition, merger or sale of a company or studio, or buying a stake in one",
  fundraising: "a funding round or investment in a company",
  layoffs: "job cuts or a studio closure",
  leadership: "a chief executive, studio head, founder or board member joining, leaving or being replaced",
  shutdown: "a game, service or platform closing down for good",
  regulatory: "a lawsuit or legal dispute (also between companies), a court ruling, a fine, an investigation, or a new rule from a government or regulator, that affects a company or the industry",
  sales: "sales, revenue, spending or player numbers for a game, platform or market (not a store discount)",
  release: "a game, product, update or tool launching or getting a date",
  interview: "mostly an interview with a named person",
  podcast: "a podcast episode",
  opinion: "an opinion, column, review or analysis piece",
};

/**
 * Starting meanings for the plain built-in themes, shown in Admin > Tags when
 * an admin edits one. The prompt lists these themes by name only, unless an
 * admin rewords one (then the new meaning goes in the prompt).
 */
export const BUILTIN_THEME_MEANINGS: Record<string, string> = {
  ai: "artificial intelligence and machine learning in games or the games business",
  ugc: "user-generated content, modding and creator platforms",
  "live-services": "games run as an ongoing service: seasons, battle passes, live operations",
  "cloud-gaming": "playing games streamed from the cloud",
  "vr-ar": "virtual, augmented or mixed reality",
  blockchain: "blockchain, NFTs, crypto and web3 games",
  esports: "competitive gaming, tournaments and leagues",
  indie: "independent and small studios and their games",
  "mobile-first": "games or companies built for phones first",
  "free-to-play": "free-to-play games and their business model",
  premium: "games sold for an upfront price",
  subscription: "game subscription services and their business",
  ...FRONTIER_THEMES,
};

/** An admin's change to one built-in tag (Admin > Tags, decision 043). */
export interface BuiltinTagChange {
  /** The name items carry now (the code name unless renamed). */
  slug: string;
  /** The admin's wording, or null to keep the built-in one. */
  meaning: string | null;
  /** Turned off: no rule or AI call gives it any more. */
  off: boolean;
  /** Folded into another tag (decision 063): `slug` is that tag, and it carries its own meaning. */
  folded?: boolean;
}

/**
 * Themes and categories an admin added in Admin > Tags (custom_tags table,
 * decision 040), slug -> one-line meaning, and changes to built-in ones keyed
 * by their code name (decision 043). Callers load them with
 * getActiveTaxonomy() in custom-tags.ts.
 */
export interface CustomTaxonomy {
  themes: Record<string, string>;
  categories: Record<string, string>;
  builtins?: { theme?: Record<string, BuiltinTagChange>; category?: Record<string, BuiltinTagChange> };
  /** Added or dismissed tags folded into another: old name -> the name items carry now. */
  folded?: { theme?: Record<string, string>; category?: Record<string, string> };
}

type BuiltinDimension = "theme" | "category";

/** The name a built-in tag carries now, or null when an admin turned it off. */
export function builtinName(dimension: BuiltinDimension, code: string, custom?: CustomTaxonomy): string | null {
  const change = custom?.builtins?.[dimension]?.[code];
  if (!change) return code;
  return change.off ? null : change.slug;
}

/** Built-in values as they are now: renamed ones under their new name, turned-off ones gone. */
export function liveBuiltins(dimension: BuiltinDimension, codes: readonly string[], custom?: CustomTaxonomy): string[] {
  return codes.map((c) => builtinName(dimension, c, custom)).filter((c): c is string => c !== null);
}

/** Maps rule-tagger output (code names) to the names admins chose; drops turned-off tags. */
export function applyBuiltinChanges<T extends { theme: string[]; category: string[] }>(tags: T, custom?: CustomTaxonomy): T {
  if (!custom?.builtins) return tags;
  return {
    ...tags,
    theme: [...new Set(liveBuiltins("theme", tags.theme, custom))],
    category: [...new Set(liveBuiltins("category", tags.category, custom))],
  };
}

const isFolded = (dimension: BuiltinDimension, code: string, custom?: CustomTaxonomy) =>
  custom?.builtins?.[dimension]?.[code]?.folded === true;

/** code name -> meaning, renamed and reworded as an admin set them, turned-off and folded ones left out. */
export function liveMeanings(dimension: BuiltinDimension, base: Record<string, string>, custom?: CustomTaxonomy): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [code, meaning] of Object.entries(base)) {
    if (isFolded(dimension, code, custom)) continue;
    const name = builtinName(dimension, code, custom);
    if (name) out[name] = custom?.builtins?.[dimension]?.[code]?.meaning ?? meaning;
  }
  return out;
}

/** The AI tagging prompt. Frontier themes, platforms and categories come with what they mean. */
export function buildAITagPrompt(title: string, excerpt: string, custom?: CustomTaxonomy): string {
  const meanings = (m: Record<string, string>) =>
    Object.entries(m)
      .map(([slug, meaning]) => `- ${slug}: ${meaning}`)
      .join("\n");
  const customThemes = Object.keys(custom?.themes ?? {}).length
    ? `Editor-added themes (use one only when the article is mainly about it):\n${meanings(custom!.themes)}\n`
    : "";
  // Plain built-in themes go in by name; one an admin reworded goes in with its meaning.
  const plain = AI_THEMES.filter((t) => !(t in FRONTIER_THEMES) && !isFolded("theme", t, custom));
  const reworded = plain.filter((t) => custom?.builtins?.theme?.[t]?.meaning && builtinName("theme", t, custom));
  const plainThemes = liveBuiltins("theme", plain.filter((t) => !reworded.includes(t)), custom);
  const rewordedThemes = reworded.length
    ? `${meanings(Object.fromEntries(reworded.map((t) => [builtinName("theme", t, custom)!, custom!.builtins!.theme![t].meaning!])))}\n`
    : "";
  return `Extract gaming industry tags from this article. Return JSON only, no markdown.
Format: {"companies":["Company Name"],"themes":["theme-slug"],"platforms":["platform"],"categories":["category"]}
Valid themes: ${plainThemes.join(", ")}
${rewordedThemes}Frontier themes (use one only when the article is mainly about it, not when a word merely appears):
${meanings(liveMeanings("theme", FRONTIER_THEMES, custom))}
${customThemes}Platforms (each the article's games, products or business are on):
${meanings(AI_PLATFORM_MEANINGS)}
Categories (the kind of story, when one fits):
${meanings({ ...liveMeanings("category", AI_CATEGORY_MEANINGS, custom), ...(custom?.categories ?? {}) })}
Only include what's clearly mentioned or clearly what the article is about. Empty arrays if none found.

Title: ${title}
Content: ${excerpt}`;
}

/**
 * Regulators the AI returns as companies. The daily extraction treats signals
 * of one type that share a company as repeats, so with "FTC" as a company one
 * FTC case would hide the next one against someone else.
 */
const REGULATORS = new Set([
  "ftc", "federal trade commission", "us federal trade commission", "cma", "competition and markets authority",
  "european commission", "eu", "doj", "department of justice", "us department of justice", "sec",
]);

function withoutRegulators(companies: string[]): string[] {
  return companies.filter((c) => typeof c !== "string" || !REGULATORS.has(c.trim().toLowerCase()));
}

/** The model calls some store deals `sales`, though the prompt says not to. */
function withoutDealSales(title: string, categories: string[]): string[] {
  return isStoreDeal(title) ? categories.filter((c) => c !== "sales") : categories;
}

/** Keeps only theme slugs the tagger may return, lowercased and deduplicated. */
export function keepKnownAIThemes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const known = new Set(AI_THEMES);
  const out = raw
    .filter((t): t is string => typeof t === "string")
    .map((t) => t.trim().toLowerCase())
    .filter((t) => known.has(t));
  return [...new Set(out)];
}

/** Keeps only values from `allowed`, lowercased and deduplicated. */
export function keepKnown(raw: unknown, allowed: readonly string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const known = new Set(allowed);
  const out = raw
    .filter((t): t is string => typeof t === "string")
    .map((t) => t.trim().toLowerCase())
    .filter((t) => known.has(t));
  return [...new Set(out)];
}

export interface AITagResult {
  company: string[];
  theme: string[];
  /** Platforms and categories the AI read from the article (absent from older callers and tests). */
  platform?: string[];
  category?: string[];
  /** Why the call failed (no key, HTTP error, timeout, bad JSON), or null. */
  error: string | null;
}

const TIMED_OUT = Symbol("timeout");

/**
 * AI-based tagging using Google Gemini Flash, saying whether the call worked.
 * Augments rule-based tags with companies/themes the rules miss.
 * Requires GOOGLE_AI_API_KEY in env.
 */
export async function tagItemWithAIDetailed(
  title: string,
  content: string | null,
  custom?: CustomTaxonomy,
  fetchImpl: typeof fetch = fetch
): Promise<AITagResult> {
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) {
    return { company: [], theme: [], error: "GOOGLE_AI_API_KEY is not set" };
  }

  const excerpt = content ? content.slice(0, 500) : "";

  const prompt = buildAITagPrompt(title, excerpt, custom);

  const call = async (): Promise<AITagResult> => {
    const response = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${TAG_MODEL}:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: generationConfig(TAG_MODEL, { short: true }),
        }),
      }
    );

    if (!response.ok) {
      console.error(`Gemini API error: ${response.status}`);
      return { company: [], theme: [], error: `Gemini HTTP ${response.status}` };
    }

    const data = await response.json();
    const text: string = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const parsed = JSON.parse(cleaned);

    return {
      company: Array.isArray(parsed.companies) ? withoutRegulators(parsed.companies) : [],
      theme: custom
        ? keepKnown(parsed.themes, [...liveBuiltins("theme", AI_THEMES, custom), ...Object.keys(custom.themes)])
        : keepKnownAIThemes(parsed.themes),
      platform: keepKnown(parsed.platforms, Object.keys(AI_PLATFORM_MEANINGS)),
      category: withoutDealSales(
        title,
        keepKnown(parsed.categories, [...liveBuiltins("category", Object.keys(AI_CATEGORY_MEANINGS), custom), ...Object.keys(custom?.categories ?? {})])
      ),
      error: null,
    };
  };

  try {
    const result = await withTimeout<AITagResult | typeof TIMED_OUT>(call(), AI_TIMEOUT_MS, TIMED_OUT);
    if (result === TIMED_OUT) return { company: [], theme: [], error: `timed out after ${AI_TIMEOUT_MS} ms` };
    return result;
  } catch (err) {
    console.error("AI tagging failed:", err);
    return { company: [], theme: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * AI-based tagging using Google Gemini Flash.
 * Falls back to empty arrays on any failure or timeout. `custom` is required:
 * without the tags as an admin named them (getActiveTaxonomy), an item gets
 * names that were renamed, folded or turned off.
 */
export async function tagItemWithAI(
  title: string,
  content: string | null,
  custom: CustomTaxonomy
): Promise<{ company: string[]; theme: string[] }> {
  const { company, theme } = await tagItemWithAIDetailed(title, content, custom);
  return { company, theme };
}
