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
  // "| GameDev Reports is powered by Mellow", "| Sponsored by X", "| Presented by X"
  { name: "sponsor line", pattern: /\s+[|–—-]\s+[^|]*\b(?:is )?(?:powered|sponsored|presented|brought to you) by\b[^|]*$/i },
  // Section and column labels
  {
    name: "section label",
    pattern: /\s+\|\s+(?:Opinion|Year in Review|Week in Views|Week in Mobile Games(?: podcast)?)\s*$/i,
  },
  // "| 18/12/26", "| 18/12/2026", "| 18.12.26"
  { name: "numeric date", pattern: /\s+\|\s+\d{1,2}[/.]\d{1,2}[/.](?:\d{2}|\d{4})\s*$/ },
  // "- November 2026", "- December 18 (2026)", "- December 18, 2026", "| Dec 18"
  {
    name: "month date",
    pattern: new RegExp(
      `\\s+[|–—-]\\s+(?:${MONTHS})\\.?(?:\\s+\\d{1,2}(?:st|nd|rd|th)?)?(?:,?\\s+\\(?\\d{4}\\)?)?\\s*$`,
      "i"
    ),
  },
];

/**
 * The title with known boilerplate suffixes removed. Rules run repeatedly,
 * so "X | Opinion | 18/12/26" loses both. A rule that would leave fewer than
 * 3 characters is skipped, so a title is never emptied.
 */
export function cleanTitle(title: string): string {
  let out = title.trim();
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const { pattern } of TITLE_SUFFIX_RULES) {
      const next = out.replace(pattern, "").trim();
      if (next !== out && next.length >= 3) {
        out = next;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return out;
}
