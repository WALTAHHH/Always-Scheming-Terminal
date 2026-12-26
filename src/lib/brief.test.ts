import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { NO_MATCH_BRIEF, answerBrief, synthesizeBrief } from "./brief";

const articles = [{ title: "Roblox raises guidance", body: "..." }];
const ok = (text: string) =>
  vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 }));

afterEach(() => {
  delete process.env.GOOGLE_AI_API_KEY;
});

describe("synthesizeBrief", () => {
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

  it("asks Helium, with the settings it accepts", async () => {
    process.env.GOOGLE_AI_API_KEY = "k";
    const f = ok("ANSWERED\nYes.");
    await synthesizeBrief("q", articles, f as unknown as typeof fetch);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("models/gemini-helium:");
    expect(JSON.parse(String(init.body)).generationConfig).toEqual({ thinkingConfig: { thinkingLevel: "minimal" } });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("says to try again when the reply breaks off", async () => {
    process.env.GOOGLE_AI_API_KEY = "k";
    const f = vi.fn(async () => new Response('{"candidates": ['));
    expect(await synthesizeBrief("q", articles, f as unknown as typeof fetch)).toMatchObject({ ok: false, status: 502, error: expect.stringMatching(/Try again/) });
  });

  it("returns the model's text on success", async () => {
    process.env.GOOGLE_AI_API_KEY = "k";
    expect(await synthesizeBrief("q", articles, ok("Roblox raised guidance [1]."))).toEqual({
      ok: true,
      status: "answered",
      text: "Roblox raised guidance [1].",
    });
  });

  it("reads the model's not-answered line as a status and cuts it from the text", async () => {
    process.env.GOOGLE_AI_API_KEY = "k";
    for (const text of ["NOT_ANSWERED\nNothing on fees; [1] covers guidance.", "**NOT_ANSWERED**\n\nNothing on fees; [1] covers guidance.", "`NOT_ANSWERED`\nNothing on fees; [1] covers guidance."]) {
      expect(await synthesizeBrief("q", articles, ok(text))).toEqual({
        ok: true,
        status: "not_answered",
        text: "Nothing on fees; [1] covers guidance.",
      });
    }
    expect(await synthesizeBrief("q", articles, ok("PARTLY_ANSWERED: Sales, not dates [1]."))).toEqual({ ok: true, status: "partly_answered", text: "Sales, not dates [1]." });
    // An answer that merely starts with the word is left alone.
    const plain = "Answered questions rose 5% [1].";
    expect(await synthesizeBrief("q", articles, ok(plain))).toEqual({ ok: true, status: "answered", text: plain });
    expect(await synthesizeBrief("q", articles, ok("ANSWERED"))).toMatchObject({ ok: false, status: 502 });
    // A citation right after the marker keeps its bracket.
    expect(await synthesizeBrief("q", articles, ok("NOT_ANSWERED\n[1] covers guidance."))).toMatchObject({ text: "[1] covers guidance." });
    expect(await synthesizeBrief("q", articles, ok("NOT_ANSWERED"))).toMatchObject({ status: "not_answered", text: expect.stringMatching(/do not answer/) });
  });
});

import { briefPrompt, briefSources, dedupeArticles, MIN_BRIEF_SIMILARITY, findBriefArticles } from "./brief";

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
    expect(p).toMatch(/use only what happened in it/);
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
    return briefSources((await findBriefArticles(client(...db), { query: "Roblox", k: 5 })).articles);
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

describe("answerBrief when the sources do not answer", () => {
  const story = (id: string, similarity: number) => ({ id, title: `Story ${id}`, url: `https://e.com/${id}`, body: null, published_at: "2026-11-10T00:00:00Z", similarity });
  let searches = 0;
  /** `inside` is found with the filters on, `outside` without them. */
  const ask = async (reply: string, inside: number, outside: number, filters: { entity?: string; date_from?: string }) => {
    process.env.GOOGLE_AI_API_KEY = "k";
    searches = 0;
    vi.stubGlobal("fetch", async (url: string) =>
      url.includes("embedContent")
        ? new Response(JSON.stringify({ embedding: { values: [1, ...Array(1535).fill(0)] } }))
        : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: reply }] } }] }))
    );
    const client = {
      rpc: async (_name: string, args: { date_from: string | null; entity_value: string | null }) => {
        searches++;
        return { data: args.date_from || args.entity_value ? [story("in", inside)] : [story("in", inside), story("out", outside)], error: null };
      },
      from: () => {
        throw new Error("not read");
      },
    };
    const result = await answerBrief(client, { query: "Ubisoft layoffs", k: 5, ...filters });
    if (!result.ok) throw new Error(result.error);
    return result.answer;
  };

  afterEach(() => vi.unstubAllGlobals());

  it("points at closer stories the filters hid", async () => {
    const a = await ask("NOT_ANSWERED\nNothing on Ubisoft.", 0.59, 0.8, { entity: "Nintendo" });
    expect(a).toMatchObject({ status: "not_answered", sources: [{ id: "in" }], closest: [{ id: "out" }] });
    expect(a.brief).toBe('Nothing on Ubisoft.\n\nWithout entity, AST has closer stories: "Story out" (2026-11-10). Ask again without it for a brief on them.');
    expect((await ask("NOT_ANSWERED\nNo.", 0.59, 0.8, { entity: "Nintendo", date_from: "2026-12-01" })).brief).toMatch(/Without date_from and entity, .* without them/);
  });

  it("says nothing more when the hidden stories are no closer, or no filter was set", async () => {
    expect(await ask("NOT_ANSWERED\nNo.", 0.8, 0.7, { entity: "Nintendo" })).toMatchObject({ brief: "No.", closest: [] });
    expect(await ask("NOT_ANSWERED\nNo.", 0.59, 0.8, {})).toMatchObject({ brief: "No.", closest: [] });
    expect(searches).toBe(1);
  });

  it("does not search again for an answer, whole or in part", async () => {
    for (const word of ["ANSWERED", "PARTLY_ANSWERED"]) {
      expect(await ask(`${word}\nYes [1].`, 0.59, 0.8, { entity: "Nintendo" })).toMatchObject({ status: word.toLowerCase(), brief: "Yes [1].", closest: [] });
      expect(searches).toBe(1);
    }
  });
});

