import { describe, expect, it } from "vitest";
import { buildSignalPrompt, computeRelevance, looksLikeRoundup, parseScoredSignal, RELEVANCE_RUBRIC, ROUNDUP_CAP } from "./signal-prompt";

describe("buildSignalPrompt", () => {
  const prompt = buildSignalPrompt({
    title: "Krafton buys studio for $210M",
    body: "x".repeat(5000),
    companies: [
      { name: "Krafton", isPublic: true, marketCapB: 11, segment: "Major Asian Publishers" },
      { name: "Tiny Studio", isPublic: false, marketCapB: null, segment: null },
    ],
    categories: ["m-and-a"],
  });

  it("includes the rubric with its factors and asks for ratings, not a score", () => {
    expect(prompt).toContain(RELEVANCE_RUBRIC);
    for (const f of ["listed_impact (0-3)", "scale (0-3)", "certainty (0-2)", "roundup (true/false)"]) expect(prompt).toContain(f);
    expect(prompt).not.toContain("investment_relevance_score");
  });

  it("gives company context: listed or private, market cap, segment", () => {
    expect(prompt).toContain("Krafton (listed, market cap about $11B, Major Asian Publishers)");
    expect(prompt).toContain("Tiny Studio (private)");
  });

  it("caps the article text at 2,000 characters", () => {
    expect(prompt).toContain("x".repeat(2000));
    expect(prompt).not.toContain("x".repeat(2001));
  });

  it("says so when no tracked company matched", () => {
    const p = buildSignalPrompt({ title: "t", body: null, companies: [], categories: [] });
    expect(p).toContain("none matched in our database");
    expect(p).toContain("(no body)");
  });
});

describe("computeRelevance", () => {
  it("runs from 0.05 to 1.00 and is capped for roundups", () => {
    expect(computeRelevance({ listed_impact: 0, scale: 0, certainty: 0, roundup: false })).toBe(0.05);
    expect(computeRelevance({ listed_impact: 3, scale: 3, certainty: 2, roundup: false })).toBe(1);
    expect(computeRelevance({ listed_impact: 3, scale: 3, certainty: 2, roundup: true })).toBe(ROUNDUP_CAP);
  });

  it("gives many distinct values, so scores don't bunch", () => {
    const values = new Set<number>();
    for (let li = 0; li <= 3; li++) for (let sc = 0; sc <= 3; sc++) for (let ce = 0; ce <= 2; ce++)
      values.add(computeRelevance({ listed_impact: li, scale: sc, certainty: ce, roundup: false }));
    expect(values.size).toBeGreaterThanOrEqual(40);
  });

  it("ranks a listed-company share-price story above a private-studio one", () => {
    const listed = computeRelevance({ listed_impact: 3, scale: 2, certainty: 2, roundup: false });
    const privateCut = computeRelevance({ listed_impact: 0, scale: 2, certainty: 1, roundup: false });
    expect(listed).toBeGreaterThan(0.85);
    expect(privateCut).toBeLessThan(0.4);
  });
});

describe("looksLikeRoundup", () => {
  it("spots roundup titles but not ordinary news", () => {
    expect(looksLikeRoundup("Hot Five: Xbox layoffs, AppLovin's growing ad spend")).toBe(true);
    expect(looksLikeRoundup("This week in games: ...")).toBe(true);
    expect(looksLikeRoundup("Weekly recap: layoffs and deals")).toBe(true);
    expect(looksLikeRoundup("Activision acquires Methodical Games")).toBe(false);
    expect(looksLikeRoundup("Nintendo investor briefing raises guidance")).toBe(false);
    expect(looksLikeRoundup("The Week in Games: layoffs and deals")).toBe(true);
    expect(looksLikeRoundup("Weekly digest: Xbox, Krafton")).toBe(true);
    expect(looksLikeRoundup("5 biggest stories this week")).toBe(true);
    // Ordinary news that happens to contain roundup-ish words
    expect(looksLikeRoundup("Nintendo will report earnings this week in Kyoto")).toBe(false);
    expect(looksLikeRoundup("Sony to hold State of Play this week in place of showcase")).toBe(false);
    expect(looksLikeRoundup("Ubisoft shuts down newsletter team")).toBe(false);
    expect(looksLikeRoundup("3 things investors should know about EA's buyout")).toBe(false);
  });
});

describe("parseScoredSignal", () => {
  const ok = { signal_type: "acquisition", summary: "Krafton buys studio", companies: ["Krafton"], listed_impact: 2, scale: 1, certainty: 2, roundup: false, reasoning: "Mid-size deal." };

  it("reads a plain or fenced JSON reply and computes the score from the factors", () => {
    const r = parseScoredSignal(JSON.stringify(ok));
    expect(r?.factors).toEqual({ listed_impact: 2, scale: 1, certainty: 2, roundup: false });
    expect(r?.investment_relevance_score).toBe(computeRelevance(r!.factors));
    expect(parseScoredSignal("```json\n" + JSON.stringify(ok) + "\n```")?.signal_type).toBe("acquisition");
  });

  it("accepts numeric strings and a string roundup flag", () => {
    expect(parseScoredSignal(JSON.stringify({ ...ok, listed_impact: "2", roundup: "true" }))?.factors).toEqual({ listed_impact: 2, scale: 1, certainty: 2, roundup: true });
  });

  it("clamps and rounds ratings into range", () => {
    expect(parseScoredSignal(JSON.stringify({ ...ok, listed_impact: 7, certainty: 1.6 }))?.factors).toEqual({ listed_impact: 3, scale: 1, certainty: 2, roundup: false });
  });

  it("rejects unknown types, missing summary, missing ratings and bad JSON", () => {
    expect(parseScoredSignal(JSON.stringify({ ...ok, signal_type: "rumour" }))).toBeNull();
    expect(parseScoredSignal(JSON.stringify({ ...ok, summary: "" }))).toBeNull();
    expect(parseScoredSignal(JSON.stringify({ ...ok, scale: "big" }))).toBeNull();
    expect(parseScoredSignal("not json")).toBeNull();
    expect(parseScoredSignal(null)).toBeNull();
  });
});
