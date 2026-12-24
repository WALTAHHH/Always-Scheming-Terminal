import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_TAGS,
  clearTaxonomyCache,
  getActiveTaxonomy,
  isMissingTable,
  meaningProblem,
  normalizeSlug,
  tagNameProblem,
  toTaxonomy,
  applyTaxonomyToItems,
  type CustomTag,
} from "./custom-tags";

vi.mock("./entity-resolver", () => ({ resolveCompanyNamesToEntityIds: async () => new Map() }));

const tag = (over: Partial<CustomTag>): CustomTag => ({
  id: "1",
  dimension: "theme",
  slug: "dev-tools",
  meaning: "Tools for developers",
  status: "active",
  ...over,
});

/** A fake Supabase client: each table answers with its rows; calls are recorded. */
function fakeDb(tables: Record<string, { data?: unknown; error?: unknown; count?: number }>) {
  const calls: unknown[][] = [];
  const db = {
    calls,
    from(table: string) {
      const answer = tables[table] ?? { data: [] };
      const chain: Record<string, unknown> = {};
      for (const name of ["select", "order", "eq", "in", "update", "upsert", "maybeSingle"]) {
        chain[name] = (...args: unknown[]) => {
          calls.push([table, name, ...args]);
          return chain;
        };
      }
      chain.then = (ok: (v: unknown) => void) => ok({ data: answer.data ?? null, error: answer.error ?? null, count: answer.count ?? null });
      return chain;
    },
  };
  return db;
}

beforeEach(() => clearTaxonomyCache());

describe("normalizeSlug", () => {
  it("lowercases, joins words with single dashes and trims", () => {
    expect(normalizeSlug("  Dev Tools & Plugins! ")).toBe("dev-tools-and-plugins");
    expect(normalizeSlug("UGC--Economy")).toBe("ugc-economy");
    expect(normalizeSlug("---")).toBe("");
    expect(normalizeSlug(42)).toBe("");
  });

  it("caps the length without leaving a trailing dash", () => {
    const s = normalizeSlug("a".repeat(39) + " b");
    expect(s.length).toBeLessThanOrEqual(40);
    expect(s.endsWith("-")).toBe(false);
  });
});

describe("tagNameProblem", () => {
  it("refuses built-in names, bad formats and names already added", () => {
    expect(tagNameProblem("theme", "ai", [])).toMatch(/built-in theme/);
    expect(tagNameProblem("category", "earnings", [])).toMatch(/built-in category/);
    expect(tagNameProblem("theme", "Dev Tools", [])).toMatch(/lowercase/);
    expect(tagNameProblem("theme", "x", [])).toMatch(/at least 2/);
    expect(tagNameProblem("theme", "dev-tools", [tag({})])).toMatch(/already an added theme/);
  });

  it("allows a dismissed name, the same name in the other dimension, and the row being renamed", () => {
    expect(tagNameProblem("theme", "dev-tools", [tag({ status: "dismissed" })])).toBeNull();
    expect(tagNameProblem("category", "dev-tools", [tag({})])).toBeNull();
    expect(tagNameProblem("theme", "dev-tools", [tag({})], "1")).toBeNull();
  });

  it("knows every theme the tagger can assign as built-in", () => {
    expect(BUILTIN_TAGS.theme).toContain("world-models");
    expect(BUILTIN_TAGS.category).toContain("opinion");
  });
});

describe("meaningProblem", () => {
  it("needs a short, non-empty meaning", () => {
    expect(meaningProblem("  ")).toMatch(/meaning/);
    expect(meaningProblem(null)).toMatch(/meaning/);
    expect(meaningProblem("x".repeat(301))).toMatch(/under 300/);
    expect(meaningProblem("Tools for developers")).toBeNull();
  });
});

describe("toTaxonomy", () => {
  it("keeps active tags only, split by dimension", () => {
    expect(
      toTaxonomy([
        tag({}),
        tag({ id: "2", dimension: "category", slug: "postmortem", meaning: "A look back at a launch" }),
        tag({ id: "3", slug: "gossip", status: "dismissed" }),
      ])
    ).toEqual({ themes: { "dev-tools": "Tools for developers" }, categories: { postmortem: "A look back at a launch" } });
  });
});

describe("getActiveTaxonomy", () => {
  it("treats a missing table as no custom tags", async () => {
    expect(isMissingTable({ code: "PGRST205" })).toBe(true);
    expect(isMissingTable({ code: "23505" })).toBe(false);
    const db = fakeDb({ custom_tags: { error: { code: "42P01", message: 'relation "custom_tags" does not exist' } } });
    expect(await getActiveTaxonomy(db)).toEqual({ themes: {}, categories: {} });
  });

  it("reads the table once per 5 minutes", async () => {
    const db = fakeDb({ custom_tags: { data: [tag({})] } });
    expect(await getActiveTaxonomy(db, 0)).toEqual({ themes: { "dev-tools": "Tools for developers" }, categories: {} });
    await getActiveTaxonomy(db, 60_000);
    expect(db.calls.filter((c) => c[1] === "select")).toHaveLength(1);
    await getActiveTaxonomy(db, 6 * 60_000);
    expect(db.calls.filter((c) => c[1] === "select")).toHaveLength(2);
  });
});

describe("applyTaxonomyToItems", () => {
  it("re-tags the items with the custom taxonomy and counts those that got the tag", async () => {
    const db = fakeDb({
      content: { data: [{ id: "a", title: "Blender add-on", body: null, tags: {} }] },
      content_tags: { count: 1 },
    });
    const tagger = vi.fn(async () => ({ company: [], theme: ["dev-tools"], platform: [], category: [], error: null }));
    const custom = { themes: { "dev-tools": "Tools for developers" }, categories: {} };
    const res = await applyTaxonomyToItems(db, ["a", "a"], "theme", "dev-tools", custom, { tagger });
    expect(tagger).toHaveBeenCalledWith("Blender add-on", null, custom);
    expect(res).toEqual({ attempted: 1, tagged: 1, failed: 0 });
    expect(db.calls).toContainEqual(["content", "in", "id", ["a"]]);
  });

  it("does nothing without items", async () => {
    const db = fakeDb({});
    expect(await applyTaxonomyToItems(db, [], "theme", "x", { themes: {}, categories: {} })).toEqual({ attempted: 0, tagged: 0, failed: 0 });
    expect(db.calls).toEqual([]);
  });
});