describe("answerBrief when nothing matches the filters", () => {
  type Args = { date_from: string | null; entity_value: string | null };
  const story = { id: "s", title: "Take-Two raises guidance", url: "https://e.com/s", body: null, published_at: "2026-11-10T00:00:00Z", similarity: 0.7 };
  const chess = { ...story, id: "c", title: "A complicated game", similarity: 0.5 };
  const calls: Args[] = [];
  /** A search that finds `story` only when `visible` accepts its filters. */
  const client = (visible: (args: Args) => boolean) => ({
    rpc: async (_name: string, args: Args) => {
      calls.push(args);
      return { data: visible(args) ? [story] : [chess], error: null };
    },
    from: () => {
      throw new Error("not read");
    },
  });
  const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ embedding: { values: [1, ...Array(1535).fill(0)] } })));
  const ask = async (visible: (args: Args) => boolean, filters: { date_from?: string; entity?: string }) => {
    process.env.GOOGLE_AI_API_KEY = "k";
    calls.length = 0;
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    const result = await answerBrief(client(visible), { query: "Take-Two guidance", k: 5, ...filters });
    // One embedding, and no model call.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("embedContent");
    if (!result.ok) throw new Error(result.error);
    return result.answer;
  };

  afterEach(() => vi.unstubAllGlobals());

  it("points at earlier stories when only the date hid them", async () => {
    const a = await ask((f) => f.date_from === null, { date_from: "2026-12-15", entity: "Take-Two" });
    expect(a).toMatchObject({ status: "outside_dates", sources: [], closest: [{ id: "s", url: "https://e.com/s", similarity: 0.7 }] });
    expect(a.brief).toContain('for "Take-Two" since 2026-12-15');
    expect(a.brief).toContain('"Take-Two raises guidance" (2026-11-10)');
    // The company filter stays on while the date is lifted.
    expect(calls[1]).toMatchObject({ date_from: null, entity_value: "Take-Two" });
  });

  it("points past the company filter when the date did not hide them", async () => {
    const a = await ask((f) => f.entity_value === null, { date_from: "2026-11-01", entity: "TakeTwo" });
    expect(a).toMatchObject({ status: "outside_company", sources: [], closest: [{ id: "s" }] });
    expect(calls[2]).toMatchObject({ date_from: "2026-11-01", entity_value: null });
  });

  it("says AST does not cover it when nothing is close at any date or company", async () => {
    const a = await ask(() => false, { date_from: "2026-12-15", entity: "Take-Two" });
    expect(a).toMatchObject({ status: "no_match", brief: NO_MATCH_BRIEF, sources: [], closest: [] });
    expect(calls).toHaveLength(3);
    await ask(() => false, {});
    expect(calls).toHaveLength(1);
  });
});

