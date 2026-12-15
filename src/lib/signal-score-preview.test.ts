import { describe, expect, it, vi } from "vitest";
import { runScorePreview } from "./signal-score-preview";

function stubDb(signals: unknown[], tags: unknown[], tagError: unknown = null) {
  const calls: string[] = [];
  return {
    calls,
    from(table: string) {
      calls.push(table);
      const result = table === "signals" ? { data: signals, error: null } : { data: tagError ? null : tags, error: tagError };
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "order", "limit", "in", "eq", "not"]) chain[m] = () => chain;
      (chain as { then: unknown }).then = (resolve: (v: unknown) => unknown) => resolve(result);
      return chain;
    },
  };
}

const signals = [
  { id: "s1", content_id: "c1", signal_type: "acquisition", investment_relevance_score: 0.83, content: { title: "Krafton buys studio", body: "b", url: "https://e/1", tags: { company: ["PUBG maker", "Tiny Studio"], category: ["m-and-a"] } } },
  { id: "s2", content_id: "c2", signal_type: "layoffs", investment_relevance_score: 0.64, content: { title: "Studio cuts staff", body: null, url: null, tags: {} } },
];

function geminiReply(score: number) {
  return new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ signal_type: "acquisition", summary: "s", companies: [], investment_relevance_score: score, reasoning: "why" }) }] } }] }),
    { status: 200 }
  );
}

describe("runScorePreview", () => {
  it("returns old and new scores side by side and passes company context", async () => {
    const db = stubDb(signals, [
      { content_id: "c1", value: "PUBG maker", entity: { canonical_name: "Krafton", is_public: true, market_cap_b: 11, segment: "Asia" } },
    ]);
    const prompts: string[] = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      prompts.push(JSON.parse(String(init.body)).contents[0].parts[0].text);
      return geminiReply(prompts.length === 1 ? 0.71 : 0.35);
    }) as unknown as typeof fetch;

    const { rows, warning } = await runScorePreview(db, "key", { fetchImpl });
    expect(warning).toBeNull();
    expect(rows.map((r) => [r.signal_id, r.old_score])).toEqual([["s1", 0.83], ["s2", 0.64]]);
    expect(rows.every((r) => typeof r.new_score === "number" && r.new_reasoning === "why")).toBe(true);
    // Alias tag resolved to its entity; unresolved names kept without context; no duplicate alias name.
    expect(prompts[0]).toContain("Krafton (listed, market cap about $11B, Asia); Tiny Studio");
    expect(prompts[0]).not.toContain("PUBG maker");
    expect(db.calls).toEqual(["signals", "content_tags"]);
  });

  it("records a failed call per row instead of failing the whole preview", async () => {
    const db = stubDb(signals, []);
    const fetchImpl = vi.fn(async () => new Response("rate limited", { status: 429 })) as unknown as typeof fetch;
    const { rows } = await runScorePreview(db, "key", { fetchImpl });
    expect(rows.map((r) => r.error)).toEqual(["Gemini 429", "Gemini 429"]);
    expect(rows.every((r) => r.new_score === null)).toBe(true);
  });

  it("never writes: only selects are used", async () => {
    const db = stubDb(signals, []);
    const fetchImpl = vi.fn(async () => geminiReply(0.5)) as unknown as typeof fetch;
    await runScorePreview(db, "key", { fetchImpl });
    expect(db.calls.every((t) => t === "signals" || t === "content_tags")).toBe(true);
  });

  it("warns instead of silently dropping company context when the tag lookup fails", async () => {
    const db = stubDb(signals, [], { message: "boom" });
    const fetchImpl = vi.fn(async () => geminiReply(0.5)) as unknown as typeof fetch;
    const { rows, warning } = await runScorePreview(db, "key", { fetchImpl });
    expect(warning).toMatch(/without them/);
    expect(rows).toHaveLength(2);
  });

  it("sends the API key in a header, not the URL", async () => {
    const db = stubDb(signals, []);
    const fetchImpl = vi.fn(async () => geminiReply(0.5)) as unknown as typeof fetch;
    await runScorePreview(db, "secret-key", { fetchImpl });
    const [url, init] = (fetchImpl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).not.toContain("secret-key");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("secret-key");
  });
});
