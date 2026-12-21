import type { SweepResult } from "./ai-tagging";

/**
 * Daily retry for items left with no tags (Vercel cron, 08:30 UTC, after
 * ingest). It ran inside ingest until Dec 2026, where it had about 20 seconds
 * and 40 items a day, so the backlog never cleared (decision 018).
 */
export const SWEEP_MAX_ITEMS = 400;
export const SWEEP_BUDGET_MS = 240_000;

/** One ingestion_logs line (no source) so the run's counts are kept. */
export function sweepLogLines(sweep: SweepResult): string[] {
  const lines = [
    `Untagged sweep: ${sweep.untagged} untagged, ${sweep.attempted} retried, ${sweep.nowTagged} now tagged, ` +
      `${sweep.noTagsFound} no tag found, ${sweep.failed} failed`,
  ];
  return [...lines, ...sweep.errors];
}
