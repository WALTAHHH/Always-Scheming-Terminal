/**
 * What changed between a company's last two earnings documents (shareholder
 * letter or earnings release). See docs/earnings-language-spec.md.
 *
 * Types and the free-reader cut only: this file reaches the browser, so no
 * findings go in it. They are in earnings-written.ts and the database.
 */

export interface EarningsDocument {
  /** Short period label, e.g. "Q3 2026". */
  period: string;
  /** Publication date, YYYY-MM-DD. */
  date: string;
  url: string;
}

export interface EarningsChange {
  kind: string;
  title: string;
  before: string;
  after: string;
}

/** The most characters that can be published in each field. */
export const CHANGE_LIMITS = { title: 120, before: 400, after: 400 } as const;

export interface EarningsComparison {
  /** What is compared, always like with like. */
  document: "shareholder letter" | "earnings release";
  previous: EarningsDocument;
  current: EarningsDocument;
  /** Most important first; the drawer shows the first few. */
  changes: EarningsChange[];
}

/** What a reader without Pro is told about the changes they don't get. */
export interface LockedChanges {
  count: number;
  /** The locked changes' kinds, most common first. Never their titles. */
  kinds: { kind: string; count: number }[];
}

export interface EarningsAnswer {
  comparison: EarningsComparison | null;
  /** Null when the reader gets everything. */
  locked: LockedChanges | null;
}

/**
 * The comparison cut down for a reader without Pro: one whole change, then
 * only how many others there are and of what kind. Something a company stopped
 * saying is the best example of what the comparison finds, so it goes first.
 */
export function cutForFree(comparison: EarningsComparison): EarningsAnswer {
  const { changes } = comparison;
  const free = changes.find((c) => c.kind === "Dropped") ?? changes[0];
  const rest = changes.filter((c) => c !== free);
  const counts = new Map<string, number>();
  for (const { kind } of rest) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const kinds = [...counts].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count);
  return {
    comparison: { ...comparison, changes: [free] },
    locked: rest.length ? { count: rest.length, kinds } : null,
  };
}
