import { describe, expect, it } from "vitest";
import { shapeSignals, SIGNAL_SELECT, type RawSignalRow } from "./signals-api";

const now = Date.now();
const iso = (hoursAgo: number) => new Date(now - hoursAgo * 3600e3).toISOString();

function row(id: string, contentId: string, title: string, score: number, hoursAgo: number, extra: Partial<RawSignalRow> = {}): RawSignalRow {
  return {
    id,
    signal_type: "acquisition",
    summary: `summary ${id}`,
    investment_relevance_score: score,
    created_at: iso(hoursAgo),
    content: {
      id: contentId,
      title,
      url: `https://e/${id}`,
      published_at: iso(hoursAgo),
      content_tags: [
        { value: "Activision Blizzard", dimension: "company", entity_id: "e1" },
        { value: "Some Studio", dimension: "company", entity_id: null },
      ],
    },
    ...extra,
  };
}

describe("SIGNAL_SELECT", () => {
  it("reads reasoning and the rubric ratings from the stored extractor output", () => {
    expect(SIGNAL_SELECT).toContain("reasoning:raw_llm_output->>reasoning");
    expect(SIGNAL_SELECT).toContain("factors:raw_llm_output->factors");
  });
});

describe("shapeSignals", () => {
  it("returns reasoning, rating factors and resolved companies", () => {
    const [s] = shapeSignals([
      row("s1", "c1", "Krafton buys studio", 0.73, 1, {
        reasoning: "Mid-size deal for a listed publisher.",
        factors: { listed_impact: 2, scale: 2, certainty: 2, format: "news" },
      }),
    ]);
    expect(s.reasoning).toBe("Mid-size deal for a listed publisher.");
    expect(s.relevance_factors).toEqual({ listed_impact: 2, scale: 2, certainty: 2, format: "news" });
    expect(s.companies).toEqual(["Activision Blizzard"]);
    expect(s.report_count).toBe(1);
    expect(s).not.toHaveProperty("content_id");
  });

  it("gives null reasoning and factors for signals scored before rubric v2", () => {
    const [s] = shapeSignals([row("s1", "c1", "Old story", 0.8, 1, { reasoning: null, factors: null })]);
    expect(s.reasoning).toBeNull();
    expect(s.relevance_factors).toBeNull();
  });

  it("merges same-story signals, keeps the highest score, and counts reports", () => {
    const out = shapeSignals([
      row("a", "c1", "Activision acquires Methodical Games to lead development on next Halo title", 0.55, 1),
      row("b", "c2", "Activision acquires Methodical Games to develop next Halo title", 0.6, 5),
      row("c", "c3", "Playrix cuts staff from 4,500 to under 900", 0.45, 2),
    ]);
    // Newest event first: the Playrix story (2h ago), then the merged Activision story (kept: b, 5h ago).
    expect(out.map((s) => [s.id, s.report_count])).toEqual([["c", 1], ["b", 2]]);
  });

  it("keeps one signal per article, the highest-scoring one", () => {
    const out = shapeSignals([row("low", "c1", "Krafton buys studio", 0.5, 1), row("high", "c1", "Krafton buys studio", 0.7, 1)]);
    expect(out.map((s) => [s.id, s.report_count, s.investment_relevance_score])).toEqual([["high", 1, 0.7]]);
  });

  it("drops malformed rating factors rather than calling them news", () => {
    const [s] = shapeSignals([row("s1", "c1", "Story", 0.5, 1, { factors: { listed_impact: 1, scale: 1, certainty: 1 } })]);
    expect(s.relevance_factors).toBeNull();
  });

  it("filters by company and date range", () => {
    const rows = [row("a", "c1", "One story", 0.5, 1), row("b", "c2", "Another different headline", 0.5, 100)];
    expect(shapeSignals(rows, { company: "activision" })).toHaveLength(2);
    expect(shapeSignals(rows, { company: "krafton" })).toHaveLength(0);
    expect(shapeSignals(rows, { since: iso(10) }).map((s) => s.id)).toEqual(["a"]);
    expect(shapeSignals(rows, { until: iso(10) }).map((s) => s.id)).toEqual(["b"]);
  });
});
