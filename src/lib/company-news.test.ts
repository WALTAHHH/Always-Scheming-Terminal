import { describe, expect, it } from "vitest";
import { loadCompanyNews, SIGNALS_SHOWN } from "./company-news";

const NOW = Date.parse("2026-12-24T00:00:00Z");
const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const item = (id: string, over: object = {}) => ({
  id, title: `Title ${id}`, url: `https://e.com/${id}`, published_at: day(1), origin_cluster_id: null, sources: { name: "Src" }, ...over,
});
const signal = (id: string, content: ReturnType<typeof item>, score = 0.6) => ({
  id: `sig-${id}`, signal_type: "earnings", summary: `Summary ${id}`, investment_relevance_score: score, created_at: day(1), content: { ...content, content_tags: [] },
});

type Result = { data: unknown; error: unknown };
function db(tables: Record<string, Result | Result[]>) {
  const calls: unknown[][] = [];
  return {
    calls,
    from(table: string) {
      const queued = tables[table];
      const result = Array.isArray(queued) ? queued.shift() : queued;
      const q: object = new Proxy({}, {
        get: (_, name: string) =>
          name === "then"
            ? (ok: (v: unknown) => void) => ok(result ?? { data: [], error: null })
            : (...args: unknown[]) => { calls.push([table, name, ...args]); return q; },
      });
      return q;
    },
  };
}
const ok = (data: unknown): Result => ({ data, error: null });

describe("loadCompanyNews", () => {
  it("reads by the company's id, never by name", async () => {
    const d = db({ content: ok([]) });
    expect(await loadCompanyNews(d, "ent-1", NOW)).toEqual({ signals: [], stories: [] });
    expect(d.calls).toContainEqual(["content", "eq", "content_tags.entity_id", "ent-1"]);
    // Without !inner the filters would only trim the tags and keep every story.
    const select = d.calls.find(([t, m]) => t === "content" && m === "select")![2];
    expect(select).toContain("content_tags!inner(entity_id)");
    expect(d.calls).toContainEqual(["content", "eq", "content_tags.dimension", "company"]);
    expect(d.calls).toContainEqual(["content", "eq", "sources.active", true]);
    expect(d.calls.some(([table]) => table === "signals")).toBe(false);
  });

  it("groups reports of one story and leaves out a story already shown as a signal", async () => {
    const a = item("a", { title: "Regulator opens probe" }), a2 = item("a2", { title: "Watchdog looks into loot boxes", origin_cluster_id: "a" });
    const b = item("b", { title: "Studio cuts forty jobs" }), b2 = item("b2", { title: "Layoffs hit developer", origin_cluster_id: "b" });
    const d = db({ content: [ok([a, a2, b, b2]), ok([])], signals: ok([signal("a", a)]) });
    const news = await loadCompanyNews(d, "ent-1", NOW);
    expect(news.signals.map((s) => s.summary)).toEqual(["Summary a"]);
    expect(news.stories).toHaveLength(1);
    expect(news.stories[0]).toMatchObject({ reports: 2, source: "Src" });
    expect(["b", "b2"]).toContain(news.stories[0].id);
  });

  it("leaves out an unlinked story whose title matches a shown signal", async () => {
    const a = item("a", { title: "FTC sues Roblox over child safety" });
    const b = item("b", { title: "FTC sues Roblox for child safety" });
    const c = item("c", { title: "Studio opens a new office in Lisbon" });
    const d = db({ content: [ok([a, b, c]), ok([])], signals: ok([signal("a", a), signal("b", b, 0.5)]) });
    const news = await loadCompanyNews(d, "ent-1", NOW);
    expect(news.signals).toHaveLength(1);
    expect(news.stories.map((s) => s.id)).toEqual(["c"]);
  });

  it("keeps an ordinary story that only shares words with a signal", async () => {
    const pairs = [["Epic Games sues Apple", "Epic Games buys studio"], ["Unity raises prices", "Unity raises guidance"]];
    for (const [shown, other] of pairs) {
      const a = item("a", { title: shown }), b = item("b", { title: other });
      const news = await loadCompanyNews(db({ content: [ok([a, b]), ok([])], signals: ok([signal("a", a)]) }), "e", NOW);
      expect(news.stories.map((s) => s.title)).toEqual([other]);
    }
  });

  it("asks for signals only on the last 30 days and shows three at most", async () => {
    const recent = ["Alpha buys studio", "Beta cuts jobs", "Gamma raises prices", "Delta opens office"].map((title, i) => item(`r${i}`, { title, published_at: day(i * 5 + 1) }));
    const old = item("old", { published_at: day(45) });
    const d = db({ content: [ok([...recent, old]), ok([])], signals: ok(recent.map((r) => signal(r.id, r))) });
    const news = await loadCompanyNews(d, "ent-1", NOW);
    expect(d.calls).toContainEqual(["signals", "in", "content_id", ["r0", "r1", "r2", "r3"]]);
    expect(d.calls).toContainEqual(["signals", "gte", "investment_relevance_score", 0.3]);
    expect(news.signals).toHaveLength(SIGNALS_SHOWN);
    expect(news.signals[0].summary).toBe("Summary r0");
    expect(news.stories.map((s) => s.id)).toEqual(["r3", "old"]);
  });

  it("throws when either read fails", async () => {
    const bad = { data: null, error: { message: "down" } };
    await expect(loadCompanyNews(db({ content: bad }), "e", NOW)).rejects.toThrow("down");
    await expect(loadCompanyNews(db({ content: ok([item("a")]), signals: bad }), "e", NOW)).rejects.toThrow("down");
  });
});
