import { describe, expect, it } from "vitest";
import { loadStorySizes, shapeSignals, SIGNAL_SELECT, type RawSignalRow } from "./signals-api";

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

  const linked = (id: string, contentId: string, title: string, score: number, hoursAgo: number, origin: string | null) => {
    const r = row(id, contentId, title, score, hoursAgo);
    r.content!.origin_cluster_id = origin;
    return r;
  };

  it("merges signals linked to the same first report, whatever their titles say", () => {
    const out = shapeSignals([
      linked("a", "c1", "Build a Rocket Boy seemingly closing", 0.6, 5, null),
      linked("b", "c2", "GTA veteran's studio is reportedly shutting down", 0.7, 3, "c1"),
      linked("c", "c3", "MindsEye team made redundant", 0.5, 1, "c1"),
      linked("d", "c4", "Playrix cuts staff", 0.45, 2, null),
    ]);
    expect(out.map((s) => [s.id, s.report_count])).toEqual([["d", 1], ["b", 3]]);
    expect(out[0]).not.toHaveProperty("story_id");
  });

  it("joins title clusters through a shared first report", () => {
    const out = shapeSignals([
      linked("a", "c1", "Krafton buys Tango studio", 0.5, 1, "z"),
      linked("b", "c2", "Publisher snaps up developer", 0.5, 2, "z"),
      linked("c", "c3", "Publisher snaps up developer team", 0.6, 3, "y"),
    ]);
    expect(out.map((s) => [s.id, s.report_count])).toEqual([["c", 3]]);
  });

  it("counts every stored report on the story, not only the ones with signals", () => {
    const rows = [linked("a", "c1", "Playrix cutting staff", 0.6, 1, "root"), linked("b", "c2", "Kakao buys a stake", 0.6, 2, null)];
    const out = shapeSignals(rows, { storySizes: new Map([["root", 4], ["c2", 1]]) });
    expect(out.map((s) => [s.id, s.report_count])).toEqual([["a", 4], ["b", 1]]);
  });

  it("keeps one signal per article, the highest-scoring one", () => {
    const out = shapeSignals([row("low", "c1", "Krafton buys studio", 0.5, 1), row("high", "c1", "Krafton buys studio", 0.7, 1)]);
    expect(out.map((s) => [s.id, s.report_count, s.investment_relevance_score])).toEqual([["high", 1, 0.7]]);
  });

  it("drops malformed rating factors rather than calling them news", () => {
    const [s] = shapeSignals([row("s1", "c1", "Story", 0.5, 1, { factors: { listed_impact: 1, scale: 1, certainty: 1 } })]);
    expect(s.relevance_factors).toBeNull();
  });

  it("filters by date range", () => {
    const rows = [row("a", "c1", "One story", 0.5, 1), row("b", "c2", "Another different headline", 0.5, 100)];
    expect(shapeSignals(rows, { since: iso(10) }).map((s) => s.id)).toEqual(["a"]);
    expect(shapeSignals(rows, { until: iso(10) }).map((s) => s.id)).toEqual(["b"]);
  });
});

describe("merged signals", () => {
  it("come only when asked for, so API answers never carry them", () => {
    const same = () => ["c1", "c2"].map((id, i) => { const r = row(`s${i}`, id, "t", 0.5 + i / 10, 1); r.content!.origin_cluster_id = "root"; return r; });
    expect(shapeSignals(same())[0]).not.toHaveProperty("merged");
    expect(shapeSignals(same(), { withMerged: true })[0].merged?.map((m) => m.score).sort()).toEqual([0.5, 0.6]);
  });
});

describe("loadStorySizes", () => {
  const db = (reply: (ids: string[]) => unknown) => {
    const reads: string[][] = [];
    return {
      reads,
      from: () => ({ select: () => ({ in: (_c: string, ids: string[]) => (reads.push(ids), Promise.resolve(reply(ids))) }) }),
    };
  };

  it("counts the first report plus the items linked to it", async () => {
    const echo = row("a", "c1", "Echo", 0.5, 1);
    echo.content!.origin_cluster_id = "root";
    const fake = db(() => ({ data: [{ origin_cluster_id: "root" }, { origin_cluster_id: "root" }], error: null }));
    const sizes = await loadStorySizes(fake, [echo, row("b", "c2", "Alone", 0.5, 2)]);
    expect(fake.reads).toEqual([["root", "c2"]]);
    expect([...sizes]).toEqual([["root", 3], ["c2", 1]]);
  });

  it("reads at most 100 stories per request", async () => {
    const fake = db(() => ({ data: [], error: null }));
    await loadStorySizes(fake, Array.from({ length: 150 }, (_, i) => row(`s${i}`, `c${i}`, "t", 0.5, 1)));
    expect(fake.reads.map((r) => r.length)).toEqual([100, 50]);
  });

  it("gives no sizes when the read fails, so counts fall back to signals", async () => {
    const sizes = await loadStorySizes(db(() => ({ data: null, error: { message: "down" } })), [row("a", "c1", "t", 0.5, 1)]);
    expect(sizes.size).toBe(0);
  });
});
