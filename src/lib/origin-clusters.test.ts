import { describe, expect, it } from "vitest";
import {
  assignOrigins,
  MAX_IDS_PER_UPDATE,
  originUpdates,
  parseEmbedding,
  updateOriginClusters,
  type OriginItem,
} from "./origin-clusters";

const H = 60 * 60 * 1000;
const T0 = Date.parse("2026-12-01T00:00:00Z");
const at = (hours: number) => new Date(T0 + hours * H).toISOString();
const item = (id: string, title: string, hours: number, origin: string | null = null): OriginItem => ({
  id,
  title,
  published_at: at(hours),
  origin_cluster_id: origin,
});

describe("assignOrigins", () => {
  it("points echoes of a story at its first report", () => {
    const items = [
      item("a", "Valve announces Steam Next Fest February 2027 dates", 0),
      item("b", "Steam Next Fest February 2027 dates announced by Valve", 5),
      item("c", "Valve sets Steam Next Fest dates for February 2027", 30),
      item("d", "Nintendo Switch 2 sales pass 20 million", 6),
    ];
    const got = assignOrigins(items, T0);
    expect(got.get("a")).toBeNull();
    expect(got.get("b")).toBe("a");
    expect(got.get("c")).toBe("a");
    expect(got.get("d")).toBeNull();
  });

  it("does not link the same story more than 72 hours apart", () => {
    const items = [
      item("a", "Valve announces Steam Next Fest February 2027 dates", 0),
      item("b", "Valve announces Steam Next Fest February 2027 dates", 73),
    ];
    expect(assignOrigins(items, T0).get("b")).toBeNull();
  });

  it("does not link titles that only share a word or two", () => {
    const items = [
      item("a", "Microsoft raises Xbox Game Pass prices", 0),
      item("b", "Microsoft cuts 600 jobs at Activision Blizzard", 2),
    ];
    expect(assignOrigins(items, T0).get("b")).toBeNull();
  });

  it("works whatever order the rows arrive in", () => {
    const items = [
      item("b", "Steam Next Fest February 2027 dates announced by Valve", 5),
      item("a", "Valve announces Steam Next Fest February 2027 dates", 0),
    ];
    expect(assignOrigins(items, T0).get("b")).toBe("a");
  });

  it("keeps stored origins before the recheck window and matches against them", () => {
    const items = [
      item("a", "Valve announces Steam Next Fest February 2027 dates", 0),
      item("x", "Valve announces Steam Next Fest dates", 1, "a"), // before the window: kept, not returned
      item("b", "Steam Next Fest February 2027 dates announced by Valve", 10),
    ];
    const got = assignOrigins(items, T0 + 2 * H);
    expect(got.has("a")).toBe(false);
    expect(got.has("x")).toBe(false);
    expect(got.get("b")).toBe("a");
  });

  /** A unit vector whose cosine with vec(1) is `cos`. */
  const vec = (cos: number) => parseEmbedding([cos, Math.sqrt(1 - cos * cos)]);

  it("links a story retold in other words when the embeddings are close", () => {
    const a = { ...item("a", "GameMaker lays off staff as it changes its business model", 0), source_id: "s1" };
    const b = { ...item("b", "Toolmaker announces redundancies to fund a sustainable future", 5), source_id: "s2" };
    expect(assignOrigins([a, b], T0).get("b")).toBeNull(); // titles alone miss it
    expect(assignOrigins([{ ...a, embedding: vec(1) }, { ...b, embedding: vec(0.81) }], T0).get("b")).toBe("a");
    expect(assignOrigins([{ ...a, embedding: vec(1) }, { ...b, embedding: vec(0.79) }], T0).get("b")).toBeNull();
  });

  it("does not link alike titles when the embeddings are far apart", () => {
    const a = { ...item("a", "GTA 6 Dirty Work walkthrough", 0), source_id: "s1", embedding: vec(1) };
    const b = { ...item("b", "GTA 6 Doggie Bag walkthrough", 5), source_id: "s2", embedding: vec(0.7) };
    expect(assignOrigins([a, b], T0).get("b")).toBeNull();
  });

  it("asks for a closer match within one source", () => {
    const a = { ...item("a", "Biggest trends, part 1", 0), source_id: "s1", embedding: vec(1) };
    const b = { ...item("b", "Biggest trends, part 2", 5), source_id: "s1", embedding: vec(0.95) };
    expect(assignOrigins([a, b], T0).get("b")).toBeNull();
    expect(assignOrigins([a, { ...b, source_id: "s2" }], T0).get("b")).toBe("a");
    expect(assignOrigins([a, { ...b, embedding: vec(0.97) }], T0).get("b")).toBe("a");
  });

  it("links to the closest earlier story", () => {
    const a = { ...item("a", "One", 0), source_id: "s1", embedding: parseEmbedding([0.82, -0.57]) };
    const b = { ...item("b", "Two", 1), source_id: "s1", embedding: vec(0.9) };
    const c = { ...item("c", "Three", 2), source_id: "s2", embedding: vec(1) };
    expect(assignOrigins([a, b, c], T0).get("c")).toBe("b");
  });

  it("leaves out items without a publish date", () => {
    const got = assignOrigins([{ id: "n", title: "Undated", published_at: null, origin_cluster_id: null }], T0);
    expect(got.size).toBe(0);
  });
});

