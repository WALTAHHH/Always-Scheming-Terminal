import { titleFormat } from "./signal-prompt";

/**
 * Strips feed boilerplate from the end of item titles at ingest.
 *
 * Rules apply to every source: each one matches only a trailing segment after
 * " | " or " - ", so a title's own words are never touched. "Part N" stays,
 * because it tells two items of a series apart.
 *
 * To add a rule, add a pattern and a test case in title-clean.test.ts.
 */

const MONTHS =
  "January|February|March|April|May|June|July|August|September|October|November|December|" +
  "Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec";

/** Trailing segments to remove, each anchored to the end of the title. */
export const TITLE_SUFFIX_RULES: { name: string; pattern: RegExp }[] = [
  // "| GameDev Reports is powered by Mellow" (any text after " | "), or
  // "- Sponsored by X" (after a dash only when the segment starts that way,
  // and not "powered by", so "New console - powered by AMD Zen 6" keeps
  // its words).
  {
    name: "sponsor line",
    pattern:
      /(?:\s+\|\s+[^|]*\b(?:is )?(?:powered|sponsored|presented|brought to you) by\b[^|]*|\s+[–—-]\s+(?:sponsored|presented|brought to you) by\b[^|–—-]*)$/i,
  },
  // Section and column labels. "| ... podcast" is kept on purpose: signal
  // scoring reads the stored title and caps a title ending in "| ... podcast"
  // as commentary (titleFormat in signal-prompt.ts).
  {
    name: "section label",
    pattern: /\s+\|\s+(?:Opinion|Year in Review|Week in Views)\s*$/i,
  },
  // "| 18/12/26", "| 18/12/2026", "| 18.12.26"
  { name: "numeric date", pattern: /\s+\|\s+\d{1,2}[/.]\d{1,2}[/.](?:\d{2}|\d{4})\s*$/ },
  // "- November 2026", "- December 18 (2026)", "- December 18, 2026", "| Dec 18".
  // A bare month is kept ("Ubisoft Forward - June" names the event).
  {
    name: "month date",
    pattern: new RegExp(
      `\\s+[|–—-]\\s+(?:${MONTHS})\\.?(?:\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\(?\\d{4}\\)?)?|,?\\s+\\(?\\d{4}\\)?)\\s*$`,
      "i"
    ),
  },
];

/**
 * The title with known boilerplate suffixes removed. Rules run repeatedly,
 * so "X | Opinion | 18/12/26" loses both. A cut is skipped when it would
 * leave fewer than 3 characters, or when it would change how signal scoring
 * reads the title's format (roundup, commentary or news; titleFormat), since
 * scoring reads the stored title.
 */
export function cleanTitle(title: string): string {
  let out = title.trim();
  const format = titleFormat(out);
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const { pattern } of TITLE_SUFFIX_RULES) {
      const next = out.replace(pattern, "").trim();
      if (next !== out && next.length >= 3 && titleFormat(next) === format) {
        out = next;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return out;
}

/**
 * The feed's own title for each item, keyed the way ingest builds
 * external_id. Rule tags read these, so "| Opinion" still tags an opinion
 * piece after it is cut from the stored title. When two items share a key,
 * the first one wins, as it does in the upsert.
 */
export function rawTitlesByExternalId(
  items: { guid?: string; link?: string; title?: string }[]
): Map<string, string> {
  const map = new Map<string, string>();
  for (const item of items) {
    const key = item.guid || item.link || item.title || "";
    if (!map.has(key)) map.set(key, item.title || "");
  }
  return map;
}