describe("answerBrief when the search fails", () => {
  const SEARCH_FAILED = { ok: false, status: 503, error: "AST's story search failed. This says nothing about what AST covers. Try again in a minute." };
  const story = { id: "s", title: "FTC sues Roblox", url: "https://e.com/s", body: null, published_at: "2026-12-22T00:00:00Z", similarity: 0.7 };
  const timeout = { data: null, error: { message: "statement timeout" } };
  /** `search` answers the nth search, counted from 1: stories, or null for a failure. */
  const ask = async (search: (n: number) => unknown[] | null, { reply = "ANSWERED\nYes [1].", filters = {}, embeds = true } = {}) => {
    process.env.GOOGLE_AI_API_KEY = "k";
    let searches = 0;
    vi.stubGlobal("fetch", async (url: string) =>
      url.includes("embedContent")
        ? new Response(JSON.stringify({ embedding: { values: [1, ...Array(1535).fill(0)] } }), { status: embeds ? 200 : 500 })
        : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: reply }] } }] }))
    );
    const client = {
      rpc: async () => {
        const data = search(++searches);
        return data ? { data, error: null } : timeout;
      },
      from: () => {
        throw new Error("no fallback to the newest stories");
      },
    };
    return { result: await answerBrief(client, { query: "FTC Roblox", k: 5, ...filters }), searches };
  };

  afterEach(() => vi.unstubAllGlobals());

  it("tries once more, then answers", async () => {
    const { result, searches } = await ask((n) => (n === 1 ? null : [story]));
    expect(result).toMatchObject({ ok: true, answer: { status: "answered", sources: [{ id: "s" }] } });
    expect(searches).toBe(2);
  });

  it("reports a failure, never that AST has nothing, and does not show the database's message", async () => {
    const { result, searches } = await ask(() => null);
    expect(result).toEqual(SEARCH_FAILED);
    expect(searches).toBe(2);
  });

  it("reports a failure of the wider search that tells a filter from a gap", async () => {
    for (const filters of [{ entity: "Nintendo" }, { date_from: "2026-12-01" }]) {
      expect((await ask((n) => (n === 1 ? [] : null), { filters })).result).toEqual(SEARCH_FAILED);
    }
  });

  it("reports a question that could not be embedded, without searching", async () => {
    const { result, searches } = await ask(() => [story], { embeds: false });
    expect(result).toEqual(SEARCH_FAILED);
    expect(searches).toBe(0);
  });

  it("keeps an answer when only the search for closer stories fails", async () => {
    const { result, searches } = await ask((n) => (n === 1 ? [story] : null), { reply: "NOT_ANSWERED\nNo.", filters: { entity: "Nintendo" } });
    expect(result).toMatchObject({ ok: true, answer: { status: "not_answered", brief: "No.", closest: [] } });
    expect(searches).toBe(2);
  });
});

