import { describe, expect, it } from "vitest";
import { periodInQuestion } from "./question-period";

// A Friday.
const NOW = new Date("2026-12-25T20:00:00Z");
const read = (question: string, now = NOW) => {
  const p = periodInQuestion(question, now);
  return p && [p.from.toISOString().slice(0, 10), p.to?.toISOString().slice(0, 10) ?? null, p.phrase];
};

describe("periodInQuestion", () => {
  it.each([
    ["Which studios announced layoffs this month?", "2026-12-01", null, "this month"],
    ["What did Roblox do this week?", "2026-12-21", null, "this week"],
    ["What happened last week?", "2026-12-14", null, "last week"],
    ["Biggest deals this year", "2026-01-01", null, "this year"],
    ["What happened yesterday?", "2026-12-24", null, "yesterday"],
    ["What happened today?", "2026-12-24", null, "today"],
    ["Any news about Roblox today?", "2026-12-24", null, "today"],
    ["Summarize today's gaming news", "2026-12-24", null, "today"],
    ["Deals in the last year", "2025-12-25", null, "the last year"],
    ["Deals in the last month", "2026-11-25", null, "the last month"],
    ["What has Roblox announced since last month?", "2026-11-01", null, "last month"],
    ["Is Nintendo's revenue up from last year?", "2025-01-01", null, "last year"],
    ["Did sales grow over last year?", "2025-01-01", null, "last year"],
    ["Deals in October and November", "2026-10-01", null, "in October and November"],
    ["Layoffs in October and November 2025", "2025-10-01", null, "in October and November 2025"],
    ["Layoffs in October-December 2025", "2025-10-01", null, "in October-December 2025"],
    ["Layoffs in December and January 2026", "2025-12-01", null, "in December and January 2026"],
    ["What closed in October and may close next?", "2026-10-01", "2026-11-01", "in October"],
    ["What did Sony say on December 3 about pricing?", "2026-12-03", "2026-12-04", "on December 3"],
    ["Layoffs in 2025 and 2024", "2024-01-01", null, "in 2025 and 2024"],
    ["Which studios acquired last year have since closed?", "2025-01-01", null, "last year"],
    ["What has changed since Microsoft bought Activision in 2023?", "2023-01-01", null, "in 2023"],
    ["Layoffs in October of 2025", "2025-10-01", "2025-11-01", "in October of 2025"],
    ["In October 12 studios closed", "2026-10-01", "2026-11-01", "In October"],
    ["Which studios closed last month due to costs?", "2026-11-01", "2026-12-01", "last month"],
    ["What happened with Roblox in the last 30 days?", "2026-11-25", null, "last 30 days"],
    ["Layoffs in the past few weeks", "2026-12-04", null, "past few weeks"],
    ["Layoffs over the last couple of months", "2026-10-25", null, "last couple of months"],
    ["Layoffs in the past year", "2025-12-25", null, "past year"],
    ["Which deals closed last month?", "2026-11-01", "2026-12-01", "last month"],
    ["Which deals closed last year?", "2025-01-01", "2026-01-01", "last year"],
    ["Acquisitions since October", "2026-10-01", null, "since October"],
    ["Acquisitions since Oct 12, 2025", "2025-10-12", null, "since Oct 12, 2025"],
    ["Acquisitions since 2026-12-05", "2026-12-05", null, "since 2026-12-05"],
    ["Acquisitions since 2025", "2025-01-01", null, "since 2025"],
    ["What was announced in September?", "2026-09-01", "2026-10-01", "in September"],
    ["What was announced in May 2025?", "2025-05-01", "2025-06-01", "in May 2025"],
    ["What was announced on December 3rd?", "2026-12-03", "2026-12-04", "on December 3rd"],
    ["Nintendo's operating margin in 2009", "2009-01-01", "2010-01-01", "in 2009"],
    ["Deals in 2026", "2026-01-01", null, "in 2026"],
    ["News in December", "2026-12-01", null, "in December"],
  ])("%s", (question, from, to, phrase) => {
    expect(read(question)).toEqual([from, to, phrase]);
  });

  it("takes the latest past month when no year is given", () => {
    const january = new Date("2026-01-10T00:00:00Z");
    expect(read("Deals in November", january)).toEqual(["2025-11-01", "2025-12-01", "in November"]);
    expect(read("Deals last month", january)).toEqual(["2025-12-01", "2026-01-01", "last month"]);
  });

  it("keeps to the last day of a shorter month", () => {
    expect(read("Deals in the past month", new Date("2026-03-31T09:00:00Z"))?.[0]).toBe("2026-02-28");
  });

  it("stays quick on very long input", () => {
    const spaces = " ".repeat(100_000);
    const started = performance.now();
    for (const q of [spaces, `to${spaces}this month`, `in May${spaces}`, "this month ".repeat(10_000)]) periodInQuestion(q, NOW);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("covers both periods when two are named, or one is compared with now", () => {
    expect(read("Layoffs this month versus last month")).toEqual(["2026-11-01", null, "this month and last month"]);
    expect(read("How do console sales compare to last year?")).toEqual(["2025-01-01", null, "last year"]);
  });

  it.each([
    "What is the FTC alleging against Roblox?",
    "What has Tencent bought recently?",
    "How did Take-Two do last quarter?",
    "Which games are releasing this month?",
    "Which games launch this month?",
    "What games come out this month?",
    "Which games release in December?",
    "Is anything big left later this year?",
    "How big is the mobile games market today?",
    "As of today, who owns Bungie?",
    "What did USA Today report about Roblox?",
    "What was reported by USA Today about Roblox?",
    "How many games are published on Steam today?",
    "What is expected in 2026?",
    "What had Unity said before last month?",
    "Deals in March 2027",
    "Deals in January and February 2027",
    "Layoffs in October, November and December",
    "Deals in October, November, and December 2025",
    "Deals since February 30",
    "Deals since 2026-02-30",
    "Is 7 Days to Die still selling?",
    "Spending in marketing",
    "The May Fourth sale",
  ])("reads no period in: %s", (question) => {
    expect(read(question)).toBeNull();
  });
});