describe("parseEmbedding", () => {
  it("reads a pgvector string as a unit vector", () => {
    expect([...parseEmbedding("[3,4]")!].map((x) => +x.toFixed(4))).toEqual([0.6, 0.8]);
  });

  it("gives null for a missing, unreadable or zero vector", () => {
    for (const v of [null, undefined, "", "oops", "[]", "[0,0]"]) expect(parseEmbedding(v)).toBeNull();
  });
});

describe("originUpdates", () => {
  it("writes only rows whose origin changed, grouped by the new value", () => {
    const items = [item("a", "x", 0), item("b", "x", 1), item("c", "x", 2, "a"), item("d", "x", 3, "zz")];
    const assigned = new Map<string, string | null>([
      ["a", null],
      ["b", "a"],
      ["c", "a"],
      ["d", null],
    ]);
    expect(originUpdates(items, assigned)).toEqual([
      { origin: "a", ids: ["b"] },
      { origin: null, ids: ["d"] },
    ]);
  });

  it("splits a large group so each id list stays short", () => {
    const n = MAX_IDS_PER_UPDATE + 5;
    const items = Array.from({ length: n }, (_, i) => item(`i${i}`, "x", i));
    const assigned = new Map<string, string | null>(items.map((i) => [i.id, "root"]));
    const updates = originUpdates(items, assigned);
    expect(updates.map((u) => u.ids.length)).toEqual([MAX_IDS_PER_UPDATE, 5]);
  });
});

describe("updateOriginClusters", () => {
  function fakeDb(rows: OriginItem[], embeddings: Record<string, string> = {}, readError?: string) {
    const updates: Array<{ origin: string | null; ids: string[] }> = [];
    const db = {
      from: () => {
        const q: Record<string, unknown> = {};
        let range: [number, number] = [0, Infinity];
        let pending: { origin: string | null } | null = null;
        q.select = () => q;
        q.gte = () => q;
        q.order = () => q;
        q.range = (a: number, b: number) => {
          range = [a, b];
          return q;
        };
        q.update = (v: { origin_cluster_id: string | null }) => {
          pending = { origin: v.origin_cluster_id };
          return q;
        };
        q.in = (_col: string, ids: string[]) => {
          if (!pending) {
            if (readError) return Promise.resolve({ data: null, error: { message: readError } });
            return Promise.resolve({ data: ids.map((id) => ({ id, embedding: embeddings[id] ?? null })), error: null });
          }
          updates.push({ origin: pending!.origin, ids });
          for (const r of rows) if (ids.includes(r.id)) r.origin_cluster_id = pending!.origin;
          return Promise.resolve({ error: null });
        };
        q.then = (resolve: (v: unknown) => void) =>
          resolve({ data: rows.slice(range[0], range[1] + 1).map((r) => ({ ...r })), error: null });
        return q;
      },
    };
    return { db, updates };
  }

  it("links echoes, and writes nothing on a second run", async () => {
    const rows = [
      item("a", "Valve announces Steam Next Fest February 2027 dates", 0),
      item("b", "Steam Next Fest February 2027 dates announced by Valve", 5),
      item("d", "Nintendo Switch 2 sales pass 20 million", 6),
    ];
    const { db, updates } = fakeDb(rows);
    const now = T0 + 10 * H;
    const first = await updateOriginClusters(db, { now });
    expect(first).toMatchObject({ items: 3, repeats: 1, updated: 1, skipped: 0 });
    expect(updates).toEqual([{ origin: "a", ids: ["b"] }]);
    const second = await updateOriginClusters(db, { now });
    expect(second.updated).toBe(0);
    expect(updates).toHaveLength(1);
  });

  it("reads stored embeddings to link a story told in other words", async () => {
    const rows = [item("a", "Alpha studio closes", 0), item("b", "Beta team made redundant", 5), item("c", "Unrelated", 6)];
    const { db, updates } = fakeDb(rows, { a: "[1,0]", b: "[0.9,0.1]", c: "[0,1]" });
    const run = await updateOriginClusters(db, { now: T0 + 10 * H });
    expect(run).toMatchObject({ items: 3, repeats: 1, updated: 1 });
    expect(updates).toEqual([{ origin: "a", ids: ["b"] }]);
  });

  it("reads every item's embedding when there are more than one request's worth", async () => {
    const rows = Array.from({ length: 450 }, (_, i) => item(`i${i}`, `t${i}`, i / 100));
    const { db } = fakeDb(rows, Object.fromEntries(rows.map((r) => [r.id, "[1,0]"])));
    const run = await updateOriginClusters(db, { now: T0 + 10 * H });
    expect(run).toMatchObject({ items: 450, repeats: 449 });
  });

  it("writes nothing when the embeddings cannot be read", async () => {
    const rows = [item("a", "Valve announces Steam Next Fest", 0), item("b", "Valve announces Steam Next Fest", 5)];
    const { db, updates } = fakeDb(rows, {}, "timeout");
    await expect(updateOriginClusters(db, { now: T0 + 10 * H })).rejects.toThrow("load embeddings: timeout");
    expect(updates).toHaveLength(0);
  });

  it("stops writing at the deadline and reports what is left", async () => {
    const rows = [
      item("a", "Valve announces Steam Next Fest February 2027 dates", 0),
      item("b", "Steam Next Fest February 2027 dates announced by Valve", 5),
    ];
    const { db, updates } = fakeDb(rows);
    const run = await updateOriginClusters(db, { now: T0 + 10 * H, deadline: Date.now() - 1 });
    expect(run).toMatchObject({ updated: 0, skipped: 1 });
    expect(updates).toHaveLength(0);
  });
});
