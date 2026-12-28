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
  themeNames,
  hiddenBuiltins,
  builtinViews,
  applyTaxonomyToItems,
  type CustomTag,
} from "./custom-tags";
import { parseTheme } from "./items-api";
import { currentTaxonomyLines } from "./tag-suggestions";
import { applyBuiltinChanges, buildAITagPrompt } from "./tagger";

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

describe("built-in tag changes (decision 043)", () => {
  const ai = tag({ id: "b1", slug: "machine-learning", meaning: "AI and ML in games", builtin: "ai" });
  const chain = tag({ id: "b2", slug: "blockchain", meaning: "blockchain, NFTs, crypto and web3 games", status: "off", builtin: "blockchain" });

  it("become renames, rewordings and turned-off tags for the tagger, not added tags", () => {
    const t = toTaxonomy([ai, chain, tag({})]);
    expect(t.themes).toEqual({ "dev-tools": expect.any(String) });
    expect(t.builtins?.theme).toEqual({
      ai: { slug: "machine-learning", meaning: "AI and ML in games", off: false },
      // Still the built-in wording, so the prompt keeps it as it was.
      blockchain: { slug: "blockchain", meaning: null, off: true },
    });
  });

  it("give the API the names to accept and the built-in names to refuse", () => {
    expect(themeNames(toTaxonomy([ai, chain, tag({})]))).toEqual({ extra: ["dev-tools", "machine-learning"], hidden: [{ name: "ai", now: "machine-learning" }, { name: "blockchain", now: null }] });
    const reworded = tag({ id: "b3", dimension: "category", slug: "release", meaning: "a launch or a date", builtin: "release" });
    expect(hiddenBuiltins(toTaxonomy([ai, chain, reworded]))).toEqual({ theme: ["ai", "blockchain"], category: [] });
  });

  it("send a folded tag's old names to the tag it joined, and leave it out of the prompt", () => {
    const dev = tag({ id: "b4", slug: "ai-tools", meaning: "making games with AI", builtin: "ai-dev-tools" });
    const creation = tag({ id: "b5", slug: "prompt-games", meaning: "x", status: "off", builtin: "ai-game-creation", merged_into: "b4" });
    const vrGames = tag({ id: "d1", slug: "vr-games", status: "dismissed", merged_into: "b4" });
    const custom = toTaxonomy([dev, creation, vrGames]);
    const { extra, hidden } = themeNames(custom);
    expect(extra).toEqual(["ai-tools"]);
    for (const old of ["ai-dev-tools", "ai-game-creation", "prompt-games", "vr-games"]) {
      expect(parseTheme(old, extra, hidden), old).toEqual({ ok: true, value: "ai-tools" });
    }
    expect(applyBuiltinChanges({ theme: ["ai-game-creation", "ai-dev-tools"], category: [] }, custom).theme).toEqual(["ai-tools"]);
    const prompt = buildAITagPrompt("t", "b", custom);
    expect(prompt.match(/^- ai-tools: .*$/gm)).toEqual(["- ai-tools: making games with AI"]);
    expect(prompt).not.toMatch(/prompt-games|ai-game-creation|vr-games/);
    expect(currentTaxonomyLines(custom)).not.toMatch(/prompt-games|ai-game-creation|ai-dev-tools/);
    expect(builtinViews([dev, creation]).find((v) => v.builtin === "ai-game-creation")).toMatchObject({ status: "off", foldedInto: "ai-tools" });
  });

  it("a plain built-in theme folded into another leaves the prompt's list too", () => {
    const vr = tag({ id: "b6", slug: "vr-ar", meaning: "x", builtin: "vr-ar" });
    const indie = tag({ id: "b7", slug: "indie", meaning: "x", status: "off", builtin: "indie", merged_into: "b6" });
    const plain = /^Valid themes: (.*)$/m.exec(buildAITagPrompt("t", "b", toTaxonomy([vr, indie])))![1].split(", ");
    expect(plain).not.toContain("indie");
    expect(plain.filter((t) => t === "vr-ar").length).toBeLessThanOrEqual(1);
  });

  it("a folded tag is plainly off again when the tag it joined is turned off or removed", () => {
    const from = tag({ id: "b7", slug: "indie", status: "off", builtin: "indie", merged_into: "gone" });
    expect(themeNames(toTaxonomy([from])).hidden).toEqual([{ name: "indie", now: null }]);
  });

  it("show every built-in tag with its current name, wording and lock", () => {
    const views = builtinViews([ai, chain]);
    expect(views.find((v) => v.builtin === "ai")).toMatchObject({ slug: "machine-learning", status: "active", id: "b1", locked: false });
    expect(views.find((v) => v.builtin === "blockchain")).toMatchObject({ status: "off" });
    expect(views.find((v) => v.builtin === "sales")).toMatchObject({ dimension: "category", slug: "sales", locked: true, id: null });
    expect(views.every((v) => v.meaning.length >= 5)).toBe(true);
  });

  it("a built-in tag may keep or go back to its code name, but not take another tag's", () => {
    const rows = [ai, tag({})];
    expect(tagNameProblem("theme", "ai", rows, "b1", "ai")).toBeNull();
    expect(tagNameProblem("theme", "machine-learning", rows, "b1", "ai")).toBeNull();
    expect(tagNameProblem("theme", "dev-tools", rows, "b1", "ai")).toMatch(/added theme/);
    expect(tagNameProblem("theme", "esports", rows, "b1", "ai")).toMatch(/built-in/);
    // An added tag may not take a built-in's new name or its code name.
    expect(tagNameProblem("theme", "machine-learning", rows)).toMatch(/built-in/);
    expect(tagNameProblem("theme", "ai", rows)).toMatch(/built-in/);
  });
});