describe("answerBrief when the question names a period", () => {
  const story = (id: string, date: string, similarity = 0.7) => ({ id, title: `Story ${id}`, url: `https://e.com/${id}`, body: null, published_at: `${date}T00:00:00Z`, similarity });
  /** Answers each search with the stories published since its date_from, like match_content. */
  const ask = async (query: string, stories: ReturnType<typeof story>[], { reply = "ANSWERED\nYes [1].", ...filters } = {} as { reply?: string; date_from?: string; entity?: string }) => {
    process.env.GOOGLE_AI_API_KEY = "k";
    vi.stubGlobal("fetch", async (url: string) =>
      Response.json(url.includes("embedContent") ? { embedding: { values: [1, ...Array(1535).fill(0)] } } : { candidates: [{ content: { parts: [{ text: reply }] } }] })
    );
    const searches: { date_from: string | null; match_limit: number }[] = [];
    const client = {
      rpc: async (_: string, args: { date_from: string | null; match_limit: number }) => {
        searches.push(args);
        return { data: stories.filter((s) => !args.date_from || Date.parse(s.published_at) >= Date.parse(args.date_from)), error: null };
      },
      from: () => {
        throw new Error("not read");
      },
    };
    const result = await answerBrief(client, { query, k: 2, ...filters });
    if (!result.ok) throw new Error(result.error);
    return { answer: result.answer, searches };
  };

  beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-12-25T20:00:00Z"), toFake: ["Date"] }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const closer = story("september", "2026-09-10", 0.8);

  it("searches from the start of it, and says so", async () => {
    const { answer, searches } = await ask("Which studios announced layoffs this month?", [closer, story("december", "2026-12-10")]);
    expect(answer.sources.map((s) => s.id)).toEqual(["december"]);
    expect(answer.period).toEqual({ phrase: "this month", from: "2026-12-01", to: null });
    expect(searches.map((s) => s.date_from)).toEqual(["2026-12-01T00:00:00.000Z"]);
  });

  it("moves up stories from a past period, but not past a much closer later one", async () => {
    const stories = [story("later", "2026-12-10", 0.9), story("loose", "2026-11-05", 0.4), story("inside", "2026-11-20", 0.6), story("later2", "2026-12-11", 0.6)];
    const { answer, searches } = await ask("Which deals closed last month?", stories);
    expect(answer.sources.map((s) => s.id)).toEqual(["later", "inside"]);
    expect(answer.period).toEqual({ phrase: "last month", from: "2026-11-01", to: "2026-11-30" });
    expect(searches[0].match_limit).toBe(100);
  });

  it("keeps the original of a story from the period, not its later reprint", async () => {
    const reprint = { ...story("reprint", "2026-12-01", 0.72), title: "Story original" };
    const { answer } = await ask("Which deals closed last month?", [reprint, story("original", "2026-11-30", 0.7)]);
    expect(answer.sources.map((s) => s.id)).toEqual(["original"]);
  });

  it("points at earlier stories when the period has none", async () => {
    const { answer } = await ask("Which studios announced layoffs this month?", [closer]);
    expect(answer).toMatchObject({ status: "outside_dates", sources: [], closest: [{ id: "september" }] });
    expect(answer.brief).toMatch(/nothing on this since 2026-12-01, which is how it read "this month".*Ask again without "this month"/);
  });

  it("points at closer stories outside the period when the sources do not answer", async () => {
    const { answer } = await ask("Which studios announced layoffs this month?", [closer, story("december", "2026-12-10")], { reply: "NOT_ANSWERED\nNo." });
    expect(answer.closest.map((s) => s.id)).toEqual(["september"]);
    expect(answer.brief).toMatch(/Without "this month", AST has closer stories: .*Ask again without it/);
  });

  it("follows date_from instead when it is given", async () => {
    const { answer, searches } = await ask("Which studios announced layoffs this month?", [closer], { date_from: "2026-09-01" });
    expect(answer).toMatchObject({ status: "answered", sources: [{ id: "september" }], period: null });
    expect(searches.map((s) => s.date_from)).toEqual(["2026-09-01"]);
  });
});

