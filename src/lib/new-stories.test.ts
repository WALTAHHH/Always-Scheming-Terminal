import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_HOURS, SETTLE_MINUTES, findNewStories, parseStart, type NewStoriesOptions } from "./new-stories";

const NOW = new Date("2026-12-24T12:00:00Z");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

interface Row {
  id: string;
  title: string;
  url: string;
  published_at: string;
  ingested_at: string;
  importance_score: number | null;
  origin_cluster_id: string | null;
  sources: { name: string };
  content_tags: Array<{ dimension: string; value: string; entity_id: string | null }>;
  signals: Array<{ signal_type: string; summary: string; investment_relevance_score: number }>;
}

let rows: Row[] = [];
const item = (n: number, ingested_at: string, over: Partial<Row> = {}): Row => ({
  id: uuid(n),
  title: `Story ${n}`,
  url: `https://e.com/${n}`,
  published_at: ingested_at,
  ingested_at,
  importance_score: 0.5,
  origin_cluster_id: null,
  sources: { name: `Outlet ${n}` },
  content_tags: [],
  signals: [],
  ...over,
});

type Test = (r: Row) => boolean;
const value = (r: Row, column: string) => (r as unknown as Record<string, string | null>)[column];
const time = (v: string | null) => (v && /^\d{4}-/.test(v) ? new Date(v).toISOString() : v);

/** A stand-in for PostgREST that applies the filters, so a wrong one returns wrong rows. */
const db = {
  from: () => {
    const tests: Test[] = [];
    const order: string[] = [];
    let max = Infinity;
    const compare = (column: string, op: string, wanted: string): Test => (r) => {
      const a = time(value(r, column));
      const b = time(wanted)!;
      if (a === null) return false;
      return { gt: a > b, lt: a < b, gte: a >= b, lte: a <= b, eq: a === b }[op]!;
    };
    const chain = {
      select: () => chain,
      eq: (column: string, wanted: string) => {
        if (column === "company_tag.entity_id") tests.push((r) => r.content_tags.some((t) => t.entity_id === wanted));
        if (column === "theme_tag.value") tests.push((r) => r.content_tags.some((t) => t.dimension === "theme" && t.value === wanted));
        return chain;
      },
      gte: (c: string, v: string) => (tests.push(compare(c, "gte", v)), chain),
      lte: (c: string, v: string) => (tests.push(compare(c, "lte", v)), chain),
      in: (c: string, list: string[]) => (tests.push((r) => list.includes(value(r, c)!)), chain),
      or: (filter: string) => {
        const m = filter.match(/^(\w+)\.(\w+)\."([^"]+)",and\((\w+)\.eq\."([^"]+)",(\w+)\.(\w+)\.([^)]+)\)$/);
        if (!m) throw new Error(`unreadable filter: ${filter}`);
        const [first, same, tie] = [compare(m[1], m[2], m[3]), compare(m[4], "eq", m[5]), compare(m[6], m[7], m[8])];
        tests.push((r) => first(r) || (same(r) && tie(r)));
        return chain;
      },
      order: (c: string) => (order.push(c), chain),
      limit: (n: number) => ((max = n), chain),
      then: (resolve: (v: unknown) => void) =>
        resolve({
          data: rows
            .filter((r) => tests.every((t) => t(r)))
            .sort((a, b) => order.reduce((d, c) => d || (value(a, c)! < value(b, c)! ? -1 : value(a, c)! > value(b, c)! ? 1 : 0), 0))
            .slice(0, max),
          error: null,
        }),
    };
    return chain;
  },
};

const start = (args: Parameters<typeof parseStart>[0]) => {
  const parsed = parseStart(args, NOW);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};
const run = async (from: Parameters<typeof parseStart>[0], opts: Partial<NewStoriesOptions> = {}, now = NOW) =>
  findNewStories(db, { start: start(from), limit: 25, ...opts }, now);
const titles = (r: { result: { stories: Array<{ title: string }> } }) => r.result.stories.map((s) => s.title);

beforeEach(() => {
  rows = [];
});

