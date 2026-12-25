import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BRIEF_QUESTIONS, callsToModel, LIVE_MODELS, runModelComparison } from "./model-comparison";

vi.mock("./embeddings", () => ({ generateEmbedding: async () => Array(1536).fill(0) }));

const reply = (text: string, extra = {}) => ({
  candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP", ...extra }],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 5 },
});
const SCORED = JSON.stringify({
  signal_type: "acquisition", summary: "A buys B.", companies: ["A"],
  listed_impact: 2, scale: 2, certainty: 2, format: "news", reasoning: "Deal.",
});
const answering = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => Response.json(body, { status }));
const sent = (f: ReturnType<typeof answering>, i = 0) => JSON.parse(String(f.mock.calls[i][1]!.body));

/** Records every filter. It has no write methods, so a write would throw. */
function db(tables: { content?: unknown[]; content_tags?: unknown[]; match?: unknown[]; matchError?: boolean; tagsError?: boolean }) {
  const filters: unknown[][] = [];
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    for (const name of ["select", "lt", "order", "limit", "in", "eq", "not"]) {
      query[name] = (...args: unknown[]) => (filters.push([name, ...args]), query);
    }
    const error = table === "content_tags" && tables.tagsError ? { message: "down" } : null;
    const data = error ? null : tables[table as "content" | "content_tags"] ?? [];
    query.then = (done: (v: unknown) => unknown) => Promise.resolve({ data, error }).then(done);
    return query;
  };
  return { filters, from, rpc: async () => (tables.matchError ? { data: null, error: { message: "timeout" } } : { data: tables.match ?? [], error: null }) };
}

const story = (id: string, tags: Record<string, string[]>) => ({ id, title: `Story ${id}`, body: "Text", tags });
const deal = (id: string) => story(id, { company: ["A"], category: ["m-and-a"] });
const options = { thinking: "minimal" as const, before: "2026-12-24T00:00:00.000Z", apiKey: "key" };
const NEW = "gemini-3.5-flash-lite" as const;

describe("callsToModel", () => {
  const LIVE = LIVE_MODELS.tags;
  const live = { contents: [], generationConfig: { temperature: 0, maxOutputTokens: 400 } };
  const url = `https://g/v1beta/models/${LIVE}:generateContent?key=k`;
  const send = (calls: ReturnType<typeof callsToModel>, init: RequestInit = {}) =>
    calls.forRow().fetch(url, { method: "POST", body: JSON.stringify(live), ...init });

  it("sends the live model's request unchanged", async () => {
    const f = answering(reply("x"));
    await send(callsToModel(LIVE, "gemini-2.5-flash-lite", "minimal", "key", f));
    expect(f.mock.calls[0][0]).toBe(url);
    expect(sent(f)).toEqual(live);
  });

  it("swaps the model, gives room to think and counts thinking as output", async () => {
    const f = answering(reply("x"));
    const calls = callsToModel(LIVE, NEW, "low", "key", f);
    await send(calls);
    expect(f.mock.calls[0][0]).toBe(`https://g/v1beta/models/${NEW}:generateContent?key=k`);
    expect(sent(f).generationConfig).toEqual({ thinkingConfig: { thinkingLevel: "low" }, maxOutputTokens: 2000 });
    expect(calls.usage()).toMatchObject({ calls: 1, unfinished: 0, input_tokens: 100, output_tokens: 15, first_error: null });
  });

  it("keeps Google's reason when a call is refused, without the key", async () => {
    const calls = callsToModel(LIVE, "gemini-helium", "minimal", "secret-key", answering({ error: { message: "bad secret-key" } }, 403));
    expect((await send(calls)).status).toBe(403);
    expect(calls.usage().first_error).toBe("403: bad [key]");
  });

  it("counts cut-off, empty and unmeasured answers", async () => {
    const calls = callsToModel(LIVE, NEW, "minimal", "key", answering({ candidates: [{ finishReason: "MAX_TOKENS" }] }));
    await send(calls);
    expect(calls.usage()).toMatchObject({ cut_off: 1, empty: 1, without_usage: 1 });
  });

  it("counts the time of a call its caller gave up on, and stops it", async () => {
    const stuck: typeof fetch = (_url, init) =>
      new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(new DOMException("stop", "AbortError"))));
    const calls = callsToModel(LIVE, NEW, "minimal", "key", stuck);
    const caller = new AbortController();
    setTimeout(() => caller.abort(), 40);
    await expect(send(calls, { signal: caller.signal })).rejects.toThrow("stop");
    expect(calls.usage()).toMatchObject({ calls: 1, unfinished: 1 });
    const waited = calls.usage().max_ms;
    expect(waited).toBeGreaterThanOrEqual(30);
    await new Promise((done) => setTimeout(done, 40));
    expect(calls.usage().max_ms).toBe(waited);
  });
});

