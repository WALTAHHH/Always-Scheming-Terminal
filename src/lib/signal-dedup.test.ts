import { describe, expect, it, vi } from "vitest";
import { isRepeatSignal, isSameStory, likelySignalTypes } from "./signal-dedup";

type Row = Record<string, unknown>;

/** Applies eq, in and gte to in-memory tables, so the filters themselves are tested. */
function db(tables: Record<string, Row[]>, failing?: string) {
  return {
    from(table: string) {
      let rows = tables[table] ?? [];
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), q),
        in: (k: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(r[k]))), q),
        gte: (k: string, v: string) => ((rows = rows.filter((r) => String(r[k]) >= v)), q),
        then: (resolve: (v: unknown) => void) =>
          resolve(table === failing ? { data: null, error: { message: "down" } } : { data: rows, error: null }),
      };
      return q;
    },
  };
}

const NOW = Date.parse("2026-12-24T08:15:00Z");
/** Two-number embeddings whose cosine similarity with [1, 0] is `cos`. */
const at = (cos: number) => JSON.stringify([cos, Math.sqrt(1 - cos * cos)]);

function setup(opts: { type?: string; cos?: number; created?: string; origin?: string; tag?: Row } = {}) {
  return {
    signals: [
      { content_id: "ftc", signal_type: opts.type ?? "regulatory", created_at: opts.created ?? "2026-12-22T08:10:00Z" },
    ],
    content_tags: [{ content_id: "ftc", dimension: "company", value: "Roblox", entity_id: "e-rblx", ...opts.tag }],
    content: [
      { id: "ftc", title: "FTC sues Roblox over child safety", origin_cluster_id: null, embedding: at(1) },
      {
        id: "new",
        title: "Texas takes Roblox to court about gambling",
        origin_cluster_id: opts.origin ?? null,
        embedding: at(opts.cos ?? 0.6),
      },
    ],
  };
}
const item = { id: "new", companies: ["Roblox"], entityIds: ["e-rblx"] };

describe("isRepeatSignal", () => {
  it("keeps a second, different lawsuit against the same company", async () => {
    expect(await isRepeatSignal(db(setup()), item, "regulatory", NOW)).toBe(false);
  });

  it("skips a retelling of the same lawsuit", async () => {
    expect(await isRepeatSignal(db(setup({ cos: 0.79 })), item, "regulatory", NOW)).toBe(true);
  });

  it("skips a report that ingest linked to the same story", async () => {
    expect(await isRepeatSignal(db(setup({ origin: "ftc" })), item, "regulatory", NOW)).toBe(true);
  });

  it.each(["earnings", "product_launch"])("still allows one %s signal per company in 7 days", async (type) => {
    expect(await isRepeatSignal(db(setup({ type })), item, type, NOW)).toBe(true);
  });

  it("matches a company by name when the tag has no entity", async () => {
    const tables = setup({ cos: 0.9, tag: { value: "ROBLOX", entity_id: null } });
    expect(await isRepeatSignal(db(tables), { ...item, entityIds: [] }, "regulatory", NOW)).toBe(true);
  });

  it.each([
    ["another type", setup({ cos: 1, type: "acquisition" })],
    ["an older signal", setup({ cos: 1, created: "2026-12-16T08:10:00Z" })],
    ["another company", setup({ cos: 1, tag: { value: "Unity", entity_id: "e-u" } })],
  ])("ignores %s", async (_, tables) => {
    expect(await isRepeatSignal(db(tables), item, "regulatory", NOW)).toBe(false);
  });

  it("does not signal one item twice", async () => {
    const tables = setup();
    tables.signals[0].content_id = "new";
    expect(await isRepeatSignal(db(tables), item, "regulatory", NOW)).toBe(true);
  });

  it.each(["signals", "content_tags", "content"])("keeps the story when reading %s fails", async (table) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await isRepeatSignal(db(setup({ cos: 1 }), table), item, "regulatory", NOW)).toBe(false);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("likelySignalTypes", () => {
  it("does not let an earnings signal hide a layoff story that mentions a loss", () => {
    expect(likelySignalTypes(["earnings", "layoffs"])).toEqual(["layoffs"]);
    expect(likelySignalTypes(["earnings"])).toEqual([]);
  });

  it("maps deals, funding and layoffs, and nothing else", () => {
    expect(likelySignalTypes(["m-and-a", "fundraising", "layoffs", "sales", "m-and-a"])).toEqual([
      "acquisition",
      "fundraising",
      "layoffs",
    ]);
  });
});

describe("isSameStory", () => {
  const row = (id: string, title: string) => ({ id, title, origin_cluster_id: null, embedding: null });

  it("compares titles when an embedding is missing", () => {
    const first = row("a", "Roblox acquires Customuse and Flowstate");
    expect(isSameStory(first, row("b", "Roblox acquires Flowstate and Customuse to expand AI"))).toBe(true);
    expect(isSameStory(first, row("c", "Roblox buys a payments startup"))).toBe(false);
  });
});
