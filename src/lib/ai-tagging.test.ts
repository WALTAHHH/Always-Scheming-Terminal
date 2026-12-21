import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("./entity-resolver", () => ({
  resolveCompanyNamesToEntityIds: async (names: string[]) =>
    new Map(names.filter((n) => n === "Capcom").map((n) => [n, "ent-capcom"])),
}));

import { aiTagItems, createLimiter, sampleUpTo, sweepUntaggedItems, mergeAITags } from "./ai-tagging";
import { tagItemWithAIDetailed } from "./tagger";

type Call = { table: string; op: string; args: unknown[] };

/** Records writes; `content` select pages return `pages` in order; `stored` is content.tags by id. */
function fakeDb(pages: unknown[][] = [], stored: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  let page = 0;
  const builder = (table: string) => {
    const b: Record<string, unknown> = {};
    const rec = (op: string) => (...args: unknown[]) => {
      calls.push({ table, op, args });
      return b;
    };
    for (const op of ["select", "gte", "lte", "order", "eq", "is", "update", "upsert"]) b[op] = rec(op);
    b.maybeSingle = () => {
      const idCall = [...calls].reverse().find((c) => c.table === table && c.op === "eq" && c.args[0] === "id");
      const id = idCall?.args[1] as string;
      return Promise.resolve({ data: id in stored ? { tags: stored[id] } : null, error: null });
    };
    b.range = (...args: unknown[]) => {
      calls.push({ table, op: "range", args });
      const data = pages[page++] ?? [];
      return Promise.resolve({ data, error: null });
    };
    b.then = (resolve: (v: unknown) => void) => resolve({ error: null });
    return b;
  };
  return { db: { from: (t: string) => builder(t) }, calls };
}

const ok = (company: string[] = [], theme: string[] = []) => async () => ({ company, theme, error: null });

describe("createLimiter", () => {
  it("never runs more than max at once", async () => {
    const limit = createLimiter(3);
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 20 }, () =>
        limit(async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 2));
          active--;
        })
      )
    );
    expect(peak).toBe(3);
  });
});

describe("aiTagItems", () => {
  const item = (id: string) => ({
    id,
    title: "t",
    body: null,
    tags: { category: [], platform: ["pc"], theme: [], company: [] },
  });

  it("waits for every call, saves merged tags and links companies", async () => {
    const { db, calls } = fakeDb();
    const run = await aiTagItems(db, [item("a")], { tagger: ok(["Capcom"], ["ai"]) });
    expect(run).toEqual({ attempted: 1, failed: 0, errors: [] });
    const update = calls.find((c) => c.table === "content" && c.op === "update");
    expect(update?.args[0]).toEqual({
      tags: { category: [], platform: ["pc"], theme: ["ai"], company: ["Capcom"] },
    });
    const upsert = calls.find((c) => c.op === "upsert");
    expect((upsert?.args[0] as unknown[]).length).toBe(3);
    expect(calls).toContainEqual({ table: "content_tags", op: "update", args: [{ entity_id: "ent-capcom" }] });
  });

  it("keeps companies already in content.tags that other steps wrote", async () => {
    const { db, calls } = fakeDb([], { a: { category: [], platform: [], theme: [], company: ["Sony"] } });
    await aiTagItems(db, [item("a")], { tagger: ok(["Capcom"]) });
    const update = calls.find((c) => c.table === "content" && c.op === "update");
    expect((update?.args[0] as { tags: { company: string[] } }).tags.company).toEqual(["Sony", "Capcom"]);
  });

  it("starts no calls after the deadline", async () => {
    const { db } = fakeDb();
    const run = await aiTagItems(db, [item("a"), item("b")], { tagger: ok(), deadline: Date.now() - 1 });
    expect(run.attempted).toBe(0);
  });

  it("starts no call after the deadline, even one that waited for a slot", async () => {
    // 30 items; each call takes 20 ms, 8 at a time, so most items wait for a
    // slot past the 30 ms deadline and must then not call the model.
    const { db } = fakeDb();
    let started = 0;
    const deadline = Date.now() + 30;
    const tagger = async () => {
      started++;
      expect(Date.now()).toBeLessThanOrEqual(deadline);
      await new Promise((r) => setTimeout(r, 20));
      return { company: [], theme: [], error: null };
    };
    const items = Array.from({ length: 30 }, (_, i) => item(`i${i}`));
    const run = await aiTagItems(db, items, { tagger, deadline, concurrency: 30 });
    expect(started).toBe(run.attempted);
    expect(run.attempted).toBeLessThan(30);
  });

  it("counts failed calls and keeps the reason", async () => {
    const { db, calls } = fakeDb();
    const tagger = async (title: string) =>
      title === "bad" ? { company: [], theme: [], error: "Gemini HTTP 429" } : { company: [], theme: [], error: null };
    const run = await aiTagItems(db, [{ ...item("a"), title: "bad" }, item("b")], { tagger });
    expect(run).toEqual({ attempted: 2, failed: 1, errors: ["Gemini HTTP 429"] });
    expect(calls.filter((c) => c.table === "content" && c.op === "update")).toHaveLength(1);
  });
});

