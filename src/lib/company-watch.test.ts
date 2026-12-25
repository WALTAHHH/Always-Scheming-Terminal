import { describe, expect, it } from "vitest";
import { isMaterial, loadWatchReport } from "./company-watch";

const NOW = Date.parse("2026-12-24T06:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

type Result = { data: unknown; error: unknown };
const ok = (data: unknown): Result => ({ data, error: null });
/** Answers each table's reads in order; the last answer repeats. */
function db(tables: Record<string, Result | Result[]>) {
  const calls: unknown[][] = [];
  return {
    calls,
    from(table: string) {
      const queued = tables[table];
      const result = Array.isArray(queued) ? (queued.length > 1 ? queued.shift() : queued[0]) : queued;
      const q: object = new Proxy({}, {
        get: (_, name: string) =>
          name === "then"
            ? (done: (v: unknown) => void) => done(result ?? ok([]))
            : (...args: unknown[]) => { calls.push([table, name, ...args]); return q; },
      });
      return q;
    },
  };
}

const item = (id: string, entity: string | string[], over: object = {}) => ({
  id, title: `Title ${id}`, url: `https://e.com/${id}`, published_at: ago(1), origin_cluster_id: null, sources: { name: "Src" },
  content_tags: [entity].flat().map((entity_id) => ({ entity_id })), ...over,
});
const signal = (content: ReturnType<typeof item>, signal_type = "acquisition", score = 0.5, summary = `Summary ${content.id}`) => ({
  id: `sig-${content.id}`, signal_type, summary, investment_relevance_score: score, created_at: ago(1), reasoning: "Why",
  content: { ...content, content_tags: [] },
});
const entity = (id: string, ticker: string | null = null) => ({ id, canonical_name: id.toUpperCase(), ticker });
const healthy = ok([{ last_success_at: ago(0.2), consecutive_errors: 0 }]);
const base = (over: Record<string, Result | Result[]>) => ({ sources: healthy, entity_ownership: ok([]), ...over });

describe("isMaterial", () => {
  const s = (signal_type: string, score: number, title = "", summary = "") => isMaterial({ signal_type, score, title, summary });
  it("goes by the kind of event before the score", () => {
    expect(s("product_launch", 0.55, "Nintendo reveals the first Zelda movie trailer")).toBe(false);
    expect(s("product_launch", 0.47, "Destiny: Rising is shutting down")).toBe(true);
    expect(s("platform_change", 0.42, "", "The store will cease operations")).toBe(true);
    for (const kind of ["acquisition", "fundraising", "earnings", "layoffs", "leadership", "regulatory", "macro"]) expect(s(kind, 0.4)).toBe(true);
  });
  it("lets big product news in", () => {
    expect(s("product_launch", 0.65)).toBe(true);
    expect(s("platform_change", 0.64)).toBe(false);
  });
});

describe("loadWatchReport", () => {
  it("splits followed companies into changed and quiet, with the stories behind each", async () => {
    const a = item("a", "rblx"), b = item("b", "rblx"), c = item("c", "ntdoy"), c2 = item("c2", "ntdoy", { origin_cluster_id: "c" });
    const d = db(base({
      watchlists: ok([{ entity_id: "ntdoy" }, { entity_id: "rblx" }, { entity_id: "u" }]),
      entities: ok([entity("ntdoy"), entity("rblx", "RBLX"), entity("u")]),
      content: [ok([a, b, c, c2]), ok([])],
      signals: ok([signal(a), signal(c, "product_launch", 0.55)]),
    }));
    const r = await loadWatchReport(d, "me", 7, NOW);
    expect(d.calls).toContainEqual(["watchlists", "eq", "user_id", "me"]);
    expect(r.changed.map((x) => x.name)).toEqual(["RBLX"]);
    expect(r.changed[0].changes).toMatchObject([{ kind: "acquisition", title: "Summary a", why: "Why", source: "Src", via: null }]);
    expect(r.changed[0].stories.map((x) => x.id)).toEqual(["b"]);
    expect(r.quiet.map((x) => [x.name, x.stories.length])).toEqual([["NTDOY", 1], ["U", 0]]);
    expect(r.stale).toBe(false);
  });

  it("counts an owned studio's news for its owner and says so, at any depth", async () => {
    const d = db(base({
      watchlists: ok([{ entity_id: "msft" }]),
      entity_ownership: ok([{ owner_id: "abk", owned_id: "king" }, { owner_id: "msft", owned_id: "abk" }, { owner_id: "king", owned_id: "msft" }]),
      entities: ok([entity("msft"), entity("abk"), entity("king")]),
      content: ok([item("k", "king")]),
      signals: ok([signal(item("k", "king"), "layoffs")]),
    }));
    const r = await loadWatchReport(d, "me", 7, NOW);
    expect(r.changed).toHaveLength(1);
    expect(r.changed[0]).toMatchObject({ name: "MSFT", changes: [{ kind: "layoffs", via: "KING" }] });
    expect(d.calls).toContainEqual(["entity_ownership", "eq", "role", "controlling"]);
    expect(d.calls).toContainEqual(["entity_ownership", "is", "until", null]);
  });

  it("keeps a followed studio's news out of its owner's card", async () => {
    const d = db(base({
      watchlists: ok([{ entity_id: "ttwo" }, { entity_id: "zynga" }]),
      entity_ownership: ok([{ owner_id: "ttwo", owned_id: "zynga" }]),
      entities: ok([entity("ttwo"), entity("zynga")]),
      content: ok([item("z", "zynga")]),
      signals: ok([signal(item("z", "zynga"))]),
    }));
    const r = await loadWatchReport(d, "me", 7, NOW);
    expect(r.changed.map((x) => x.name)).toEqual(["ZYNGA"]);
    expect(r.quiet.map((x) => [x.name, x.stories.length])).toEqual([["TTWO", 0]]);
  });

  it("shows one line for a story with several reports and does not list it again", async () => {
    const a = item("a", "x"), a2 = item("a2", "x", { origin_cluster_id: "a" });
    const d = db(base({
      watchlists: ok([{ entity_id: "x" }]), entities: ok([entity("x")]),
      content: [ok([a, a2]), ok([{ origin_cluster_id: "a" }])],
      signals: ok([signal(a), signal(a2, "acquisition", 0.7)]),
    }));
    const [x] = (await loadWatchReport(d, "me", 7, NOW)).changed;
    expect(x.changes).toMatchObject([{ title: "Summary a2", reports: 2 }]);
    expect(x.stories).toEqual([]);
  });

  it("reads past the first thousand stories", async () => {
    const first = Array.from({ length: 1000 }, (_, i) => item(`n${i}`, "x"));
    const d = db(base({ watchlists: ok([{ entity_id: "x" }]), entities: ok([entity("x")]), content: [ok(first), ok([item("last", "x")])] }));
    const [x] = (await loadWatchReport(d, "me", 30, NOW)).quiet;
    expect(x.stories).toHaveLength(1001);
    expect(d.calls).toContainEqual(["content", "range", 1000, 1999]);
  });

  it("reports a newly published earnings comparison, and copes without that table", async () => {
    const tables = { watchlists: ok([{ entity_id: "x" }]), entities: ok([entity("x", "X")]) };
    const row = { id: "cmp", ticker: "X", document: "earnings release", earlier_period: "Q2 2026", later_period: "Q3 2026", published_at: ago(2) };
    const d = db(base({ ...tables, earnings_comparisons: ok([row]) }));
    const r = await loadWatchReport(d, "me", 7, NOW);
    expect(r.changed[0].changes).toMatchObject([{ kind: "comparison", title: "What changed in the Q3 2026 earnings release", url: null }]);
    expect(d.calls).toContainEqual(["earnings_comparisons", "gte", "published_at", ago(7)]);
    const missing = db(base({ ...tables, earnings_comparisons: { data: null, error: { code: "PGRST205", message: "no table" } } }));
    expect((await loadWatchReport(missing, "me", 7, NOW)).quiet).toHaveLength(1);
  });

  it("is stale once no source has been read for over a day, and counts failing sources", async () => {
    const at = (sources: unknown) => loadWatchReport(db({ sources: ok(sources) }), "me", 7, NOW);
    expect(await at([{ last_success_at: ago(1), consecutive_errors: 0 }, { last_success_at: ago(9), consecutive_errors: 4 }]))
      .toMatchObject({ stale: false, lastChecked: ago(1), sources: { total: 2, failing: 1 } });
    expect((await at([{ last_success_at: ago(1.5), consecutive_errors: 0 }])).stale).toBe(true);
    expect(await at([])).toMatchObject({ stale: true, lastChecked: null });
  });

  it("throws when any read fails, so a failure never looks like a quiet week", async () => {
    const bad = { data: null, error: { code: "500", message: "down" } };
    const good = { watchlists: ok([{ entity_id: "x" }]), entities: ok([entity("x", "X")]), content: ok([item("a", "x")]) };
    for (const table of ["watchlists", "sources", "entity_ownership", "entities", "content", "signals", "earnings_comparisons"]) {
      await expect(loadWatchReport(db({ ...base(good), [table]: bad }), "me", 7, NOW), table).rejects.toThrow("down");
    }
  });

  it("dates a serious story from its first serious report, so a later one is not news again", async () => {
    const first = item("a", "rblx", { published_at: ago(3) }), later = item("a2", "rblx", { origin_cluster_id: "a" }), mild = item("m", "rblx", { title: "Something else" });
    const d = db(base({
      watchlists: ok([{ entity_id: "rblx" }]),
      entities: ok([entity("rblx")]),
      content: [ok([first, later, mild]), ok([])],
      signals: ok([
        { ...signal(first, "regulatory", 0.7), created_at: ago(3) }, { ...signal(later, "regulatory", 0.9), created_at: ago(0.1) },
        { ...signal(mild, "layoffs", 0.64), created_at: ago(0.1) },
      ]),
    }));
    const [{ changes }] = (await loadWatchReport(d, "me", 7, NOW)).changed;
    expect(changes.map((c) => [c.id, c.seriousSince])).toEqual([["sig-a2", ago(3)], ["sig-m", null]]);
  });
});
