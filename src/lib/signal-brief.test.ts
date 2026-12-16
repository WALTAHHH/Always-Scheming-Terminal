import { describe, expect, it } from "vitest";
import { buildBrief, rankSignal, type BriefSignal } from "./signal-brief";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const sig = (id: string, score: number, ageH: number | null, extra: Partial<BriefSignal> = {}): BriefSignal => ({
  id,
  investment_relevance_score: score,
  companies: [],
  published_at: ageH === null ? null : hoursAgo(ageH),
  created_at: null,
  ...extra,
});
const ids = (xs: { signal: BriefSignal }[]) => xs.map((x) => x.signal.id);
const none = new Set<string>();

describe("rankSignal", () => {
  it("halves relevance every 36 hours", () => {
    expect(rankSignal(sig("a", 0.8, 0), NOW, none)).toBeCloseTo(0.8);
    expect(rankSignal(sig("a", 0.8, 36), NOW, none)).toBeCloseTo(0.4);
  });

  it("adds coverage for extra reports, capped at +0.15", () => {
    expect(rankSignal(sig("a", 0.5, 0, { report_count: 2 }), NOW, none)).toBeCloseTo(0.55);
    expect(rankSignal(sig("a", 0.5, 0, { report_count: 9 }), NOW, none)).toBeCloseTo(0.65);
  });

  it("adds 0.1 for a watched company, matched case-insensitively", () => {
    const s = sig("a", 0.5, 0, { companies: ["Roblox"] });
    expect(rankSignal(s, NOW, new Set(["roblox"]))).toBeCloseTo(0.6);
  });
});

describe("buildBrief", () => {
  it("ranks by impact, not time: a fresh big story beats a newer small one", () => {
    const b = buildBrief([sig("small-new", 0.64, 1), sig("big", 0.83, 3)], { now: NOW, watched: none, window: "week" });
    expect(ids(b.top)).toEqual(["big", "small-new"]);
  });

  it("lets a strong story from today outrank a stronger one from last week", () => {
    const b = buildBrief([sig("old", 0.95, 120), sig("today", 0.7, 2)], { now: NOW, watched: none, window: "week" });
    expect(ids(b.top)[0]).toBe("today");
  });

  it("splits into top 3, up to 5 notable, and the rest", () => {
    const list = Array.from({ length: 11 }, (_, i) => sig(`s${i}`, 0.9 - i * 0.05, 1));
    const b = buildBrief(list, { now: NOW, watched: none, window: "week" });
    expect(ids(b.top)).toEqual(["s0", "s1", "s2"]);
    expect(ids(b.notable)).toEqual(["s3", "s4", "s5", "s6", "s7"]);
    expect(ids(b.rest)).toEqual(["s8", "s9", "s10"]);
  });

  it("Today keeps the last 24 hours only; This week keeps 7 days and undated ones", () => {
    const list = [sig("2h", 0.5, 2), sig("30h", 0.9, 30), sig("9d", 0.9, 24 * 9), sig("undated", 0.9, null)];
    expect(ids(buildBrief(list, { now: NOW, watched: none, window: "today" }).top)).toEqual(["2h"]);
    const week = buildBrief(list, { now: NOW, watched: none, window: "week" });
    expect([...ids(week.top), ...ids(week.notable)].sort()).toEqual(["2h", "30h", "undated"]);
  });

  it("keeps signals outside the window reachable, newest first", () => {
    const list = [sig("2h", 0.5, 2), sig("9d", 0.9, 24 * 9), sig("8d", 0.4, 24 * 8)];
    const b = buildBrief(list, { now: NOW, watched: none, window: "week" });
    expect(b.older.map((s) => s.id)).toEqual(["8d", "9d"]);
    expect(ids(b.top)).toEqual(["2h"]);
  });

  it("treats a future-dated signal as brand new", () => {
    const future = { ...sig("f", 0.5, 0), published_at: new Date(NOW + 5 * 3_600_000).toISOString() };
    expect(rankSignal(future, NOW, none)).toBeCloseTo(0.5);
    expect(ids(buildBrief([future], { now: NOW, watched: none, window: "today" }).top)).toEqual(["f"]);
  });
});
