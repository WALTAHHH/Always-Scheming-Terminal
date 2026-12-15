import { describe, expect, it } from "vitest";
import { buildSignalPrompt, parseScoredSignal, RELEVANCE_RUBRIC } from "./signal-prompt";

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

  it("includes the rubric with its score bands", () => {
    expect(prompt).toContain(RELEVANCE_RUBRIC);
    expect(prompt).toContain("0.90 to 1.00");
    expect(prompt).toContain("0.00 to 0.09");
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

describe("parseScoredSignal", () => {
  const ok = { signal_type: "acquisition", summary: "Krafton buys studio", companies: ["Krafton"], investment_relevance_score: 0.82, reasoning: "Mid-size deal." };

  it("reads a plain or fenced JSON reply", () => {
    expect(parseScoredSignal(JSON.stringify(ok))?.investment_relevance_score).toBe(0.82);
    expect(parseScoredSignal("```json\n" + JSON.stringify(ok) + "\n```")?.signal_type).toBe("acquisition");
  });

  it("clamps the score into 0..1", () => {
    expect(parseScoredSignal(JSON.stringify({ ...ok, investment_relevance_score: 1.4 }))?.investment_relevance_score).toBe(1);
  });

  it("rejects unknown types, missing summary, non-numeric score and bad JSON", () => {
    expect(parseScoredSignal(JSON.stringify({ ...ok, signal_type: "rumour" }))).toBeNull();
    expect(parseScoredSignal(JSON.stringify({ ...ok, summary: "" }))).toBeNull();
    expect(parseScoredSignal(JSON.stringify({ ...ok, investment_relevance_score: "high" }))).toBeNull();
    expect(parseScoredSignal("not json")).toBeNull();
    expect(parseScoredSignal(null)).toBeNull();
  });
});
