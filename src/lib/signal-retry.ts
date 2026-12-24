/**
 * How long the daily extraction keeps trying an item whose scoring call or
 * signal insert failed. Three days gives about three daily runs, which covers
 * a model outage, and stops an item that can never be scored from costing a
 * call every day. Decision 040.
 */
export const RETRY_DAYS = 3;

/** Whether a failed item should stay in the queue for a later run. */
export function mayRetry(ingestedAt: string | null | undefined, now: number = Date.now()): boolean {
  const ingested = ingestedAt ? Date.parse(ingestedAt) : NaN;
  return now - ingested < RETRY_DAYS * 24 * 60 * 60 * 1000;
}
