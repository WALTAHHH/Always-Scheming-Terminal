import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchForModel, LIVE_MODEL, runModelComparison } from "./model-comparison";

const reply = (text: string) => ({
  candidates: [{ content: { parts: [{ text }] } }],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 5 },
});
const SCORED = JSON.stringify({
  signal_type: "acquisition", summary: "A buys B.", companies: ["A"],
  listed_impact: 2, scale: 2, certainty: 2, format: "news", reasoning: "Deal.",
});

/** Records every filter. It has no write methods, so a write would throw. */
function db(content: unknown[]) {
  const filters: unknown[][] = [];
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    for (const name of ["select", "lt", "order", "limit", "in", "eq", "not"]) {
      query[name] = (...args: unknown[]) => (filters.push([name, ...args]), query);
    }
    query.then = (done: (v: unknown) => unknown) => Promise.resolve({ data: table === "content" ? content : [], error: null }).then(done);
    return query;
  };
  return { filters, from };
}

const story = (id: string, tags: Record<string, string[]>) => ({ id, title: `Story ${id}`, body: "Text", tags });
const options = { thinking: "minimal" as const, before: "2026-12-25T00:00:00.000Z", apiKey: "key" };

describe("fetchForModel", () => {
  const live = { contents: [], generationConfig: { temperature: 0, maxOutputTokens: 400 } };
  const url = `https://g/v1beta/models/${LIVE_MODEL}:generateContent?key=k`;

  it("sends the live model's request unchanged", async () => {
    const f = vi.fn<typeof fetch>(async () => Response.json(reply("x")));
    await fetchForModel(LIVE_MODEL, "minimal", f).fetch(url, { method: "POST", body: JSON.stringify(live) });
    expect(f.mock.calls[0][0]).toBe(url);
    expect(JSON.parse(String(f.mock.calls[0][1]!.body))).toEqual(live);
  });

  it("swaps the model, gives room to think and counts thinking as output", async () => {
    const f = vi.fn<typeof fetch>(async () => Response.json(reply("x")));
    const swap = fetchForModel("gemini-3.5-flash-lite", "low", f);
    await swap.fetch(url, { method: "POST", body: JSON.stringify(live) });
    expect(f.mock.calls[0][0]).toBe("https://g/v1beta/models/gemini-3.5-flash-lite:generateContent?key=k");
    expect(JSON.parse(String(f.mock.calls[0][1]!.body)).generationConfig).toEqual({
      thinkingConfig: { thinkingLevel: "low" }, maxOutputTokens: 2000,
    });
    expect(swap.usage()).toMatchObject({ calls: 1, input_tokens: 100, output_tokens: 15, first_error: null });
  });

  it("keeps Google's reason when a call is refused", async () => {
    const f = async () => Response.json({ error: { message: "no such model" } }, { status: 404 });
    const swap = fetchForModel("gemini-helium", "minimal", f as typeof fetch);
    expect((await swap.fetch(url, { body: "{}" })).status).toBe(404);
    expect(swap.usage().first_error).toBe("404: no such model");
  });
});

describe("runModelComparison", () => {
  beforeEach(() => vi.stubEnv("GOOGLE_AI_API_KEY", "key"));
  afterEach(() => vi.unstubAllEnvs());

  it("scores only stories with a company and a category, from before the cutoff", async () => {
    const d = db([story("1", { company: ["A"], category: ["m-and-a"] }), story("2", { company: ["A"], category: [] }), story("3", {})]);
    const f = vi.fn(async () => Response.json(reply(SCORED)));
    const r = await runModelComparison(d, { ...options, task: "scores", model: "gemini-3.5-flash-lite", fetchImpl: f as unknown as typeof fetch });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ id: "1", error: null });
    expect(r.usage.calls).toBe(1);
    expect(d.filters).toContainEqual(["lt", "ingested_at", options.before]);
  });

  it("returns the model's tags for every story", async () => {
    const d = db([story("1", {}), story("2", {})]);
    const f = vi.fn(async () => Response.json(reply('{"companies":["Sega"],"themes":[],"platforms":[],"categories":["layoffs","made-up"]}')));
    const r = await runModelComparison(d, { ...options, task: "tags", model: "gemini-3.8-flash", fetchImpl: f as unknown as typeof fetch });
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ tags: { company: ["Sega"], category: ["layoffs"] }, error: null });
  });
});
