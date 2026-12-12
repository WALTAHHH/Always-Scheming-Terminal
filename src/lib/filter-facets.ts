/**
 * Facet de-duplication for the Filters tray (card t_be264e83).
 *
 * The SOURCE facet used to render one row per `sources` DB row. When the
 * `sources` table held duplicate publisher rows (e.g. three `UploadVR` rows
 * from repeated feed inserts — see the 0NN_sources_feed_url_unique migration
 * that now prevents recurrence), the tray listed the same source multiple
 * times. The counts were already merged by name in `computeTagCounts`
 * (Feed.tsx keys `_sources` by display name), so only the option list needed
 * collapsing.
 *
 * These helpers are the last line of defence: even if duplicate rows slip
 * back in, the facet collapses them into one entry whose count is the sum of
 * the underlying rows. Selecting the entry still filters on the display name,
 * which already matches every underlying row.
 */

export interface FacetEntry {
  value: string;
  count: number;
}

/**
 * Normalize a facet display name for de-duplication: trim, collapse internal
 * whitespace, and casefold. "UploadVR", "UploadVR " and "uploadvr" all map to
 * the same key — a publisher is the same publisher regardless of spacing/case
 * noise in its configured name.
 */
export function normalizeFacetName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Collapse duplicate facet entries into one per normalized name, summing
 * counts. The first spelling encountered wins as the display label, so caller
 * ordering (e.g. original DB order) decides which label is shown. Input order
 * of distinct entries is preserved.
 */
export function dedupeFacets(entries: FacetEntry[]): FacetEntry[] {
  const byKey = new Map<string, FacetEntry>();
  for (const entry of entries) {
    const key = normalizeFacetName(entry.value);
    const existing = byKey.get(key);
    if (existing) {
      existing.count += entry.count;
    } else {
      byKey.set(key, { value: entry.value, count: entry.count });
    }
  }
  return Array.from(byKey.values());
}