describe("answerBrief for a plan that reads recent stories only", () => {
  const now = Date.now();
  const at = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();
  const earliest = at(7);
  const row = (id: string, daysAgo: number, similarity: number, company = "Roblox") => ({ id, title: `Story ${id}`, url: null, body: "x", published_at: at(daysAgo), similarity, company });
  const rows = [row("old", 60, 0.9), row("older", 200, 0.85), row("fresh", 2, 0.7), row("other", 1, 0.8, "Nintendo")];
  let searches: Array<{ date_from: string | null }>;
  const db = (stored: typeof rows) => ({
    from: () => { throw new Error("not read"); },
    rpc: async (_name: string, args: { date_from: string | null; entity_value: string | null }) => {
      searches.push(args);
      const data = stored.filter((r) => (!args.date_from || Date.parse(r.published_at) >= Date.parse(args.date_from)) && (!args.entity_value || r.company === args.entity_value));
      return { data, error: null };
    },
  });
  const model = (text: string) =>
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      new Response(JSON.stringify(String(url).includes("embed") ? { embedding: { values: [1, ...Array(1535).fill(0)] } } : { candidates: [{ content: { parts: [{ text }] } }] }))));
  beforeEach(() => {
    searches = [];
    process.env.GOOGLE_AI_API_KEY = "k";
  });
  afterEach(() => vi.unstubAllGlobals());

  const old = rows.filter((r) => r.id.startsWith("old"));
  const cases: Array<[string, typeof rows, object]> = [
    ["no date", rows, { query: "Roblox" }],
    ["an earlier date_from", rows, { query: "Roblox", date_from: "2020-01-01" }],
    ["an earlier period in the question", rows, { query: "Roblox since January 2020" }],
    ["only older stories", old, { query: "Roblox", date_from: "2020-01-01" }],
    ["only older stories, and a later date_from", old, { query: "Roblox", date_from: at(1) }],
    ["only older stories of the company", old, { query: "Roblox", entity: "Roblox" }],
    ["a filter that hid closer stories", rows, { query: "Roblox", entity: "Roblox", date_from: at(3) }],
  ];
  it.each(cases)("never searches or names older stories: %s", async (_name, stored, ask) => {
    model("NOT_ANSWERED\nNothing on this.");
    const result = await answerBrief(db(stored), { k: 5, earliest, query: "", ...ask });
    if (!result.ok) throw new Error(result.error);
    expect(searches.length).toBeGreaterThan(0);
    for (const s of searches) expect(Date.parse(s.date_from ?? "1970-01-01")).toBeGreaterThanOrEqual(Date.parse(earliest));
    expect(JSON.stringify(result.answer)).not.toMatch(/Story old|earlier date_from/);
  });

  it("sends a date as it was read, since Postgres reads '(BC)' as 2026 BC", async () => {
    model("");
    await answerBrief(db(rows), { query: "Roblox", k: 5, date_from: `${at(1).slice(0, 10)} (BC)`, earliest });
    for (const s of searches) expect(s.date_from).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  });

  it("does not say AST has nothing when older stories may match", async () => {
    model("");
    const result = await answerBrief(db(old), { query: "Roblox", k: 5, earliest });
    expect(result).toMatchObject({ ok: true, answer: { status: "no_match", brief: expect.stringMatching(/since \d{4}-\d\d-\d\d, which is as far back/) } });
  });

  it("still points at stories inside the window that a later date_from hid", async () => {
    model("");
    const result = await answerBrief(db([row("fresh", 5, 0.7)]), { query: "Roblox", k: 5, date_from: at(1), earliest });
    expect(result).toMatchObject({ ok: true, answer: { status: "outside_dates", closest: [{ id: "fresh" }] } });
  });
});