describe("runModelComparison", () => {
  beforeEach(() => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "key");
    vi.stubGlobal("fetch", () => { throw new Error("went around the chosen model"); });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("scores stories with a company and a category, from before the cutoff, with company details", async () => {
    const entity = { canonical_name: "Acme Listed", is_public: true, market_cap_b: 12, segment: "publisher" };
    const d = db({ content: [deal("1"), story("2", { company: ["A"], category: [] }), story("3", {})], content_tags: [{ content_id: "1", value: "A", entity }] });
    const f = answering(reply(SCORED));
    const r = await runModelComparison(d, { ...options, task: "scores", model: NEW, fetchImpl: f });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ id: "1", error: null, call: { finished: true, finish_reason: "STOP" } });
    expect(r).toMatchObject({ model: NEW, thinking: "minimal", before: options.before, warning: null });
    expect(JSON.stringify(sent(f))).toContain("Acme Listed");
    expect(d.filters).toContainEqual(["lt", "ingested_at", options.before]);
  });

  it("scores at most 60 stories", async () => {
    const f = answering(reply(SCORED));
    const content = Array.from({ length: 80 }, (_, i) => deal(String(i)));
    const r = await runModelComparison(db({ content }), { ...options, task: "scores", model: NEW, fetchImpl: f });
    expect([r.rows.length, f.mock.calls.length]).toEqual([60, 60]);
  });

  it("says so when company details could not be loaded", async () => {
    const r = await runModelComparison(db({ content: [deal("1")], tagsError: true }), { ...options, task: "scores", model: NEW, fetchImpl: answering(reply(SCORED)) });
    expect(r.warning).toMatch(/Company details/);
  });

  it("returns the model's tags for every story, custom tags included", async () => {
    const f = answering(reply('{"companies":["Sega"],"themes":["my-theme"],"platforms":[],"categories":["layoffs","made-up"]}'));
    const custom = { themes: { "my-theme": "Mine" }, categories: {} };
    const r = await runModelComparison(db({ content: [story("1", {}), story("2", {})] }), { ...options, task: "tags", model: "gemini-3.8-flash", custom, fetchImpl: f });
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ tags: { company: ["Sega"], theme: ["my-theme"], category: ["layoffs"] }, error: null });
  });

  it("marks a row whose tags are empty because the answer was", async () => {
    const f = answering({ candidates: [{ finishReason: "MAX_TOKENS" }] });
    const r = await runModelComparison(db({ content: [story("1", {})] }), { ...options, task: "tags", model: NEW, fetchImpl: f });
    expect(r.rows[0]).toMatchObject({ error: null, call: { empty: true, finish_reason: "MAX_TOKENS" } });
  });

  it("writes briefs with the chosen model from stories before the cutoff", async () => {
    const f = answering(reply("ANSWERED\nYes [1]."));
    const match = [
      { id: "old", title: "Old", url: "u1", body: "b", published_at: "2026-12-20T00:00:00Z", similarity: 0.9 },
      { id: "late", title: "Late", url: "u2", body: "b", published_at: "2026-12-24T09:00:00Z", similarity: 0.9 },
    ];
    const r = await runModelComparison(db({ match }), { ...options, task: "briefs", model: NEW, fetchImpl: f });
    expect(r.rows).toHaveLength(BRIEF_QUESTIONS.length);
    expect(r.live_model).toBe("gemini-helium");
    expect(r.rows[0]).toMatchObject({ status: "answered", text: "Yes [1].", sources: [{ id: "old" }] });
    expect(String(f.mock.calls[0][0])).toContain(`models/${NEW}:`);
  });

  it("marks a brief whose search failed, and keeps the run", async () => {
    const f = answering(reply("ANSWERED\nYes."));
    const r = await runModelComparison(db({ matchError: true }), { ...options, task: "briefs", model: NEW, fetchImpl: f });
    expect(r.rows).toHaveLength(BRIEF_QUESTIONS.length);
    expect(r.rows[0]).toMatchObject({ status: null, error: expect.stringMatching(/search failed/) });
    expect(f).not.toHaveBeenCalled();
  });

  it("reads \"this month\" as of the cutoff", async () => {
    const f = answering(reply("ANSWERED\nYes [1]."));
    const match = [{ id: "old", title: "Old", url: "u1", body: "b", published_at: "2026-11-05T00:00:00Z", similarity: 0.9 }];
    const searched: unknown[] = [];
    const client = db({ match });
    const { rpc } = client;
    client.rpc = (async (_: string, args: { date_from: unknown }) => (searched.push(args.date_from), rpc())) as typeof rpc;
    await runModelComparison(client, { ...options, before: "2026-11-10T00:00:00Z", task: "briefs", model: NEW, fetchImpl: f });
    expect(searched).toContain("2026-11-01T00:00:00.000Z");
    expect(searched).not.toContain("2026-12-01T00:00:00.000Z");
  });

  it("gives the old model its own settings where a newer one is live", async () => {
    const f = answering(reply(SCORED));
    const r = await runModelComparison(db({ content: [deal("1")] }), { ...options, task: "scores", model: "gemini-2.5-flash-lite", fetchImpl: f });
    expect(r.thinking).toBeNull();
    expect(sent(f).generationConfig).toEqual({ temperature: 0, maxOutputTokens: 400 });
  });

  it("sends the live scoring request as it is", async () => {
    const f = answering(reply(SCORED));
    const r = await runModelComparison(db({ content: [deal("1")] }), { ...options, task: "scores", model: "gemini-helium", fetchImpl: f });
    expect(r).toMatchObject({ live_model: "gemini-helium", thinking: null });
    expect(sent(f).generationConfig).toEqual({ thinkingConfig: { thinkingLevel: "minimal" }, maxOutputTokens: 2000 });
  });
});
