import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_SOURCES_BRIEF, synthesizeBrief } from "./brief";

const articles = [{ title: "Roblox raises guidance", body: "..." }];
const ok = (text: string) =>
  vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 }));

afterEach(() => {
  delete process.env.GOOGLE_AI_API_KEY;
});

describe("synthesizeBrief", () => {
  it("answers plainly without a model call when nothing was retrieved", async () => {
    const f = ok("x");
    expect(await synthesizeBrief("q", [], f)).toEqual({ ok: true, text: NO_SOURCES_BRIEF });
    expect(f).not.toHaveBeenCalled();
  });

  it("is a 503 failure, not answer text, when the model key is missing", async () => {
    const r = await synthesizeBrief("q", articles, ok("x"));
    expect(r).toMatchObject({ ok: false, status: 503 });
  });

  it("is a 502 failure when the model answers with an error status", async () => {
    process.env.GOOGLE_AI_API_KEY = "k";
    const r = await synthesizeBrief("q", articles, vi.fn(async () => new Response("busy", { status: 503 })));
    expect(r).toEqual({ ok: false, status: 502, error: expect.stringContaining("HTTP 503") });
  });

  it("is a 502 failure when the model returns no text or cannot be reached", async () => {
    process.env.GOOGLE_AI_API_KEY = "k";
    expect(await synthesizeBrief("q", articles, ok(""))).toMatchObject({ ok: false, status: 502 });
    const down = vi.fn(async () => {
      throw new Error("ECONNRESET");
    });
    expect(await synthesizeBrief("q", articles, down as unknown as typeof fetch)).toMatchObject({ ok: false, status: 502 });
  });

  it("returns the model's text on success", async () => {
    process.env.GOOGLE_AI_API_KEY = "k";
    expect(await synthesizeBrief("q", articles, ok("Roblox raised guidance [1]."))).toEqual({
      ok: true,
      text: "Roblox raised guidance [1].",
    });
  });
});

import { briefPrompt, briefSources, dedupeArticles, MIN_BRIEF_SIMILARITY, retrieveBriefArticles } from "./brief";

describe("briefPrompt", () => {
  it("tells the model today's date and each article's publish date", () => {
    const p = briefPrompt(
      "What happened this month?",
      [
        { title: "GTA VI trailer", body: "x", published_at: "2026-12-06T10:00:00Z" },
        { title: "Old news", body: null, published_at: null },
      ],
      new Date("2026-12-19T03:00:00Z")
    );
    expect(p).toContain("Today is 2026-12-19.");
    expect(p).toContain("[1] (published 2026-12-06) GTA VI trailer");
    expect(p).toContain("[2] (published date unknown) Old news");
    expect(p).toMatch(/use only articles published in that period/);
  });
});

describe("dedupeArticles", () => {
  it("keeps the first of each story by id, url or normalised title", () => {
    const rows = [
      { id: "a", url: "https://x.com/1", title: "GTA VI: new trailer!" },
      { id: "a", url: "https://x.com/1", title: "GTA VI: new trailer!" }, // same item, second signal
      { id: "b", url: "https://y.com/9", title: "GTA VI new trailer" }, // syndicated copy
      { id: "c", url: "https://x.com/1?ref=feed", title: "Roblox creator program" },
      { id: "d", url: "https://z.com/2", title: "Roblox creator program" },
    ];
    expect(dedupeArticles(rows).map((r) => r.id)).toEqual(["a", "c"]);
  });
});

describe("source similarity", () => {
  const unit = (...head: number[]) => [...head, ...Array(1536 - head.length).fill(0)];
  const found = [
    { id: "near", title: "Roblox raises guidance", url: null, body: null, published_at: null },
    { id: "far", title: "Chess club opens", url: null, body: null, published_at: null },
    { id: "bare", title: "No embedding", url: null, body: null, published_at: null },
  ];
  const client = (embeddings: { data: unknown; error: { message: string } | null }, rows: unknown[] = found) => ({
    rpc: async () => ({ data: rows, error: null }),
    from: () => ({ select: () => ({ in: async () => embeddings }) }),
  });

  afterEach(() => vi.unstubAllGlobals());

  const retrieve = async (...db: Parameters<typeof client>) => {
    process.env.GOOGLE_AI_API_KEY = "k";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ embedding: { values: unit(2) } }))));
    return briefSources(await retrieveBriefArticles(client(...db), { query: "Roblox", k: 5 }));
  };

  it("says how close each source is, and drops those too far or without an embedding", async () => {
    const sources = await retrieve({
      data: [
        { id: "far", embedding: JSON.stringify(unit(0.5, 0.866)) },
        { id: "near", embedding: JSON.stringify(unit(3, 4)) },
      ],
      error: null,
    });
    expect(sources.map((s) => [s.id, s.similarity])).toEqual([["near", 0.6]]);
  });

  it("uses the search's own numbers when it gives them", async () => {
    const rows = [
      { ...found[0], similarity: MIN_BRIEF_SIMILARITY },
      { ...found[1], similarity: MIN_BRIEF_SIMILARITY - 0.001 },
    ];
    const sources = await retrieve({ data: null, error: { message: "not read" } }, rows);
    expect(sources.map((s) => s.id)).toEqual(["near"]);
  });

  it("keeps every source when the embeddings cannot be read", async () => {
    const sources = await retrieve({ data: null, error: { message: "down" } });
    expect(sources.map((s) => [s.id, s.similarity])).toEqual([["near", null], ["far", null], ["bare", null]]);
  });
});