describe("sweepUntaggedItems", () => {
  const row = (id: string, tagCount: number, title = "Studio news") => ({
    id,
    title,
    body: "A new game for PlayStation 5 with an ai companion.",
    tags: {},
    sources: { source_type: "news" },
    content_tags: Array.from({ length: tagCount }, () => ({ dimension: "theme" })),
  });

  it("retries only items with no content_tags, within the window, up to max", async () => {
    const { db, calls } = fakeDb([[row("a", 0), row("b", 2), row("c", 0), row("d", 0)]]);
    const now = Date.parse("2026-12-20T08:00:00Z");
    const res = await sweepUntaggedItems(db, { now, max: 2, tagger: ok(["Capcom"]) });
    expect(res).toMatchObject({ untagged: 3, attempted: 2, nowTagged: 2, failed: 0 });
    expect(calls).toContainEqual({ table: "content", op: "gte", args: ["published_at", "2026-11-20T08:00:00.000Z"] });
    expect(calls).toContainEqual({ table: "content", op: "lte", args: ["ingested_at", "2026-12-20T06:00:00.000Z"] });
    const saved = calls.filter((c) => c.table === "content" && c.op === "update").map((c) => c.args[0]);
    // Rule tags from the body (console, ai) plus the AI company.
    expect(saved[0]).toEqual({ tags: { category: [], platform: ["console"], theme: ["ai"], company: ["Capcom"] } });
  });

  it("saves rule tags when the AI call fails, and counts the failure", async () => {
    const { db, calls } = fakeDb([[row("a", 0)]]);
    const res = await sweepUntaggedItems(db, {
      tagger: async () => ({ company: [], theme: [], error: "timed out after 4000 ms" }),
    });
    expect(res).toMatchObject({ untagged: 1, attempted: 1, nowTagged: 1, noTagsFound: 0, failed: 1, errors: ["timed out after 4000 ms"] });
    expect(calls.some((c) => c.op === "upsert")).toBe(true);
  });

  it("writes nothing when neither rules nor AI find a tag", async () => {
    const { db, calls } = fakeDb([[{ ...row("a", 0), title: "Hello", body: null }]]);
    const res = await sweepUntaggedItems(db, { tagger: ok() });
    expect(res).toMatchObject({ untagged: 1, attempted: 1, nowTagged: 0, noTagsFound: 1, failed: 0 });
    expect(calls.some((c) => c.op === "update" || c.op === "upsert")).toBe(false);
  });

  it("counts an item once in failed when both its AI call and its save fail", async () => {
    const { db } = fakeDb([[row("a", 0)]]);
    db.from = ((orig) => (t: string) => {
      const b = orig(t) as Record<string, unknown>;
      if (t === "content") b.update = () => ({ eq: () => Promise.resolve({ error: { message: "write refused" } }) });
      return b;
    })(db.from);
    const res = await sweepUntaggedItems(db, {
      tagger: async () => ({ company: [], theme: [], error: "HTTP 429" }),
    });
    expect(res).toMatchObject({ attempted: 1, nowTagged: 0, failed: 1 });
    expect(res.errors).toEqual(["HTTP 429", "content.tags update failed: write refused"]);
  });

  it("counts a failed AI call with nothing to save as failed, not as no tag found", async () => {
    const { db } = fakeDb([[{ ...row("a", 0), title: "Hello", body: null }]]);
    const res = await sweepUntaggedItems(db, {
      tagger: async () => ({ company: [], theme: [], error: "HTTP 429" }),
    });
    expect(res).toMatchObject({ attempted: 1, nowTagged: 0, noTagsFound: 0, failed: 1 });
  });

  it("pages past 1,000 rows", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => row(`p${i}`, 1));
    const { db, calls } = fakeDb([full, [row("last", 0)]]);
    const res = await sweepUntaggedItems(db, { tagger: ok() });
    expect(res.untagged).toBe(1);
    expect(calls.filter((c) => c.op === "range").map((c) => c.args)).toEqual([[0, 999], [1000, 1999]]);
  });
});

describe("sampleUpTo", () => {
  it("returns everything when there are no more than n", () => {
    expect(sampleUpTo([1, 2, 3], 5)).toEqual([1, 2, 3]);
  });
  it("picks n distinct items, and different runs reach different items", () => {
    const items = Array.from({ length: 100 }, (_, i) => i);
    const seen = new Set<number>();
    for (let run = 0; run < 20; run++) {
      const pick = sampleUpTo(items, 10);
      expect(new Set(pick).size).toBe(10);
      pick.forEach((x) => seen.add(x));
    }
    // Newest-first would only ever reach items 0 to 9.
    expect(seen.size).toBeGreaterThan(50);
  });
});

describe("mergeAITags", () => {
  it("dedupes themes and companies", () => {
    expect(
      mergeAITags({ category: [], platform: [], theme: ["ai"], company: ["Sony"] }, { theme: ["ai", "ugc"], company: ["Sony"] })
    ).toEqual({ category: [], platform: [], theme: ["ai", "ugc"], company: ["Sony"] });
  });
});

describe("tagItemWithAIDetailed", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("reports a missing key as an error", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "");
    expect((await tagItemWithAIDetailed("t", null)).error).toContain("GOOGLE_AI_API_KEY");
  });

  it("reports an HTTP error, such as a rate limit", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "k");
    vi.stubGlobal("fetch", async () => new Response("", { status: 429 }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await tagItemWithAIDetailed("t", null)).toEqual({ company: [], theme: [], error: "Gemini HTTP 429" });
  });

  it("parses a good answer with no error", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "k");
    const text = '```json\n{"companies":["Capcom"],"themes":["ai"]}\n```';
    vi.stubGlobal("fetch", async () => Response.json({ candidates: [{ content: { parts: [{ text }] } }] }));
    expect(await tagItemWithAIDetailed("t", null)).toEqual({ company: ["Capcom"], theme: ["ai"], error: null });
  });
});
