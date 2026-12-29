import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ process: vi.fn(), extract: vi.fn() }));
vi.mock("./ingest", () => ({ processNewItems: m.process }));
vi.mock("./entity-resolver", () => ({ resolveCompanyNamesToEntityIds: vi.fn() }));
vi.mock("./signal-extractor", () => ({ extractSignal: m.extract }));

import { addStory, removeStory } from "./add-story";
import { PageError } from "./fetch-page";

type Row = Record<string, unknown>;
type Db = Parameters<typeof addStory>[0];

/** Just enough of the Supabase client: filters, insert, delete, single. */
function fakeDb(tables: Record<string, Row[]>, insertError: { code: string; message: string } | null = null) {
  // SQL LIKE as a pattern: "%" is anything, "\\x" is a plain x.
  const like = (pattern: string) =>
    new RegExp(`^${pattern.replace(/\\(.)|(.)/g, (_, plain, c) => (c === "%" ? ".*" : c === "_" ? "." : (plain ?? c).replace(/\W/, "\\$&")))}$`, "i");
  return {
    from(table: string) {
      const rows = (tables[table] ??= []);
      const tests: ((r: Row) => boolean)[] = [];
      let insert: Row | null = null;
      let del = false;
      let one = false;
      let max = Infinity;
      const run = () => {
        if (insert) {
          if (insertError) return { data: null, error: insertError };
          const row = { id: `${table}-${rows.length + 1}`, ...insert };
          rows.push(row);
          return { data: row, error: null };
        }
        const hits = rows.filter((r) => tests.every((t) => t(r))).slice(0, max);
        if (del) tables[table] = rows.filter((r) => !hits.includes(r));
        return { data: one ? (hits[0] ?? null) : hits, error: null };
      };
      const q = {
        select: () => q,
        order: () => q,
        limit: (n: number) => ((max = n), q),
        single: () => ((one = true), q),
        insert: (r: Row) => ((insert = r), q),
        delete: () => ((del = true), q),
        eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
        like: (c: string, p: string) => (tests.push((r) => like(p).test(String(r[c]))), q),
        ilike: (c: string, p: string) => (tests.push((r) => like(p).test(String(r[c]))), q),
        then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
      };
      return q;
    },
  } as unknown as Db;
}

const NOW = Date.parse("2026-12-29T04:00:00Z");
const LINK = "https://www.example.com/news/big_deal";
const HTML = `<meta property="og:title" content="Sony buys Kadokawa | Opinion"><meta property="og:description" content="Summary">
  <meta property="og:site_name" content="Example"><meta property="article:published_time" content="2026-12-28T08:00:00Z">`;
const page = (html = HTML, url = LINK) => vi.fn(async () => ({ html, url }));
const example = { id: "s1", name: "Example News", url: "https://example.com", feed_url: "https://example.com/feed", source_type: "analysis", active: true };

let tables: Record<string, Row[]>;
beforeEach(() => {
  tables = { content: [], sources: [{ ...example }] };
  m.process.mockReset().mockImplementation(async (_db, _source, [item]) => {
    Object.assign(tables.content.find((r) => r.id === item.id)!, {
      tags: { category: ["m-and-a"], company: ["Sony"] },
      signals_extracted_at: "2026-12-29",
      signals: [{ signal_type: "acquisition" }],
    });
  });
  m.extract.mockReset();
});

