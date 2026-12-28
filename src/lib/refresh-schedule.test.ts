import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { STALE_AFTER_HOURS } from "./company-watch";
import { SETTLE_MINUTES } from "./new-stories";
import { MORNING_HOUR_UTC } from "./watch-email";

/** Vercel's free plan starts a cron at any time within its hour (decision 060). */
const { crons } = JSON.parse(readFileSync("vercel.json", "utf-8")) as { crons: { path: string; schedule: string }[] };
const hours = (path: string) => crons.filter((c) => c.path === path).map((c) => Number(c.schedule.split(" ")[1])).sort((a, b) => a - b);
const ingest = hours("/api/ingest");
const extract = hours("/api/admin/extract-signals");
/** Three batches of up to five minutes each. */
const EXTRACTION_MINUTES = 15;

it("runs each cron once a day, which is all the free plan accepts", () => {
  for (const c of crons) expect(c.schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
});

it("extracts signals in the hour after each ingest, and before the morning email", () => {
  expect(ingest).toHaveLength(2);
  expect(extract).toEqual(ingest.map((h) => h + 1));
  expect(extract[0]).toBeLessThan(MORNING_HOUR_UTC - 1);
});

it("holds new stories until their signals can be in", () => {
  expect(SETTLE_MINUTES).toBeGreaterThanOrEqual(2 * 60 + EXTRACTION_MINUTES);
});

it("calls collection stale after one missed run, and not before", () => {
  const longest = Math.max(ingest[1] - ingest[0], ingest[0] + 24 - ingest[1]) + 1;
  expect(STALE_AFTER_HOURS).toBeGreaterThan(longest);
  // The email runs from 13:00; the evening run before a missed morning ends by 23:00.
  expect(STALE_AFTER_HOURS).toBeLessThanOrEqual(MORNING_HOUR_UTC + 24 - (ingest[1] + 1));
});