describe("findNewStories", () => {
  it("returns each story once across runs, and nothing when nothing arrived", async () => {
    rows = [item(1, "2026-12-24T08:00:00Z"), item(2, "2026-12-24T08:01:00Z")];
    const first = await run({ since: "2026-12-24" });
    expect(titles(first)).toEqual(["Story 1", "Story 2"]);
    const second = await run({ cursor: first.result.cursor });
    expect(second.result).toMatchObject({ stories: [], count: 0, has_more: false, cursor: first.result.cursor });
    // Published a week ago, but new to AST.
    rows.push(item(3, "2026-12-24T09:00:00Z", { published_at: "2026-12-17T00:00:00Z" }));
    expect(titles(await run({ cursor: second.result.cursor }))).toEqual(["Story 3"]);
  });

  it("does not pass on a stored signal from a store deal", async () => {
    const signals = [{ signal_type: "macro", summary: "s", investment_relevance_score: 0.48 }];
    rows = [
      item(1, "2026-12-24T08:00:00Z", { title: "Pikmin 4 is $20 off", signals }),
      item(2, "2026-12-24T08:01:00Z", { title: "Console sales fall 12%", signals }),
    ];
    const { result } = await run({ since: "2026-12-24" });
    expect(result.stories.map((s) => s.signal?.signal_type ?? null)).toEqual([null, "macro"]);
  });

  it("makes one entry of several reports, led by the first published", async () => {
    const company = (value: string) => [{ dimension: "company", value, entity_id: value }];
    rows = [
      item(1, "2026-12-24T08:00:00Z", { published_at: "2026-12-24T07:00:00Z", origin_cluster_id: uuid(2), content_tags: company("EA"), signals: [{ signal_type: "acquisition", summary: "low", investment_relevance_score: 0.4 }] }),
      item(2, "2026-12-24T08:01:00Z", { published_at: "2026-12-24T05:00:00Z", importance_score: 0.9, content_tags: company("Savvy"), signals: [{ signal_type: "acquisition", summary: "high", investment_relevance_score: 0.8 }] }),
    ];
    const { result } = await run({ since: "2026-12-24" });
    expect(result.stories).toEqual([
      {
        story_id: uuid(2),
        title: "Story 2",
        url: "https://e.com/2",
        source: "Outlet 2",
        published_at: "2026-12-24T05:00:00Z",
        companies: ["EA", "Savvy"],
        themes: [],
        importance_score: 0.9,
        signal: { signal_type: "acquisition", summary: "high", investment_relevance_score: 0.8 },
        report_count: 2,
        other_reports: [{ title: "Story 1", url: "https://e.com/1", source: "Outlet 1" }],
      },
    ]);
  });

  it("counts, but does not return, a new report of a story that arrived earlier", async () => {
    rows = [
      item(1, "2026-12-23T08:00:00Z"),
      item(2, "2026-12-24T08:00:00Z", { origin_cluster_id: uuid(1) }),
      // Known through another late report, not through its first one.
      item(3, "2026-12-23T08:00:00Z", { origin_cluster_id: uuid(9) }),
      item(4, "2026-12-24T08:00:00Z", { origin_cluster_id: uuid(9) }),
    ];
    const { result } = await run({ since: "2026-12-24" });
    expect(result).toMatchObject({ stories: [], repeats_left_out: 2 });
  });

  it("returns a repeat when the earlier report did not pass the caller's filter", async () => {
    rows = [
      item(1, "2026-12-23T08:00:00Z"),
      item(2, "2026-12-24T08:00:00Z", { origin_cluster_id: uuid(1), content_tags: [{ dimension: "company", value: "Roblox", entity_id: "rb" }] }),
      item(3, "2026-12-24T08:00:00Z"),
    ];
    expect(titles(await run({ since: "2026-12-24" }, { entityId: "rb" }))).toEqual(["Story 2"]);
  });

  it("pages through a batch stored at one moment without a gap or a repeat", async () => {
    rows = [5, 3, 1, 4, 2].map((n) => item(n, "2026-12-24T08:00:00.123456+00:00"));
    rows[0].origin_cluster_id = uuid(1); // Story 5 repeats story 1.
    const seen: string[] = [];
    let page = await run({ since: "2026-12-24" }, { limit: 2 });
    seen.push(...titles(page));
    for (let i = 0; i < 5 && page.result.has_more; i++) {
      page = await run({ cursor: page.result.cursor }, { limit: 2 });
      seen.push(...titles(page));
    }
    expect(seen).toEqual(["Story 1", "Story 2", "Story 3", "Story 4"]);
    expect(page.result.repeats_left_out).toBe(1);
  });

  it("holds an item back until its tags and signals are in, then returns it", async () => {
    rows = [item(1, "2026-12-24T08:00:00Z"), item(2, "2026-12-24T11:45:00Z")];
    const first = await run({ since: "2026-12-24" });
    expect(titles(first)).toEqual(["Story 1"]);
    const later = new Date(Date.parse(rows[1].ingested_at) + SETTLE_MINUTES * 60_000);
    expect(titles(await run({ cursor: first.result.cursor }, {}, later))).toEqual(["Story 2"]);
  });

  it("keeps a caller without their own key to the last 7 days", async () => {
    rows = [
      item(1, "2026-12-01T08:00:00Z"),
      item(2, "2026-12-24T08:00:00Z", { published_at: "2026-12-05T00:00:00Z" }),
      item(3, "2026-12-24T08:00:00Z"),
    ];
    const limited = await run({ since: "2026-11-01" }, { recentOnly: true });
    expect(titles(limited)).toEqual(["Story 3"]);
    expect(limited.shortened).toBe(true);
    expect((await run({ since: "2026-12-23" }, { recentOnly: true })).shortened).toBe(false);
    expect(titles(await run({ since: "2026-11-01" }))).toHaveLength(3);
  });
});

describe("parseStart", () => {
  it("starts a day back when nothing is given", () => {
    expect(Date.parse(start({}).at)).toBe(NOW.getTime() - DEFAULT_HOURS * 3_600_000);
  });

  it("refuses a date it cannot read and a cursor it did not make", () => {
    for (const since of ["yesterday", "week 5", "2026-02-30"]) {
      expect(parseStart({ since }), since).toMatchObject({ ok: false, error: expect.stringMatching(/ISO date/) });
    }
    const forged = (p: unknown) => Buffer.from(JSON.stringify(p)).toString("base64url");
    for (const cursor of [
      "nonsense",
      forged(null),
      forged({ a: "2026-12-24", i: uuid(1) }),
      forged({ a: '2026-12-24T00:00:00Z",id.gt.0', i: uuid(1) }),
      forged({ a: "2026-12-24T00:00:00Z", i: "x),id.gt.0" }),
    ]) {
      expect(parseStart({ cursor }), cursor).toMatchObject({ ok: false, error: expect.stringMatching(/cursor is not valid/) });
    }
  });
});