describe("addStory", () => {
  it("stores the page's details under the publisher's own source, then runs the feed's steps", async () => {
    const result = await addStory(fakeDb(tables), { url: `${LINK}?utm_source=x` }, { fetcher: page(), now: NOW });
    expect(result).toMatchObject({
      status: "added",
      newSource: false,
      story: { source: "Example News", signal: "acquisition", tags: { company: ["Sony"] } },
    });
    expect(tables.content[0]).toMatchObject({
      source_id: "s1",
      external_id: "manual:example.com/news/big_deal",
      title: "Sony buys Kadokawa",
      body: "Summary",
      url: LINK,
      published_at: "2026-12-28T08:00:00.000Z",
    });
    // Rule tags read the title before "| Opinion" was cut.
    expect(m.process.mock.calls[0][3].get("manual:example.com/news/big_deal")).toBe("Sony buys Kadokawa | Opinion");
    expect(m.extract).not.toHaveBeenCalled();
  });

  it("makes a source with no feed for a new publisher, and uses it again", async () => {
    tables.sources = [];
    const db = fakeDb(tables);
    expect(await addStory(db, { url: LINK }, { fetcher: page(), now: NOW })).toMatchObject({ status: "added", newSource: true });
    expect(tables.sources).toEqual([
      expect.objectContaining({ name: "Example", url: "https://www.example.com", feed_url: "manual:example.com", active: true }),
    ]);
    const second = await addStory(db, { url: "https://example.com/b" }, { fetcher: page(HTML, "https://example.com/b"), now: NOW });
    expect(second).toMatchObject({ status: "added", newSource: false });
    expect(tables.sources).toHaveLength(1);
  });

  it("does not add to a publisher that is turned off", async () => {
    tables.sources = [{ ...example, feed_url: "manual:example.com", active: false }];
    expect(await addStory(fakeDb(tables), { url: LINK }, { fetcher: page(), now: NOW })).toMatchObject({
      status: "invalid",
      error: expect.stringContaining("Example News is turned off"),
    });
    expect(tables.content).toHaveLength(0);
  });

  it("finds a story already in AST, before reading the page", async () => {
    tables.content = [{ id: "c1", title: "Old", url: "http://example.com/news/big_deal/?utm_source=rss", sources: { name: "Example News" } }];
    const fetcher = page();
    expect(await addStory(fakeDb(tables), { url: LINK }, { fetcher, now: NOW })).toMatchObject({ status: "exists", story: { title: "Old" } });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not take a longer link for the same story", async () => {
    tables.content = [{ id: "c1", title: "Other", url: `${LINK}-part-2`, sources: null }];
    expect(await addStory(fakeDb(tables), { url: LINK }, { fetcher: page(), now: NOW })).toMatchObject({ status: "added" });
  });

  it("tells links apart that differ only in their query, among over 1,000 from one site", async () => {
    tables.content = [...Array(1200)].map((_, i) => ({ id: `c${i}`, title: `Story ${i}`, url: `https://example.com/?p=${i + 5000}&utm_source=rss`, sources: null }));
    expect(await addStory(fakeDb(tables), { url: "https://example.com/?p=6199" }, { fetcher: page(), now: NOW })).toMatchObject({ status: "exists", story: { title: "Story 1199" } });
  });

  it("finds it by the address a short link leads to", async () => {
    tables.content = [{ id: "c1", title: "Old", url: LINK, sources: { name: "Example News" } }];
    expect(await addStory(fakeDb(tables), { url: "https://t.co/abc" }, { fetcher: page(), now: NOW })).toMatchObject({ status: "exists" });
  });

  it("asks for what the page did not give, and stores nothing", async () => {
    const noDate = await addStory(fakeDb(tables), { url: LINK }, { fetcher: page("<title>A title</title>"), now: NOW });
    expect(noDate).toMatchObject({ status: "needs_details", reason: "The page did not give a date.", draft: { title: "A title", published_at: "" } });
    const refused = vi.fn(async () => { throw new PageError("it answered with error 403"); });
    expect(await addStory(fakeDb(tables), { url: LINK }, { fetcher: refused, now: NOW })).toMatchObject({
      status: "needs_details",
      reason: "AST could not read the page: it answered with error 403.",
      draft: { url: LINK, title: "" },
    });
    expect(tables.content).toHaveLength(0);
  });

  it("uses the details a person filled in, without reading the page again", async () => {
    const fetcher = page();
    const result = await addStory(fakeDb(tables), { url: LINK, title: "Mine", published_at: "2026-12-20" }, { fetcher, now: NOW });
    expect(result).toMatchObject({ status: "added", story: { title: "Mine", published_at: "2026-12-20T00:00:00.000Z" } });
    expect(fetcher).not.toHaveBeenCalled();
    expect(await addStory(fakeDb(tables), { url: `${LINK}2`, title: "Mine", published_at: "2028-01-01" }, { now: NOW })).toMatchObject({ status: "needs_details" });
  });

  it("scores again after the AI tags when the first pass did not", async () => {
    m.process.mockImplementation(async () => {
      Object.assign(tables.content[0], { tags: { category: ["earnings"], company: ["EA"] }, content_tags: [{ entity_id: "e1" }] });
    });
    await addStory(fakeDb(tables), { url: LINK }, { fetcher: page(), now: NOW });
    expect(m.extract).toHaveBeenCalledWith(
      expect.objectContaining({ hasResolvedEntity: true, item: expect.objectContaining({ tags: expect.objectContaining({ category: ["earnings"] }) }) })
    );
  });

  it("keeps the story when tagging breaks, and says so", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.process.mockRejectedValue(new Error("boom"));
    expect(await addStory(fakeDb(tables), { url: LINK }, { fetcher: page(), now: NOW })).toMatchObject({ status: "added", notes: ["Tagging did not finish."] });
    expect(tables.content).toHaveLength(1);
  });

  it("answers 'exists' when two requests race", async () => {
    const db = fakeDb(tables, { code: "23505", message: "duplicate key" });
    expect(await addStory(db, { url: LINK }, { fetcher: page(), now: NOW })).toMatchObject({ status: "exists" });
  });

  it.each(["", "not a link", "https://example.com/", "javascript:alert(1)"])("refuses %j", async (url) => {
    expect(await addStory(fakeDb(tables), { url }, { fetcher: page(), now: NOW })).toMatchObject({ status: "invalid" });
  });
});

describe("removeStory", () => {
  it("removes only a story that was added by link", async () => {
    tables.content = [{ id: "a", external_id: "manual:x.com/1" }, { id: "b", external_id: "https://x.com/2" }];
    const db = fakeDb(tables);
    expect(await removeStory(db, "a")).toBe(true);
    expect(await removeStory(db, "b")).toBe(false);
    expect(tables.content.map((r) => r.id)).toEqual(["b"]);
  });
});
